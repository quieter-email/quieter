import {
  messageDeliverySchema,
  recipientSuppressionListSchema,
  sendMessageResultSchema,
  sendOperationSchema,
} from "@quieter/mail/delivery";
import type {
  DeliveryEvent,
  DeliveryStatus,
  MessageDelivery,
  RecipientSuppression,
  SendOperation,
} from "@quieter/mail/delivery";
import {
  API_COMPATIBILITY_DATE,
  API_VERSION_HEADER,
  MESSAGES_API_PATH,
  SEND_API_PATH,
  sendIdempotencyKeySchema,
  SEND_STATUS_API_PATH,
  SUPPRESSIONS_API_PATH,
} from "@quieter/mail/public-api";
import type {
  SendHeader,
  SendMessageRequest,
  SendMessageResult,
} from "@quieter/mail/send";
import { z } from "zod";

import { createAgentInboxClient } from "./agent-inboxes";
import { QuieterApiError } from "./api-error";
import { QuieterTransportError } from "./transport-error";

export type {
  QuieterAgentInbox,
  QuieterAgentMessage,
  QuieterAgentMessageSummary,
  QuieterWaitForMessageOptions,
} from "./agent-inboxes";
export { QuieterApiError } from "./api-error";
export { QuieterTransportError } from "./transport-error";
export type QuieterAddress = SendMessageRequest["to"];
export type QuieterHeader = SendHeader;
export type QuieterOtpToken = NonNullable<SendMessageRequest["otpToken"]>;
export type QuieterTag = NonNullable<SendMessageRequest["tags"]>[number];
export type QuieterSendResult = SendMessageResult;
export type QuieterDeliveryStatus = DeliveryStatus;
export type QuieterDeliveryEvent = DeliveryEvent;
export type QuieterMessageDelivery = MessageDelivery;
export type QuieterRecipientSuppression = RecipientSuppression;
export type QuieterSendOperation = SendOperation;
export type QuieterSuppressionPage = z.output<
  typeof recipientSuppressionListSchema
>;

export type QuieterAttachment = Omit<
  NonNullable<SendMessageRequest["attachments"]>[number],
  "content"
> & {
  content: string | Uint8Array | ArrayBuffer | Blob;
  contentEncoding?: "base64" | "raw";
};
export type QuieterSendInput = Omit<SendMessageRequest, "attachments"> & {
  attachments?: QuieterAttachment[];
};
export type QuieterSendBaseInput = Omit<QuieterSendInput, "html">;
export type QuieterSendOptions = {
  idempotencyKey?: string;
  signal?: AbortSignal;
};
export type QuieterRequestOptions = { signal?: AbortSignal };
export type QuieterListSuppressionsOptions = QuieterRequestOptions & {
  limit?: number;
  recipient?: string;
};
export type QuieterSuppressionPageOptions = QuieterListSuppressionsOptions & {
  cursor?: string;
};
export type QuieterFetch = (
  input: RequestInfo | URL,
  init?: RequestInit
) => Promise<Response>;
export type QuieterOptions = {
  apiKey: string;
  baseUrl?: string;
  fetch?: QuieterFetch;
};

