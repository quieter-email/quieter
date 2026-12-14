import { ORPCError } from "@orpc/server";
import { rejectApiCompatibility } from "@quieter/mail/public-api";
import { consumeRateLimit } from "@quieter/orpc/abuse-protection";
import type {
  authenticateAgentCredential,
  executeAgentInboxAction,
} from "@quieter/orpc/agent-inboxes";
import {
  tooManyApiRequests,
  withApiRateLimitHeaders,
} from "@quieter/orpc/http-rate-limits";

import { reportServerError } from "./runtime";

type AgentActor = Awaited<ReturnType<typeof authenticateAgentCredential>>;

export const agentInboxFailure = (error: unknown) => {
  if (
    error instanceof ORPCError &&
    typeof error.code === "string" &&
    error.status >= 400 &&
    error.status < 500
  ) {
    const data: unknown = error.data;
    const retryAfterSeconds =
      error.code === "AGENT_SEND_LIMIT" &&
      typeof data === "object" &&
      data !== null &&
      "retryAfterSeconds" in data &&
      typeof data.retryAfterSeconds === "number"
        ? data.retryAfterSeconds
        : undefined;
    return {
      body: {
        code: error.code.toLowerCase(),
        error: error.message,
        retryAfterSeconds,
      },
      status: error.status,
    };
  }
  reportServerError(error, "agent-inboxes");
  return {
    body: {
      code: "request_failed",
      error: "Could not complete the inbox request.",
    },
    status: 500,
  };
};

const agentErrorResponse = (error: unknown) => {
  const { body, status } = agentInboxFailure(error);
  const headers = new Headers();
  if (status === 401) {
    headers.set("www-authenticate", 'Bearer realm="quieter-agent-inboxes"');
  }
  if ("retryAfterSeconds" in body && body.retryAfterSeconds !== undefined) {
    headers.set("retry-after", String(body.retryAfterSeconds));
  }
  return Response.json(body, { headers, status });
};

export const withAgentInboxAccess = async (
  request: Request,
  key: string | undefined,
  handle: (
    actor: AgentActor,
    execute: typeof executeAgentInboxAction
  ) => Promise<Response>
): Promise<Response> => {
  const rejected = rejectApiCompatibility(request.headers);
  if (rejected) {
    return rejected;
  }

  try {
    if (key === undefined || !key.startsWith("qai_")) {
      throw new ORPCError("UNAUTHORIZED", { message: "Invalid agent key." });
    }
    const inboxes = await import("@quieter/orpc/agent-inboxes");
    const actor = await inboxes.authenticateAgentCredential(key);
    const policy = { limit: 120, windowMs: 60_000 };
    const result = await consumeRateLimit({
      ...policy,
      key: `agent-inbox:${actor.credentialId}`,
    });
    if (!result.allowed) {
      return tooManyApiRequests({ policy, result });
    }
    const response = await handle(actor, inboxes.executeAgentInboxAction).catch(
      agentErrorResponse
    );
    return withApiRateLimitHeaders(response, policy, result);
  } catch (error) {
    return agentErrorResponse(error);
  }
};
