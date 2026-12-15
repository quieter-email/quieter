import {
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";

import { serverEnv } from "@quieter/env/server";
import { parsePublicHttpsEndpoint } from "@quieter/mail/public-endpoint";
import { z } from "zod";

import { McpEventError } from "./error";

export type McpEndpoint = {
  url: string;
  secret: string;
  previousSecret?: string;
  previousUntil?: number;
  routine?: boolean;
};

type Receiver = (request: Request) => Promise<Response>;

const signingKey = (secret: string) => {
  const encoded = secret.slice("whsec_".length);
  const key = Buffer.from(encoded, "base64");
  if (
    !secret.startsWith("whsec_") ||
    key.length < 24 ||
    key.length > 64 ||
    key.toString("base64") !== encoded
  ) {
    throw new McpEventError(-32_602, "Invalid webhook signing secret.");
  }
  return key;
};

export const checkedMcpEndpoint = (
  url: string,
  secret: string
): McpEndpoint => {
  const target = parsePublicHttpsEndpoint(url);
  if (!target) {
    throw new McpEventError(-32_602, "Use a public HTTPS callback URL.");
  }
  signingKey(secret);
  return { secret, url: target };
};

export const checkedRoutineEndpoint = (
  url: string,
  key: string
): McpEndpoint => {
  const target = parsePublicHttpsEndpoint(url);
  if (
    !target ||
    url.length > 4096 ||
    !/(?:^|\.)(?:grok\.com|x\.ai)$/u.test(new URL(target).hostname)
  ) {
    throw new McpEventError(-32_602, "Use a public HTTPS Grok routine URL.");
  }
  if (key.length > 4096 || !/^[\w.~+/-]+=*$/u.test(key)) {
    throw new McpEventError(-32_602, "Invalid routine webhook key.");
  }
  return { routine: true, secret: key, url: target };
};

const signedHeaders = (
  id: string,
  endpoint: McpEndpoint,
  webhookId: string,
  body: string
) => {
  const now = Date.now();
  const timestamp = Math.floor(now / 1000).toString();
  const keys = [signingKey(endpoint.secret)];
  if (endpoint.previousSecret && (endpoint.previousUntil ?? 0) > now) {
    keys.push(signingKey(endpoint.previousSecret));
  }
  const signatures = keys.map((key) => {
    const signature = createHmac("sha256", key)
      .update(`${webhookId}.${timestamp}.${body}`)
      .digest("base64");
    return `v1,${signature}`;
  });
  return {
    "webhook-id": webhookId,
    "webhook-signature": signatures.join(" "),
    "webhook-timestamp": timestamp,
    "x-mcp-subscription-id": id,
  };
};

const postWebhook = async (
  id: string,
  endpoint: McpEndpoint,
  webhookId: string,
  body: string,
  signal: AbortSignal,
  fixture?: Receiver
) => {
  const url =
    endpoint.routine === true
      ? checkedRoutineEndpoint(endpoint.url, endpoint.secret).url
      : parsePublicHttpsEndpoint(endpoint.url);
  if (!url || Buffer.byteLength(body) > 256 * 1024) {
    throw new McpEventError(-32_602, "Invalid webhook delivery.");
  }
  // Only the deployed Workers enforce public routing at connection time.
  let receive: Receiver;
  if (
    serverEnv.QUIETER_DEPLOYMENT_ENV === "production" &&
    globalThis.navigator?.userAgent === "Cloudflare-Workers"
  ) {
    receive = fetch;
  } else if (serverEnv.QUIETER_DEPLOYMENT_ENV === "local" && fixture) {
    receive = fixture;
  } else {
    throw new McpEventError(-32_603, "Webhook delivery is unavailable.");
  }
  return await receive(
    new Request(url, {
      body,
      headers: {
        "content-type": "application/json",
        ...(endpoint.routine === true
          ? { authorization: `Bearer ${endpoint.secret}` }
          : signedHeaders(id, endpoint, webhookId, body)),
      },
      method: "POST",
      redirect: "manual",
      signal,
    })
  );
};

const challengeResponse = z.strictObject({ challenge: z.string() });

const matchesChallenge = async (response: Response, challenge: string) => {
  const limit = 4096;
  if (!response.ok || Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    return false;
  }
  const reader = response.body?.getReader();
  if (!reader) {
    return false;
  }
  const bytes = Buffer.alloc(limit);
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (length + value.byteLength > limit) {
        await reader.cancel();
        return false;
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const echo = challengeResponse.parse(
    JSON.parse(bytes.toString("utf-8", 0, length))
  );
  const received = Buffer.from(echo.challenge);
  return (
    received.length === challenge.length &&
    timingSafeEqual(received, Buffer.from(challenge))
  );
};

export const verifyMcpEndpoint = async (
  id: string,
  endpoint: McpEndpoint,
  receive?: Receiver
) => {
  if (endpoint.routine === true) {
    throw new McpEventError(
      -32_602,
      "Routine webhooks do not support verification."
    );
  }
  const challenge = randomBytes(32).toString("base64url");
  const signal = AbortSignal.timeout(10_000);
  let reason = "connection_refused";
  try {
    const response = await postWebhook(
      id,
      endpoint,
      `msg_verification_${randomUUID()}`,
      JSON.stringify({ challenge, type: "verification" }),
      signal,
      receive
    );
    reason = "challenge_failed";
    if ((await matchesChallenge(response, challenge)) && !signal.aborted) {
      return;
    }
  } catch (error) {
    if (error instanceof McpEventError) {
      throw error;
    }
  }
  throw new McpEventError(-32_015, "Webhook verification failed.", {
    reason: signal.aborted ? "timeout" : reason,
  });
};

export const sendMcpEvent = async (
  id: string,
  endpoint: McpEndpoint,
  event: {
    eventId: string;
    name: string;
    timestamp: string;
    data: Record<string, string>;
    cursor: null;
  },
  receive?: Receiver
): Promise<"delivered" | "unsubscribe" | "retry" | "discard"> => {
  try {
    const response = await postWebhook(
      id,
      endpoint,
      event.eventId,
      JSON.stringify(event),
      AbortSignal.timeout(10_000),
      receive
    );
    try {
      await response.body?.cancel();
    } catch {
      // The response status already determines whether the receiver accepted the event.
    }
    if (endpoint.routine === true ? response.status === 200 : response.ok) {
      return "delivered";
    }
    if (response.status === 410) {
      return "unsubscribe";
    }
    if (response.status >= 500 || [408, 425, 429].includes(response.status)) {
      return "retry";
    }
    return "discard";
  } catch (error) {
    return error instanceof McpEventError ? "discard" : "retry";
  }
};