export class Quieter {
  readonly #apiKey: string;
  readonly baseUrl: string;
  readonly #fetch: QuieterFetch;
  readonly inboxes = createAgentInboxClient(this.#request.bind(this));

  constructor(options: QuieterOptions) {
    if (!options.apiKey?.trim()) {
      throw new Error("quieter requires an apiKey.");
    }
    this.#apiKey = options.apiKey;
    if ("baseUrl" in options && !options.baseUrl?.trim()) {
      throw new Error(
        "Provide a baseUrl or omit it to use https://quieter.email."
      );
    }
    const baseUrl = new URL(options.baseUrl ?? "https://quieter.email");
    if (
      !["http:", "https:"].includes(baseUrl.protocol) ||
      baseUrl.username !== "" ||
      baseUrl.password !== "" ||
      baseUrl.search !== "" ||
      baseUrl.hash !== ""
    ) {
      throw new Error(
        "quieter requires an HTTP(S) baseUrl without credentials, a query, or a fragment."
      );
    }
    if (!baseUrl.pathname.endsWith("/")) {
      baseUrl.pathname += "/";
    }
    this.baseUrl = baseUrl.href;
    const fetchImpl = options.fetch ?? globalThis.fetch;
    if (fetchImpl === undefined) {
      throw new Error("quieter requires a fetch implementation.");
    }
    this.#fetch = fetchImpl;
  }

  async #request<T>(
    path: string | URL,
    schema: z.ZodType<T>,
    init: RequestInit = {},
    idempotencyKey?: string
  ): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("accept", "application/json");
    headers.set("authorization", `Bearer ${this.#apiKey}`);
    headers.set(API_VERSION_HEADER, API_COMPATIBILITY_DATE);
    let response: Response;
    let json: unknown;
    try {
      response = await this.#fetch(
        typeof path === "string" ? new URL(path.slice(1), this.baseUrl) : path,
        { method: "GET", ...init, headers, redirect: "error" }
      );
      json = await response.json().catch(() => null);
      init.signal?.throwIfAborted();
    } catch (error) {
      if (idempotencyKey !== undefined) {
        throw new QuieterTransportError(
          idempotencyKey,
          error,
          path === SEND_API_PATH ? "transactional" : "inbox"
        );
      }
      throw error;
    }
    if (!response.ok) {
      const error = z
        .object({
          code: z.string().optional(),
          error: z.string().optional(),
          issues: z.unknown().optional(),
          recipient: z.string().optional(),
        })
        .safeParse(json).data;
      throw new QuieterApiError({
        code: error?.code,
        headers: response.headers,
        idempotencyKey,
        issues: error?.issues,
        message: error?.error ?? `quieter API returned ${response.status}.`,
        recipient: error?.recipient,
        response: json,
        status: response.status,
      });
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      throw new QuieterApiError({
        headers: response.headers,
        idempotencyKey,
        message: "quieter API returned an unexpected response.",
        response: json,
        status: response.status,
      });
    }
    return parsed.data;
  }

  async getMessage(
    messageId: string,
    options: QuieterRequestOptions = {}
  ): Promise<QuieterMessageDelivery> {
    const normalized = messageId.trim();
    if (!normalized) {
      throw new Error("quieter requires a messageId.");
    }
    return await this.#request(
      `${MESSAGES_API_PATH}/${encodeURIComponent(normalized)}`,
      messageDeliverySchema,
      options
    );
  }

  async getSendStatus(
    idempotencyKey: string,
    options: QuieterRequestOptions = {}
  ): Promise<QuieterSendOperation> {
    return await this.#request(SEND_STATUS_API_PATH, sendOperationSchema, {
      ...options,
      headers: {
        "idempotency-key": sendIdempotencyKeySchema.parse(idempotencyKey),
      },
    });
  }

  async listSuppressions(
    options: QuieterListSuppressionsOptions = {}
  ): Promise<QuieterRecipientSuppression[]> {
    const { data } = await this.listSuppressionsPage(options);
    return data;
  }

  async listSuppressionsPage(
    options: QuieterSuppressionPageOptions = {}
  ): Promise<QuieterSuppressionPage> {
    const path = new URL(SUPPRESSIONS_API_PATH.slice(1), this.baseUrl);
    if (options.limit !== undefined) {
      path.searchParams.set("limit", String(options.limit));
    }
    if (options.cursor !== undefined) {
      path.searchParams.set("cursor", options.cursor);
    }
    if (options.recipient !== undefined) {
      path.searchParams.set("recipient", options.recipient);
    }
    return await this.#request(path, recipientSuppressionListSchema, {
      signal: options.signal,
    });
  }

  async send(
    input: QuieterSendInput,
    options: QuieterSendOptions = {}
  ): Promise<QuieterSendResult> {
    const attachments = await Promise.all(
      (input.attachments ?? []).map(
        async ({ content, contentEncoding, ...attachment }) => {
          if (typeof content === "string" && contentEncoding !== "raw") {
            return { ...attachment, content };
          }
          let bytes: Uint8Array;
          if (typeof content === "string") {
            bytes = new TextEncoder().encode(content);
          } else if (content instanceof Uint8Array) {
            bytes = content;
          } else if (content instanceof ArrayBuffer) {
            bytes = new Uint8Array(content);
          } else {
            bytes = new Uint8Array(await content.arrayBuffer());
          }
          let binary = "";
          for (const byte of bytes) {
            binary += String.fromCodePoint(byte);
          }
          return { ...attachment, content: btoa(binary) };
        }
      )
    );
    const idempotencyKey = sendIdempotencyKeySchema.parse(
      input.idempotencyKey ??
        options.idempotencyKey ??
        globalThis.crypto.randomUUID()
    );
    const result = await this.#request(
      SEND_API_PATH,
      sendMessageResultSchema,
      {
        body: JSON.stringify({ ...input, attachments, idempotencyKey }),
        headers: {
          "content-type": "application/json",
          "idempotency-key": idempotencyKey,
        },
        method: "POST",
        signal: options.signal,
      },
      idempotencyKey
    );
    return { ...result, idempotencyKey };
  }
}
