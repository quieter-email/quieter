import { serverEnv } from "@quieter/env/server";
import {
  boundMailCaptureContent,
  truncateMailCaptureText,
} from "@quieter/mail/capture";
import type { CapturedMailSnapshot } from "@quieter/mail/capture";
import { parseDraftAnchorFromHeaderReader } from "@quieter/mail/compose/draft-anchor";
import { matchesHistoryCorrespondent } from "@quieter/mail/correspondent-history";
import type { MailCategory as MailboxCategory } from "@quieter/mail/data-plane";
import {
  decodePartBody,
  decodeMimeHeaderValue,
  extractMessageAttachments,
  extractInlineMessageAttachments,
  extractMessageContent,
  findRenderablePart,
} from "@quieter/mail/message-content";
import {
  isIncomingInboxMessage,
  FILE_METADATA_PAGE_LIMIT,
  MAILBOX_LABELS,
  MAIL_UNREAD_LABEL,
  getLatestConversationMessageId,
  getMessageSortTimestamp,
  getMailConversationFolder,
  isIncomingConversationMessage,
} from "@quieter/mail/messages";
import type {
  MessageListItem,
  MessageInspectorResult,
  ListMessagesPageResult,
  ThreadMessagesResult,
  MailLabelListItem,
  MailboxSyncDelta,
  MessagePart,
} from "@quieter/mail/messages";
import { parseOtpTokenHeaders } from "@quieter/mail/otp-token";
import { getSenderAvatarUrls } from "@quieter/mail/sender-avatar";
import { getUnsubscribeKey } from "@quieter/mail/unsubscribe";
import { decodeHTML } from "entities";
import { z } from "zod";

import {
  gmailBackgroundQuotaMeter,
  gmailRequestQuotaUnits,
} from "./background-quota";
import { translateGmailSearchQuery } from "./search";

export {
  GmailBackgroundQuotaDeferredError,
  withGmailBackgroundQuota,
} from "./background-quota";

const headerSchema = z.object({
  name: z.string(),
  value: z.string(),
});

const messagePartFields = {
  filename: z.string().optional(),
  headers: z.array(headerSchema).optional(),
  mimeType: z.string().optional(),
  partId: z.string().optional(),
};

const messagePartSchema: z.ZodType<MessagePart> = z.lazy(() =>
  z.object({
    ...messagePartFields,
    body: z
      .object({
        attachmentId: z.string().optional(),
        data: z.string().optional(),
        size: z.number().optional(),
      })
      .optional(),
    parts: z.array(messagePartSchema).optional(),
  })
);

type ListMessagePart = Omit<MessagePart, "body" | "parts"> & {
  body?: Omit<NonNullable<MessagePart["body"]>, "data">;
  parts?: ListMessagePart[];
};

const listMessagePartSchema: z.ZodType<ListMessagePart> = z.lazy(() =>
  z.object({
    ...messagePartFields,
    body: z
      .object({
        attachmentId: z.string().optional(),
        size: z.number().optional(),
      })
      .optional(),
    parts: z.array(listMessagePartSchema).optional(),
  })
);

const gmailMessageSchema = z.object({
  historyId: z.string().optional(),
  id: z.string(),
  internalDate: z.string().optional(),
  labelIds: z.array(z.string()).optional(),
  payload: messagePartSchema.optional(),
  raw: z.string().optional(),
  snippet: z.string().optional(),
  threadId: z.string(),
});

const gmailMessageMutationSchema = z.object({
  historyId: z.string().optional(),
  id: z.string(),
  labelIds: z.array(z.string()).optional(),
});

const gmailThreadSchema = z.object({
  historyId: z.string().optional(),
  id: z.string(),
  messages: z.array(gmailMessageSchema).optional(),
  snippet: z.string().optional(),
});

const gmailThreadListMetadataSchema = gmailThreadSchema.extend({
  messages: z
    .array(
      gmailMessageSchema
        .omit({ raw: true })
        .extend({ payload: listMessagePartSchema.optional() })
    )
    .optional(),
});

const MAX_GMAIL_REPLAY_THREADS = 100;
export const gmailThreadChangeFactsSchema = z
  .object({
    threadIds: z.array(z.string()).max(MAX_GMAIL_REPLAY_THREADS),
    threads: z
      .array(gmailThreadListMetadataSchema.nullable())
      .max(MAX_GMAIL_REPLAY_THREADS),
  })
  .refine(
    ({ threadIds, threads }) =>
      threadIds.length === threads.length &&
      threads.every(
        (thread, index) => thread === null || thread.id === threadIds[index]
      )
  );

export type GmailThreadChangeFacts = z.infer<
  typeof gmailThreadChangeFactsSchema
>;

const gmailThreadLabelsSchema = z.object({
  id: z.string(),
  messages: z.array(gmailMessageSchema.pick({ labelIds: true })).optional(),
});

const gmailThreadMutationSchema = z.object({
  historyId: z.string().optional(),
  id: z.string(),
  messages: z.array(gmailMessageMutationSchema).optional(),
});

const gmailDraftSchema = z.object({
  id: z.string(),
  message: gmailMessageSchema.optional(),
});

const gmailAttachmentSchema = z.object({
  attachmentId: z.string().optional(),
  data: z.string().optional(),
  size: z.number().optional(),
});

const gmailApiErrorSchema = z.object({
  error: z.object({
    code: z.number().optional(),
    errors: z
      .array(
        z.object({
          domain: z.string().optional(),
          location: z.string().optional(),
          locationType: z.string().optional(),
          message: z.string().optional(),
          reason: z.string().optional(),
        })
      )
      .optional(),
    message: z.string().optional(),
    status: z.string().optional(),
  }),
});

const gmailLabelSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string().optional(),
});

const gmailProfileSchema = z.object({
  emailAddress: z.string(),
  historyId: z.string().optional(),
  messagesTotal: z.number().optional(),
  threadsTotal: z.number().optional(),
});

const gmailWatchSchema = z.object({
  expiration: z.string(),
  historyId: z.string(),
});

const listMessagesSchema = z.object({
  messages: z
    .array(z.object({ id: z.string(), threadId: z.string() }))
    .default([]),
  nextPageToken: z.string().optional(),
  resultSizeEstimate: z.number().optional(),
});

const listThreadsSchema = z.object({
  nextPageToken: z.string().optional(),
  resultSizeEstimate: z.number().optional(),
  threads: z
    .array(z.object({ historyId: z.string().optional(), id: z.string() }))
    .default([]),
});

const listDraftsSchema = z.object({
  drafts: z
    .array(
      z.object({
        id: z.string(),
        message: z
          .object({
            id: z.string(),
            threadId: z.string(),
          })
          .optional(),
      })
    )
    .default([]),
  nextPageToken: z.string().optional(),
  resultSizeEstimate: z.number().optional(),
});

const listLabelsSchema = z.object({
  labels: z.array(gmailLabelSchema).optional(),
});

const labelMutationSchema = gmailLabelSchema.extend({
  type: z.literal("user").default("user"),
});

const emptyGmailResponseSchema = z.object({}).loose();

const gmailHistoryMessageSchema = z.object({
  id: z.string(),
  threadId: z.string().optional(),
});

const gmailHistoryRecordSchema = z.object({
  id: z.string().optional(),
  labelsAdded: z
    .array(
      z.object({
        labelIds: z.array(z.string()).optional(),
        message: gmailHistoryMessageSchema,
      })
    )
    .optional(),
  labelsRemoved: z
    .array(
      z.object({
        labelIds: z.array(z.string()).optional(),
        message: gmailHistoryMessageSchema,
      })
    )
    .optional(),
  messagesAdded: z
    .array(
      z.object({
        message: gmailHistoryMessageSchema,
      })
    )
    .optional(),
  messagesDeleted: z
    .array(
      z.object({
        message: gmailHistoryMessageSchema,
      })
    )
    .optional(),
});

const listHistorySchema = z.object({
  history: z.array(gmailHistoryRecordSchema).optional(),
  historyId: z.string().optional(),
  nextPageToken: z.string().optional(),
});

export type GmailProfile = z.infer<typeof gmailProfileSchema>;
export type GmailWatch = {
  expiration: Date;
  historyId: string;
};
export type GmailMessage = z.infer<typeof gmailMessageSchema>;
export type GmailDraft = z.infer<typeof gmailDraftSchema>;
export type GmailAttachment = z.infer<typeof gmailAttachmentSchema>;
export type GmailServiceError = Error & {
  googleReason?: string;
  googleStatus?: string;
  status: number;
  retryAfterMs?: number;
};

export class GmailApiError extends Error implements GmailServiceError {
  readonly googleReason?: string;
  readonly googleStatus?: string;
  readonly status: number;
  retryAfterMs?: number;

  constructor(
    message: string,
    status: number,
    details: { googleReason?: string; googleStatus?: string }
  ) {
    super(message);
    this.name = "GmailApiError";
    this.status = status;
    this.googleReason = details.googleReason;
    this.googleStatus = details.googleStatus;
  }
}

export type GmailMessageIdPage = {
  messageIds: string[];
  nextPageToken?: string;
};
export {
  decodeMimeHeaderValue,
  extractMessageContent,
} from "@quieter/mail/message-content";

type ThreadListSummary = {
  latestMessageId?: string;
  inboxIncomingMessageIds: string[];
  labelIds: string[];
  messageCount: number;
  attachmentCount: number;
  attachmentNames: string[];
};

const GMAIL_BATCH_MESSAGE_CHUNK_SIZE = 25;
const GMAIL_METADATA_RETRY_LIMIT = 2;
const GMAIL_METADATA_RETRY_BASE_DELAY_MS = 250;
const GMAIL_METADATA_MAX_INLINE_DELAY_MS =
  GMAIL_METADATA_RETRY_BASE_DELAY_MS * 2 ** GMAIL_METADATA_RETRY_LIMIT;
const GMAIL_SERVICE_UNAVAILABLE_RETRY_AFTER_MS = 1000 * 5;
const GMAIL_RATE_LIMIT_REASONS = new Set([
  "dailylimitexceeded",
  "quotaexceeded",
  "ratelimitexceeded",
  "resourceexhausted",
  "userratelimitexceeded",
]);
const GMAIL_RATE_LIMIT_RETRY_AFTER_MS = 1000 * 60;
const GMAIL_MESSAGE_PAYLOAD_METADATA_FIELDS =
  "headers(name,value),mimeType,filename,body(attachmentId,size),parts(partId,mimeType,filename,headers(name,value),body(attachmentId,size),parts(partId,mimeType,filename,headers(name,value),body(attachmentId,size),parts(partId,mimeType,filename,headers(name,value),body(attachmentId,size),parts(partId,mimeType,filename,headers(name,value),body(attachmentId,size)))))";
const GMAIL_MESSAGE_METADATA_FIELDS = `id,threadId,labelIds,snippet,historyId,internalDate,payload(${GMAIL_MESSAGE_PAYLOAD_METADATA_FIELDS})`;
const GMAIL_THREAD_DETAIL_MESSAGE_FIELDS =
  "id,threadId,labelIds,snippet,historyId,internalDate,payload";
const GMAIL_THREAD_DETAIL_FIELDS = `id,snippet,messages(${GMAIL_THREAD_DETAIL_MESSAGE_FIELDS})`;
const GMAIL_THREAD_LIST_METADATA_FIELDS = `id,historyId,snippet,messages(id,threadId,labelIds,snippet,historyId,internalDate,payload(${GMAIL_MESSAGE_PAYLOAD_METADATA_FIELDS}))`;
const GMAIL_MESSAGE_LIST_FIELDS =
  "messages(id,threadId),nextPageToken,resultSizeEstimate";
const GMAIL_THREAD_LIST_FIELDS =
  "threads(id,historyId),nextPageToken,resultSizeEstimate";
const GMAIL_DRAFT_LIST_FIELDS =
  "drafts(id,message(id,threadId)),nextPageToken,resultSizeEstimate";
const GMAIL_LABEL_LIST_FIELDS = "labels(id,name,type)";
const GMAIL_PROFILE_FIELDS =
  "emailAddress,historyId,messagesTotal,threadsTotal";
const GMAIL_HISTORY_FIELDS =
  "history(id,messagesAdded(message(id,threadId)),messagesDeleted(message(id,threadId)),labelsAdded(message(id,threadId),labelIds),labelsRemoved(message(id,threadId),labelIds)),historyId,nextPageToken";

const normalizeLabelIds = (
  labelIds: string[] | undefined
): string[] | undefined => {
  if (labelIds === undefined || labelIds.length === 0) {
    return undefined;
  }

  const normalized = [
    ...new Set(labelIds.map((labelId) => labelId.trim()).filter(Boolean)),
  ];
  return normalized.length > 0 ? normalized : undefined;
};

const hasUnreadLabel = (labelIds: string[] | undefined): boolean =>
  labelIds !== undefined && labelIds.includes(MAIL_UNREAD_LABEL);

const hasDraftLabel = (labelIds: string[] | undefined): boolean =>
  labelIds !== undefined && labelIds.includes(MAILBOX_LABELS.drafts);

const isMessageInMailbox = (
  mailbox: MailboxCategory,
  labelIds: string[] | undefined
): boolean => {
  if (mailbox === "later") {
    return !(labelIds ?? []).some((label) =>
      ["SPAM", "TRASH", "DRAFT", "SENT"].includes(label)
    );
  }
  if (mailbox === "done") {
    return !(labelIds ?? []).some((label) =>
      ["INBOX", "SPAM", "TRASH", "DRAFT", "SENT"].includes(label)
    );
  }
  if (mailbox === "important") {
    return false;
  }
  if (labelIds === undefined || !labelIds.includes(MAILBOX_LABELS[mailbox])) {
    return false;
  }
  if (mailbox === "trash") {
    return true;
  }
  if (labelIds.includes(MAILBOX_LABELS.trash)) {
    return false;
  }
  if (mailbox !== "spam" && labelIds.includes(MAILBOX_LABELS.spam)) {
    return false;
  }
  return true;
};

const getThreadMailboxMessages = <
  Message extends Pick<GmailMessage, "labelIds">,
>({
  mailbox,
  messages,
}: {
  mailbox?: MailboxCategory;
  messages: Message[];
}): Message[] => {
  const publishedMessages = messages.filter(
    (message) => !hasDraftLabel(message.labelIds)
  );
  if (
    mailbox === "done" &&
    publishedMessages.some(
      (message) => message.labelIds?.includes("INBOX") === true
    )
  ) {
    return [];
  }
  return mailbox
    ? publishedMessages.filter((message) =>
        isMessageInMailbox(mailbox, normalizeLabelIds(message.labelIds))
      )
    : publishedMessages;
};

const isNonEmptyString = (value: string | null | undefined): value is string =>
  value !== null && value !== undefined && value.trim() !== "";

const isAborted = (signal: AbortSignal | undefined): boolean =>
  signal?.aborted === true;

const parseBatchJsonBody = (body: string): unknown =>
  body.trim() === "" ? {} : JSON.parse(body);

const createServiceError = (
  message: string,
  status: number
): GmailServiceError => Object.assign(new Error(message), { status });

const appendGmailQueryTerms = (
  query: string | undefined,
  terms: readonly string[]
): string => [query?.trim(), ...terms].filter(Boolean).join(" ");

const getListMessagesQuery = (
  mailbox: MailboxCategory | undefined,
  query: string | undefined,
  includeDrafts = false
): string | undefined => {
  const gmailQuery = query?.replaceAll(
    /"(?:\\.|[^"\\])*"|(?<boundary>^|[\s({])(?<negated>-?)is:(?<quote>"?)(?<status>inbox|inbound|outbound|sent|spam|trash)\k<quote>(?=$|[\s)}])/giu,
    (
      match,
      boundary: string | undefined,
      negated: string | undefined,
      _quote: string | undefined,
      status: string | undefined
    ) => {
      if (status === undefined) {
        return match;
      }
      const value = status.toLowerCase();
      if (includeDrafts && (value === "inbound" || value === "outbound")) {
        const outbound = (value === "outbound") !== (negated === "-");
        return `${boundary ?? ""}${outbound ? "(in:sent OR in:drafts)" : "(-in:sent -in:drafts)"}`;
      }
      if (value === "inbound") {
        return `${boundary ?? ""}${negated === "-" ? "" : "-"}in:sent`;
      }
      return `${boundary ?? ""}${negated ?? ""}in:${value === "outbound" ? "sent" : value}`;
    }
  );
  if (mailbox === "later") {
    return appendGmailQueryTerms(gmailQuery, [
      "-in:spam",
      "-in:trash",
      "-in:drafts",
      "-in:sent",
    ]);
  }
  if (mailbox === "done") {
    return appendGmailQueryTerms(gmailQuery, [
      "-in:inbox",
      "-in:spam",
      "-in:trash",
      "-in:drafts",
      "-in:sent",
    ]);
  }
  if (mailbox === "unread") {
    return appendGmailQueryTerms(gmailQuery, ["-in:spam", "-in:trash"]);
  }
  const trimmedQuery = gmailQuery?.trim();
  return trimmedQuery === undefined || trimmedQuery === ""
    ? undefined
    : trimmedQuery;
};

const isKnownGmailRateLimit = (details: {
  googleReason?: string;
  googleStatus?: string;
  message?: string;
  status: number;
}) => {
  if (details.status === 429 || details.status === 503) {
    return true;
  }

  if (details.status !== 403) {
    return false;
  }

  if (
    details.googleReason !== undefined &&
    details.googleReason !== "" &&
    GMAIL_RATE_LIMIT_REASONS.has(details.googleReason)
  ) {
    return true;
  }

  if (details.googleStatus === "RESOURCE_EXHAUSTED") {
    return true;
  }

  const normalizedMessage = details.message?.trim().toLowerCase();
  if (normalizedMessage === undefined || normalizedMessage === "") {
    return false;
  }
  return (
    normalizedMessage.includes("quota exceeded") ||
    normalizedMessage.includes("rate limit exceeded") ||
    normalizedMessage.includes("resource exhausted")
  );
};

const toAbortError = (reason: unknown): Error =>
  reason instanceof Error ? reason : new Error("Aborted", { cause: reason });

const parseGoogleApiErrorBody = (body: string) => {
  if (body.trim() === "") {
    return null;
  }

  try {
    const json: unknown = JSON.parse(body);
    return gmailApiErrorSchema.parse(json);
  } catch {
    return null;
  }
};

const applyRetryAfterHeader = (
  error: GmailServiceError,
  response: Response
): void => {
  const retryAfterHeader = response.headers.get("retry-after");
  if (!isNonEmptyString(retryAfterHeader)) {
    return;
  }

  const retryAfterSeconds = Number(retryAfterHeader);
  if (Number.isFinite(retryAfterSeconds) && retryAfterSeconds >= 0) {
    error.retryAfterMs = retryAfterSeconds * 1000;
    return;
  }
  const retryAt = Date.parse(retryAfterHeader);
  if (Number.isFinite(retryAt)) {
    error.retryAfterMs = Math.max(0, retryAt - Date.now());
  }
};

const createGoogleApiError = async (
  response: Response
): Promise<GmailServiceError> => {
  const body = await response.text().catch(() => "");
  const parsedBody = parseGoogleApiErrorBody(body);
  const googleMessage = parsedBody?.error.message?.trim();
  const googleStatus = parsedBody?.error.status?.trim().toUpperCase();
  const googleReason = parsedBody?.error.errors?.[0]?.reason
    ?.trim()
    .toLowerCase();
  const message =
    googleMessage ||
    body.trim() ||
    `Google API request failed with status ${response.status}.`;
  const error = new GmailApiError(message, response.status, {
    googleReason,
    googleStatus,
  });
  applyRetryAfterHeader(error, response);
  if (response.status === 403 && googleReason === "dailylimitexceeded") {
    await gmailBackgroundQuotaMeter()?.observeProjectLimit(
      error.retryAfterMs ?? 15 * 60_000
    );
  }
  if (
    error.retryAfterMs === undefined &&
    isKnownGmailRateLimit({
      googleReason,
      googleStatus,
      message,
      status: response.status,
    })
  ) {
    error.retryAfterMs =
      response.status === 503
        ? GMAIL_SERVICE_UNAVAILABLE_RETRY_AFTER_MS
        : GMAIL_RATE_LIMIT_RETRY_AFTER_MS;
  }
  return error;
};

const isErrorWithStatus = (error: unknown): error is GmailServiceError =>
  typeof error === "object" &&
  error !== null &&
  "status" in error &&
  typeof (error as { status?: unknown }).status === "number";

export const isGmailServiceError = (
  error: unknown
): error is GmailServiceError => isErrorWithStatus(error);

export const isGmailRateLimitedError = (
  error: unknown
): error is GmailServiceError & { status: 403 | 429 | 503 } =>
  isErrorWithStatus(error) &&
  isKnownGmailRateLimit({
    googleReason:
      "googleReason" in error && typeof error.googleReason === "string"
        ? error.googleReason
        : undefined,
    googleStatus:
      "googleStatus" in error && typeof error.googleStatus === "string"
        ? error.googleStatus
        : undefined,
    message: typeof error.message === "string" ? error.message : undefined,
    status: error.status,
  });

const sleep = async (
  durationMs: number,
  signal?: AbortSignal
): Promise<void> => {
  if (signal?.aborted === true) {
    throw toAbortError(signal.reason);
  }

  const wait = Promise.withResolvers<true>();
  const timer: {
    id?: ReturnType<typeof globalThis.setTimeout>;
  } = {};
  const onAbort = () => {
    if (timer.id !== undefined) {
      globalThis.clearTimeout(timer.id);
    }
    signal?.removeEventListener("abort", onAbort);
    wait.reject(toAbortError(signal?.reason));
  };

  timer.id = globalThis.setTimeout(() => {
    signal?.removeEventListener("abort", onAbort);
    wait.resolve(true);
  }, durationMs);

  signal?.addEventListener("abort", onAbort, { once: true });
  await wait.promise;
};

const getRetryDelayMs = (attempt: number, retryAfterMs?: number) => {
  if (retryAfterMs !== undefined && retryAfterMs !== null) {
    return retryAfterMs;
  }

  const backoffMs = GMAIL_METADATA_RETRY_BASE_DELAY_MS * 2 ** attempt;
  return backoffMs + Math.floor(Math.random() * 100);
};

type GmailRequestQuery = Record<
  string,
  string | number | boolean | undefined | string[] | readonly string[]
>;

const appendQueryParameters = (
  searchParams: URLSearchParams,
  query: GmailRequestQuery = {}
) => {
  for (const [key, rawValue] of Object.entries(query)) {
    if (rawValue === undefined || rawValue === null) {
      continue;
    }
    const values = Array.isArray(rawValue) ? rawValue : [rawValue];
    for (const value of values) {
      if (value === undefined || value === null) {
        continue;
      }
      searchParams.append(key, String(value));
    }
  }
};

const buildGmailPathWithQuery = (path: string, query?: GmailRequestQuery) => {
  const url = new URL(`https://gmail.googleapis.com${path}`);
  appendQueryParameters(url.searchParams, query);
  return `${url.pathname}${url.search}`;
};

const chunkArray = <TValue>(
  items: readonly TValue[],
  size: number
): TValue[][] => {
  if (items.length === 0) {
    return [];
  }

  const chunks: TValue[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
};

const buildBatchPart = (boundary: string, id: string, pathWithQuery: string) =>
  [
    `--${boundary}`,
    "Content-Type: application/http",
    `Content-ID: <${id}>`,
    "",
    `GET ${pathWithQuery} HTTP/1.1`,
    "",
    "",
  ].join("\r\n");

const parseBatchResponseParts = (response: Response, text: string) => {
  const contentType = response.headers.get("content-type") ?? "";
  const boundaryMatch = /boundary="?(?<boundary>[^";]+)"?/iu.exec(contentType);
  const boundary = boundaryMatch?.groups?.boundary?.trim();

  if (boundary === undefined || boundary === "") {
    throw new Error(
      "Gmail batch response did not include a multipart boundary."
    );
  }

  return text
    .split(`--${boundary}`)
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && part !== "--")
    .map((part) => {
      const normalizedPart = part.replaceAll("\r\n", "\n");
      const nestedResponseIndex = normalizedPart.indexOf("\n\n");
      const outerHeaders =
        nestedResponseIndex === -1
          ? ""
          : normalizedPart.slice(0, nestedResponseIndex);
      const contentId =
        /^content-id:\s*<?(?:response-)?(?<contentId>[^>\s]+)>?$/imu
          .exec(outerHeaders)
          ?.groups?.contentId?.trim();
      const nestedResponse =
        nestedResponseIndex === -1
          ? normalizedPart
          : normalizedPart.slice(nestedResponseIndex + 2);

      const nestedHeadersIndex = nestedResponse.indexOf("\n\n");
      const responseHead =
        nestedHeadersIndex === -1
          ? nestedResponse.trim()
          : nestedResponse.slice(0, nestedHeadersIndex).trim();
      const responseBody =
        nestedHeadersIndex === -1
          ? ""
          : nestedResponse.slice(nestedHeadersIndex + 2).trim();

      const [statusLine] = responseHead.split("\n");
      const statusMatch = /^HTTP\/\d+(?:\.\d+)?\s+(?<status>\d{3})/u.exec(
        statusLine
      );
      const statusCode = statusMatch?.groups?.status;
      const status =
        statusCode !== undefined && statusCode !== ""
          ? Number(statusCode)
          : Number.NaN;

      if (!Number.isFinite(status)) {
        throw new TypeError(
          "Gmail batch response part did not include a valid HTTP status."
        );
      }

      const headers = new Headers();
      for (const line of responseHead.split("\n").slice(1)) {
        const separator = line.indexOf(":");
        if (separator > 0) {
          headers.append(
            line.slice(0, separator).trim(),
            line.slice(separator + 1).trim()
          );
        }
      }
      return {
        body: responseBody,
        contentId,
        headers,
        status,
      };
    });
};

const requestGmail = async <T>(
  accessToken: string,
  path: string,
  schema: z.ZodType<T>,
  options?: {
    method?: "GET" | "POST" | "PUT" | "DELETE";
    query?: GmailRequestQuery;
    body?: unknown;
    signal?: AbortSignal;
  }
): Promise<T> => {
  options?.signal?.throwIfAborted();
  if (
    serverEnv.QUIETER_DEPLOYMENT_ENV === "local" &&
    options?.method !== undefined &&
    options.method !== "GET"
  ) {
    if (serverEnv.QUIETER_LOCAL_PROVIDER_MODE !== "write") {
      throw createServiceError(
        "This development environment can read your mailbox, but cannot change it.",
        403
      );
    }
    if (
      (path.endsWith("/watch") || path.endsWith("/stop")) &&
      serverEnv.QUIETER_LOCAL_GMAIL_WATCH_OWNER !== "local"
    ) {
      throw createServiceError(
        "Mailbox notifications are managed by the other environment.",
        403
      );
    }
    const profile = await requestGmail(
      accessToken,
      "/gmail/v1/users/me/profile",
      z.object({ emailAddress: z.email() }),
      { signal: options?.signal }
    );
    const accounts =
      serverEnv.QUIETER_LOCAL_GMAIL_WRITE_ACCOUNTS?.split(",").map((account) =>
        account.trim().toLowerCase()
      ) ?? [];
    if (!accounts.includes(profile.emailAddress.toLowerCase())) {
      throw createServiceError(
        "This mailbox is not enabled for development write tests.",
        403
      );
    }
  }
  const url = new URL(`https://gmail.googleapis.com${path}`);
  appendQueryParameters(url.searchParams, options?.query);

  const headers = new Headers({
    Authorization: `Bearer ${accessToken}`,
  });

  let body: string | undefined;
  if (options?.body !== undefined && options.body !== null) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(options.body);
  }

  const quota = gmailBackgroundQuotaMeter();
  if (quota !== undefined) {
    await quota.reserve(
      gmailRequestQuotaUnits(url, options?.method ?? "GET"),
      url.pathname.endsWith("/watch") ? "watch" : "work"
    );
  }

  options?.signal?.throwIfAborted();
  const response = await fetch(url.toString(), {
    body,
    cache: "no-store",
    headers,
    method: options?.method ?? "GET",
    signal: options?.signal,
  });

  if (!response.ok) {
    throw await createGoogleApiError(response);
  }

  const text = await response.text();
  const trimmed = text.trim();
  const parsed: unknown = trimmed === "" ? {} : JSON.parse(trimmed);
  return schema.parse(parsed);
};

const getHeader = (message: GmailMessage, name: string): string | undefined => {
  const headers = message.payload?.headers;
  return decodeMimeHeaderValue(
    headers?.find((header) => header.name.toLowerCase() === name.toLowerCase())
      ?.value
  );
};

const decodeBase64UrlToBytes = (value: string) => {
  const padded = value
    .replaceAll("-", "+")
    .replaceAll("_", "/")
    .padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), (char) => char.codePointAt(0) ?? 0);
};

const decodeRawMessageText = (raw: string | undefined): string | undefined => {
  if (raw === undefined || raw.trim() === "") {
    return undefined;
  }

  return new TextDecoder().decode(decodeBase64UrlToBytes(raw));
};

export const extractListUnsubscribeTargets = (value: string | undefined) => {
  const normalized = decodeMimeHeaderValue(value)?.trim();
  let mailto: string | undefined;
  let url: string | undefined;

  for (const candidate of normalized
    ?.match(/<[^>]+>|[^,]+/gu)
    ?.map((entry) => entry.trim().replaceAll(/^<|>$/gu, "").trim())
    .filter(Boolean) ?? []) {
    const normalizedCandidate = candidate.toLowerCase();
    if (
      !normalizedCandidate.startsWith("mailto:") &&
      !normalizedCandidate.startsWith("http://") &&
      !normalizedCandidate.startsWith("https://")
    ) {
      continue;
    }

    try {
      const parsedUrl = new URL(candidate);

      if (mailto === undefined && parsedUrl.protocol === "mailto:") {
        const pathname = decodeURIComponent(parsedUrl.pathname).trim();
        const queryTo = parsedUrl.searchParams.get("to")?.trim();

        if (pathname !== "" || (queryTo !== undefined && queryTo !== "")) {
          mailto = candidate;
        }
      }

      if (
        url === undefined &&
        (parsedUrl.protocol === "http:" || parsedUrl.protocol === "https:")
      ) {
        url = candidate;
      }
    } catch {
      continue;
    }
  }

  return { mailto, url };
};

export const getMessageAttachment = async (
  accessToken: string,
  messageId: string,
  attachmentId: string,
  signal?: AbortSignal
): Promise<GmailAttachment> =>
  await requestGmail(
    accessToken,
    `/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
    gmailAttachmentSchema,
    { signal }
  );

const resolveRenderablePartBody = async (
  accessToken: string,
  message: GmailMessage,
  mimeType: "text/html" | "text/plain",
  signal?: AbortSignal
): Promise<string | undefined> => {
  const renderablePart = findRenderablePart(message.payload, mimeType);
  if (renderablePart === undefined) {
    return undefined;
  }

  const inlineData = renderablePart.body?.data;
  if (inlineData !== undefined && inlineData !== "") {
    return decodePartBody(renderablePart);
  }

  const attachmentId = renderablePart.body?.attachmentId?.trim();
  if (attachmentId === undefined || attachmentId === "") {
    return undefined;
  }

  const attachment = await getMessageAttachment(
    accessToken,
    message.id,
    attachmentId,
    signal
  );
  const attachmentData = attachment.data;
  if (attachmentData === undefined || attachmentData === "") {
    return undefined;
  }

  return decodePartBody({
    ...renderablePart,
    body: {
      ...renderablePart.body,
      data: attachmentData,
    },
  });
};

const resolveMessageContent = async (
  accessToken: string,
  message: GmailMessage,
  signal?: AbortSignal
) => {
  const inlineContent = extractMessageContent(message.payload);
  const [html, text] = await Promise.all([
    inlineContent.html !== undefined && inlineContent.html !== ""
      ? inlineContent.html
      : resolveRenderablePartBody(accessToken, message, "text/html", signal),
    inlineContent.text !== undefined && inlineContent.text !== ""
      ? inlineContent.text
      : resolveRenderablePartBody(accessToken, message, "text/plain", signal),
  ]);

  return { html, text };
};

const toMessageListItem = async (
  accessToken: string,
  message: GmailMessage,
  options: {
    includeAttachmentMetadata?: boolean;
    includeBody?: boolean;
    threadSummary?: ThreadListSummary;
  } = {},
  signal?: AbortSignal
): Promise<MessageListItem> => {
  const includeBody = options.includeBody ?? false;
  const labelIds = normalizeLabelIds(message.labelIds) ?? [];
  const content = includeBody
    ? await resolveMessageContent(accessToken, message, signal)
    : { html: undefined, text: undefined };
  const from = getHeader(message, "From");
  const unsubscribeTargets = extractListUnsubscribeTargets(
    getHeader(message, "List-Unsubscribe")
  );
  const snippet = decodeMimeHeaderValue(message.snippet);

  return {
    attachments:
      includeBody || options.includeAttachmentMetadata === true
        ? extractMessageAttachments(message.payload, content.html)
        : undefined,
    baseRevision: labelIds?.includes(MAILBOX_LABELS.drafts)
      ? message.id
      : undefined,
    bcc: getHeader(message, "Bcc"),
    bodyHtml: content.html,
    bodyText: content.text,
    cc: getHeader(message, "Cc"),
    date: getHeader(message, "Date"),
    draftAnchor: parseDraftAnchorFromHeaderReader((name) =>
      getHeader(message, name)
    ),
    from,
    id: message.id,
    inReplyTo: getHeader(message, "In-Reply-To"),
    inlineImages: includeBody
      ? extractInlineMessageAttachments(message.payload, content.html)
      : undefined,
    internalDate: message.internalDate,
    isUnread: hasUnreadLabel(labelIds),
    labelIds,
    messageHeaderId: getHeader(message, "Message-ID"),
    otpToken: parseOtpTokenHeaders(message.payload?.headers ?? []) ?? undefined,
    references: getHeader(message, "References"),
    replyTo: getHeader(message, "Reply-To"),
    senderAvatarUrls: await getSenderAvatarUrls(from, {
      headers: message.payload?.headers ?? [],
    }),
    snippet: snippet === undefined ? undefined : decodeHTML(snippet),
    sourceRevision: message.historyId,
    subject: getHeader(message, "Subject"),
    threadAttachmentCount: options.threadSummary?.attachmentCount,
    threadAttachmentNames: options.threadSummary?.attachmentNames,
    threadId: message.threadId,
    threadInboxIncomingMessageIds:
      options.threadSummary?.inboxIncomingMessageIds,
    threadLabelIds: options.threadSummary?.labelIds,
    threadLatestMessageId: options.threadSummary?.latestMessageId,
    threadMessageCount: options.threadSummary?.messageCount,
    to: getHeader(message, "To"),
    unsubscribeKey: getUnsubscribeKey(message.payload?.headers ?? []),
    unsubscribeMailto: unsubscribeTargets.mailto,
    unsubscribeUrl: unsubscribeTargets.url,
  };
};

const getMessageTimestamp = (message: MessageListItem): number => {
  const source = message.internalDate ?? message.date;
  if (source === undefined || source === "") {
    return 0;
  }

  const numeric = Number(source);
  const parsedDate = Number.isFinite(numeric)
    ? new Date(numeric)
    : new Date(source);
  const timestamp = parsedDate.getTime();

  return Number.isNaN(timestamp) ? 0 : timestamp;
};

const listMessages = async (
  accessToken: string,
  options?: {
    pageToken?: string;
    maxResults?: number;
    mailbox?: MailboxCategory;
    query?: string;
    includeSpamTrash?: boolean;
    labelIds?: string[];
    signal?: AbortSignal;
  }
) => {
  const includesSpamTrash =
    options?.includeSpamTrash === true ||
    options?.mailbox === "spam" ||
    options?.mailbox === "trash";

  return await requestGmail(
    accessToken,
    "/gmail/v1/users/me/messages",
    listMessagesSchema,
    {
      query: {
        fields: GMAIL_MESSAGE_LIST_FIELDS,
        includeSpamTrash: includesSpamTrash ? true : undefined,
        labelIds:
          options?.labelIds ??
          (options?.mailbox !== undefined &&
          options.mailbox !== "important" &&
          options.mailbox !== "done" &&
          options.mailbox !== "later"
            ? [MAILBOX_LABELS[options.mailbox]]
            : undefined),
        maxResults: options?.maxResults ?? 20,
        pageToken: options?.pageToken,
        q: getListMessagesQuery(options?.mailbox, options?.query),
      },
      signal: options?.signal,
    }
  );
};

const listThreads = async (
  accessToken: string,
  options?: {
    pageToken?: string;
    maxResults?: number;
    mailbox?: MailboxCategory;
    query?: string;
    signal?: AbortSignal;
  }
) => {
  const includesSpamTrash =
    options?.mailbox === "spam" || options?.mailbox === "trash";
  return await requestGmail(
    accessToken,
    "/gmail/v1/users/me/threads",
    listThreadsSchema,
    {
      query: {
        fields: GMAIL_THREAD_LIST_FIELDS,
        includeSpamTrash: includesSpamTrash ? true : undefined,
        labelIds:
          options?.mailbox !== undefined &&
          options.mailbox !== "important" &&
          options.mailbox !== "done" &&
          options.mailbox !== "later"
            ? [MAILBOX_LABELS[options.mailbox]]
            : undefined,
        maxResults: options?.maxResults ?? 15,
        pageToken: options?.pageToken,
        q: getListMessagesQuery(options?.mailbox, options?.query),
      },
      signal: options?.signal,
    }
  );
};

export { serializeGmailSearchExpression } from "./search";

export const listGmailBulkCandidates = async (
  accessToken: string,
  options: {
    includeSpamTrash: boolean;
    labelIds: string[];
    maxResults: number;
    pageToken?: string;
    query: string;
  }
) => await listMessages(accessToken, options);

export const listGmailBulkChanges = async (
  accessToken: string,
  startHistoryId: string,
  pageToken?: string
) => {
  const page = await requestGmail(
    accessToken,
    "/gmail/v1/users/me/history",
    listHistorySchema,
    {
      query: {
        fields: GMAIL_HISTORY_FIELDS,
        // Fast Inbox Done only removes INBOX. Pure removals cannot reintroduce
        // a sealed target, and including them rescans the job's own writes.
        historyTypes: ["messageAdded", "messageDeleted", "labelAdded"],
        maxResults: 500,
        pageToken,
        startHistoryId,
      },
    }
  );
  return page;
};

export const getGmailBulkMessageState = async (
  accessToken: string,
  id: string
) =>
  await requestGmail(
    accessToken,
    `/gmail/v1/users/me/messages/${encodeURIComponent(id)}`,
    gmailMessageSchema.pick({
      historyId: true,
      id: true,
      internalDate: true,
      labelIds: true,
      threadId: true,
    }),
    {
      query: {
        fields: "historyId,id,internalDate,labelIds,threadId",
        format: "metadata",
      },
    }
  );

export const listGmailMessageIds = async (
  accessToken: string,
  options?: {
    pageToken?: string;
    maxResults?: number;
    mailbox?: MailboxCategory;
    query?: string;
    signal?: AbortSignal;
    includeSpamTrash?: boolean;
  }
): Promise<GmailMessageIdPage> => {
  const response = await listMessages(accessToken, options);

  return {
    messageIds: response.messages.map((message) => message.id),
    nextPageToken: response.nextPageToken,
  };
};

export const getGmailMessageCount = async (
  accessToken: string,
  options?: {
    accurateUpTo?: number;
    countBy?: "messages" | "threads";
    mailbox?: MailboxCategory;
    query?: string;
    signal?: AbortSignal;
  }
) => {
  if (options?.accurateUpTo !== undefined) {
    const { accurateUpTo, countBy = "messages", ...listOptions } = options;
    const countLimit = Math.max(0, Math.floor(accurateUpTo));
    if (countBy === "threads") {
      let pageToken: string | undefined;
      let total = 0;
      do {
        const page = await listThreads(accessToken, {
          ...listOptions,
          maxResults: Math.min(500, countLimit + 1 - total),
          pageToken,
        });
        total += page.threads.length;
        pageToken = page.nextPageToken;
      } while (pageToken && total <= countLimit);
      return total;
    }

    const countAccurateMessages = async (
      pageToken: string | undefined,
      messageCount: number,
      resultSizeEstimate: number
    ): Promise<number> => {
      const result = await listMessages(accessToken, {
        ...listOptions,
        maxResults: Math.min(500, Math.max(1, countLimit + 1 - messageCount)),
        pageToken,
      });
      const nextResultSizeEstimate = Math.max(
        resultSizeEstimate,
        result.resultSizeEstimate ?? 0
      );
      const nextMessageCount = messageCount + result.messages.length;
      const { nextPageToken } = result;

      if (
        nextPageToken !== undefined &&
        nextPageToken !== "" &&
        nextMessageCount <= countLimit
      ) {
        return await countAccurateMessages(
          nextPageToken,
          nextMessageCount,
          nextResultSizeEstimate
        );
      }

      return nextPageToken !== undefined && nextPageToken !== ""
        ? Math.max(nextResultSizeEstimate, nextMessageCount)
        : nextMessageCount;
    };

    return await countAccurateMessages(undefined, 0, 0);
  }

  const result = await listMessages(accessToken, {
    mailbox: options?.mailbox,
    maxResults: 1,
    query: options?.query,
    signal: options?.signal,
  });

  return result.resultSizeEstimate;
};

const listDrafts = async (
  accessToken: string,
  options?: {
    pageToken?: string;
    maxResults?: number;
    query?: string;
    signal?: AbortSignal;
  }
) =>
  await requestGmail(
    accessToken,
    "/gmail/v1/users/me/drafts",
    listDraftsSchema,
    {
      query: {
        fields: GMAIL_DRAFT_LIST_FIELDS,
        maxResults: options?.maxResults ?? 20,
        pageToken: options?.pageToken,
        q: (() => {
          const trimmedQuery = options?.query?.trim();
          return trimmedQuery === undefined || trimmedQuery === ""
            ? undefined
            : trimmedQuery;
        })(),
      },
      signal: options?.signal,
    }
  );

export const getDraft = async (
  accessToken: string,
  draftId: string,
  signal?: AbortSignal
): Promise<GmailDraft> =>
  await requestGmail(
    accessToken,
    `/gmail/v1/users/me/drafts/${encodeURIComponent(draftId)}`,
    gmailDraftSchema,
    {
      query: { format: "full" },
      signal,
    }
  );

const getDraftIdForMessageHeaderId = async (
  accessToken: string,
  messageHeaderId: string,
  threadId: string,
  signal?: AbortSignal
) => {
  const list = await listDrafts(accessToken, {
    maxResults: 10,
    query: `rfc822msgid:${messageHeaderId}`,
    signal,
  });

  return list.drafts.find((draft) => draft.message?.threadId === threadId)?.id;
};

export const findGmailComposeDraft = async (
  accessToken: string,
  messageHeaderId: string,
  signal?: AbortSignal
): Promise<GmailDraft | null> => {
  const list = await listDrafts(accessToken, {
    maxResults: 2,
    query: `rfc822msgid:${messageHeaderId}`,
    signal,
  });
  const [draft] = list.drafts;
  return draft === undefined
    ? null
    : // oxlint-disable-next-line no-use-before-define -- Service declarations initialize before requests run.
      await getDraft(accessToken, draft.id, signal);
};

export const findGmailComposeSentMessage = async (
  accessToken: string,
  messageHeaderId: string,
  signal?: AbortSignal
): Promise<GmailMessage | null> => {
  const list = await listMessages(accessToken, {
    mailbox: "sent",
    maxResults: 2,
    query: `rfc822msgid:${messageHeaderId}`,
    signal,
  });
  const [message] = list.messages;
  return message === undefined
    ? null
    : // oxlint-disable-next-line no-use-before-define -- Service declarations initialize before requests run.
      await getGmailMessageMetadata(accessToken, message.id, signal);
};

export const getGmailProfile = async (
  accessToken: string,
  signal?: AbortSignal
): Promise<GmailProfile> =>
  await requestGmail(
    accessToken,
    "/gmail/v1/users/me/profile",
    gmailProfileSchema,
    {
      query: {
        fields: GMAIL_PROFILE_FIELDS,
      },
      signal,
    }
  );

const requestGmailMessageMetadata = async (
  accessToken: string,
  messageId: string,
  signal?: AbortSignal
): Promise<GmailMessage> =>
  await requestGmail(
    accessToken,
    `/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}`,
    gmailMessageSchema,
    {
      query: {
        fields: GMAIL_MESSAGE_METADATA_FIELDS,
        format: "full",
      },
      signal,
    }
  );

export const getGmailMessageMetadata = async (
  accessToken: string,
  messageId: string,
  signal?: AbortSignal
): Promise<GmailMessage> => {
  const fetchMetadata = async (attempt: number): Promise<GmailMessage> => {
    try {
      return await requestGmailMessageMetadata(accessToken, messageId, signal);
    } catch (error) {
      const shouldRetry =
        isErrorWithStatus(error) &&
        error.status === 429 &&
        attempt < GMAIL_METADATA_RETRY_LIMIT &&
        (error.retryAfterMs ?? 0) <= GMAIL_METADATA_MAX_INLINE_DELAY_MS &&
        !isAborted(signal);

      if (!shouldRetry) {
        throw error;
      }

      await sleep(getRetryDelayMs(attempt, error.retryAfterMs), signal);
      return await fetchMetadata(attempt + 1);
    }
  };

  return await fetchMetadata(0);
};

const getGmailMetadataBatch = async <T>(
  resource: "message" | "thread",
  schema: z.ZodType<T>,
  fields: string,
  accessToken: string,
  ids: readonly string[],
  signal?: AbortSignal,
  format: "full" | "minimal" | "metadata" = "full",
  retry: "inline" | "defer" = "inline"
): Promise<(T | null)[]> => {
  if (ids.length === 0) {
    return [];
  }

  const boundary = `batch_${crypto.randomUUID().replaceAll("-", "")}`;
  const body = [
    ...ids.map((id, index) =>
      buildBatchPart(
        boundary,
        `${resource}-${index}`,
        buildGmailPathWithQuery(
          `/gmail/v1/users/me/${resource}s/${encodeURIComponent(id)}`,
          {
            fields,
            format,
          }
        )
      )
    ),
    `--${boundary}--`,
    "",
  ].join("\r\n");

  await gmailBackgroundQuotaMeter()?.reserve(
    ids.length *
      gmailRequestQuotaUnits(
        new URL(
          `https://gmail.googleapis.com/gmail/v1/users/me/${resource}s/placeholder?format=${format}`
        ),
        "GET"
      ),
    "work"
  );

  const response = await fetch("https://gmail.googleapis.com/batch/gmail/v1", {
    body,
    cache: "no-store",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": `multipart/mixed; boundary=${boundary}`,
    },
    method: "POST",
    signal,
  });

  if (!response.ok) {
    throw await createGoogleApiError(response);
  }

  const text = await response.text();
  const parts = parseBatchResponseParts(response, text);

  if (parts.length !== ids.length) {
    throw new Error(
      `Gmail batch response size did not match the requested ${resource} count.`
    );
  }

  const partsById = new Map(
    parts.map((part, index) => [part.contentId ?? `${resource}-${index}`, part])
  );
  const results: (T | null)[] = [];
  const retryIndexes: number[] = [];
  let retryAfterMs = 0;
  for (const [index] of ids.entries()) {
    const part = partsById.get(`${resource}-${index}`);
    if (!part) {
      throw new Error(`Gmail batch response omitted a requested ${resource}.`);
    }
    if (part.status === 404) {
      results.push(null);
      continue;
    }

    if (part.status < 200 || part.status >= 300) {
      const error = await createGoogleApiError(
        new Response(part.body, {
          headers: part.headers,
          status: part.status,
        })
      );
      const providerRetryAfterMs = part.headers.has("retry-after")
        ? error.retryAfterMs
        : undefined;
      if (
        (part.status === 429 || part.status === 503) &&
        retry === "inline" &&
        (providerRetryAfterMs ?? 0) <= GMAIL_METADATA_MAX_INLINE_DELAY_MS &&
        !isAborted(signal)
      ) {
        retryIndexes.push(index);
        retryAfterMs = Math.max(retryAfterMs, providerRetryAfterMs ?? 0);
        results.push(null);
        continue;
      }
      throw error;
    }

    const parsed = parseBatchJsonBody(part.body);
    results.push(schema.parse(parsed));
  }
  if (retryIndexes.length > 0) {
    await sleep(
      Math.max(GMAIL_METADATA_MAX_INLINE_DELAY_MS, retryAfterMs) +
        Math.floor(Math.random() * 100),
      signal
    );
    const retried = await getGmailMetadataBatch(
      resource,
      schema,
      fields,
      accessToken,
      retryIndexes.map((index) => ids[index]),
      signal,
      format,
      "defer"
    );
    for (const [retryIndex, resultIndex] of retryIndexes.entries()) {
      results[resultIndex] = retried[retryIndex] ?? null;
    }
  }
  return results;
};

export const watchGmailMailbox = async (
  accessToken: string,
  topicName: string,
  signal?: AbortSignal
): Promise<GmailWatch> => {
  const response = await requestGmail(
    accessToken,
    "/gmail/v1/users/me/watch",
    gmailWatchSchema,
    {
      body: { topicName },
      method: "POST",
      signal,
    }
  );

  return {
    expiration: new Date(Number(response.expiration)),
    historyId: response.historyId,
  };
};

const getGmailMessagesMetadata = async (
  accessToken: string,
  messageIds: readonly string[],
  signal?: AbortSignal
) => {
  const messages: (GmailMessage | null)[] = [];
  for (const batchMessageIds of chunkArray(
    messageIds,
    GMAIL_BATCH_MESSAGE_CHUNK_SIZE
  )) {
    messages.push(
      ...(await getGmailMetadataBatch(
        "message",
        gmailMessageSchema,
        GMAIL_MESSAGE_METADATA_FIELDS,
        accessToken,
        batchMessageIds,
        signal
      ))
    );
  }
  return messages;
};

export const getGmailMessageThreadAssociations = async (
  accessToken: string,
  messageIds: readonly string[],
  signal?: AbortSignal
) => {
  const messages = await getGmailMessagesMetadata(
    accessToken,
    messageIds,
    signal
  );
  return messages.flatMap((message) =>
    message === null
      ? []
      : [
          {
            id: message.id,
            ...(message.labelIds === undefined
              ? {}
              : { labelIds: message.labelIds }),
            ...(message.historyId === undefined
              ? {}
              : { historyId: message.historyId }),
            threadId: message.threadId,
          },
        ]
  );
};

export const getGmailConversationMessageAssociations = async (
  accessToken: string,
  threadIds: readonly string[],
  signal?: AbortSignal
) => {
  const messages: Pick<GmailMessage, "id" | "threadId" | "labelIds">[] = [];
  for (const ids of chunkArray(threadIds, GMAIL_BATCH_MESSAGE_CHUNK_SIZE)) {
    const threads = await getGmailMetadataBatch(
      "thread",
      gmailThreadSchema,
      "id,messages(id,threadId,labelIds)",
      accessToken,
      ids,
      signal,
      "minimal"
    );
    for (const thread of threads) {
      messages.push(...(thread?.messages ?? []));
    }
  }
  return messages;
};

export const getGmailPlacementMessages = async (
  accessToken: string,
  threadIds: readonly string[],
  signal: AbortSignal
) =>
  await getGmailMetadataBatch(
    "thread",
    gmailThreadSchema,
    "id,messages(id,threadId,labelIds,internalDate)",
    accessToken,
    threadIds,
    signal,
    "metadata",
    "defer"
  );

export const getGmailThreadMessageCount = async (
  accessToken: string,
  threadId: string,
  signal?: AbortSignal
): Promise<number> => {
  const thread = await requestGmail(
    accessToken,
    `/gmail/v1/users/me/threads/${encodeURIComponent(threadId)}`,
    gmailThreadSchema,
    {
      query: {
        fields: "id,messages(id,threadId)",
        format: "metadata",
      },
      signal,
    }
  );
  return thread.messages?.length ?? 0;
};

const getGmailThreadsListMetadata = async (
  accessToken: string,
  threadIds: readonly string[],
  signal?: AbortSignal
) => {
  const uniqueThreadIds = [...new Set(threadIds)];
  const threads: GmailThreadChangeFacts["threads"] = [];
  for (const batchThreadIds of chunkArray(
    uniqueThreadIds,
    GMAIL_BATCH_MESSAGE_CHUNK_SIZE
  )) {
    threads.push(
      ...(await getGmailMetadataBatch(
        "thread",
        gmailThreadListMetadataSchema,
        GMAIL_THREAD_LIST_METADATA_FIELDS,
        accessToken,
        batchThreadIds,
        signal
      ))
    );
  }
  return threads;
};

export const listGmailMailboxRowIds = async (
  accessToken: string,
  options: {
    mailbox: Exclude<MailboxCategory, "important" | "later">;
    maxResults: number;
    pageToken?: string;
    signal?: AbortSignal;
  }
) => {
  if (options.mailbox === "drafts") {
    const list = await listDrafts(accessToken, options);
    return {
      ids: list.drafts.flatMap((draft) =>
        draft.message?.id && draft.message.threadId ? [draft.id] : []
      ),
      nextPageToken: list.nextPageToken,
    };
  }

  if (options.mailbox !== "done") {
    const page = await listMessages(accessToken, {
      ...options,
      query: options.mailbox === "spam" ? "-in:drafts -in:trash" : "-in:drafts",
    });
    return {
      ids: [...new Set(page.messages.map((message) => message.threadId))],
      nextPageToken: page.nextPageToken,
    };
  }

  // Done excludes any thread that still has an Inbox message.
  const list = await listThreads(accessToken, options);
  const ids: string[] = [];
  for (const batch of chunkArray(
    list.threads.map((thread) => thread.id),
    GMAIL_BATCH_MESSAGE_CHUNK_SIZE
  )) {
    const threads = await getGmailMetadataBatch(
      "thread",
      gmailThreadLabelsSchema,
      "id,messages(labelIds)",
      accessToken,
      batch,
      options.signal,
      "minimal"
    );
    for (const thread of threads) {
      if (
        thread &&
        getThreadMailboxMessages({
          mailbox: "done",
          messages: thread.messages ?? [],
        }).length > 0
      ) {
        ids.push(thread.id);
      }
    }
  }
  return { ids, nextPageToken: list.nextPageToken };
};

const getThreadListSummaries = async (
  accessToken: string,
  threadIds: readonly string[],
  options?: { includeDrafts?: boolean },
  signal?: AbortSignal
) => {
  const summariesByThreadId = new Map<string, ThreadListSummary>();
  const threads = await getGmailThreadsListMetadata(
    accessToken,
    threadIds,
    signal
  );

  for (const thread of threads) {
    if (!thread) {
      continue;
    }

    const threadMessages = thread.messages ?? [];
    const messages = (thread.messages ?? []).filter(
      (message) =>
        options?.includeDrafts === true || !hasDraftLabel(message.labelIds)
    );
    const attachments = messages.flatMap((message) =>
      extractMessageAttachments(message.payload)
    );
    summariesByThreadId.set(thread.id, {
      attachmentCount: attachments.length,
      attachmentNames: attachments.map((attachment) => attachment.fileName),
      inboxIncomingMessageIds: threadMessages
        .filter(isIncomingInboxMessage)
        .map((message) => message.id),
      labelIds: [
        ...new Set(
          threadMessages.flatMap(
            (message) => normalizeLabelIds(message.labelIds) ?? []
          )
        ),
      ],
      latestMessageId: getLatestConversationMessageId(threadMessages),
      messageCount: messages.length,
    });
  }

  return summariesByThreadId;
};

const buildMailboxThreadRows = async (
  accessToken: string,
  threads: Awaited<ReturnType<typeof getGmailThreadsListMetadata>>,
  options?: {
    correspondentEmail?: string;
    draftIds?: ReadonlyMap<string, string>;
    excludeProtected?: boolean;
    includeThreadFiles?: boolean;
    mailbox?: MailboxCategory;
    preferredAnchorIds?: ReadonlyMap<string, string>;
    matchingMessageIds?: ReadonlySet<string>;
    signal?: AbortSignal;
  }
): Promise<MessageListItem[]> => {
  const {
    correspondentEmail,
    draftIds,
    excludeProtected,
    mailbox,
    matchingMessageIds,
    preferredAnchorIds,
    signal,
  } = options ?? {};
  let remainingFiles = FILE_METADATA_PAGE_LIMIT;
  const rows = threads.flatMap((thread) => {
    if (!thread) {
      return [];
    }
    const threadMessages = thread.messages ?? [];
    const messages = threadMessages.filter(
      (message) => !hasDraftLabel(message.labelIds)
    );
    const matchingMessages = getThreadMailboxMessages({ mailbox, messages });
    const preferredAnchorId = preferredAnchorIds?.get(thread.id);
    let anchor: GmailMessage | undefined;
    let preferredAnchor: GmailMessage | undefined;
    for (const message of matchingMessages) {
      if (
        (matchingMessageIds !== undefined &&
          !matchingMessageIds.has(message.id)) ||
        (excludeProtected === true &&
          message.labelIds?.some(
            (label) =>
              ["SPAM", "TRASH"].includes(label) ||
              (label === "DRAFT" && draftIds?.has(message.id) !== true)
          ) === true) ||
        (correspondentEmail !== undefined &&
          !matchesHistoryCorrespondent(
            {
              bcc: getHeader(message, "Bcc"),
              cc: getHeader(message, "Cc"),
              from: getHeader(message, "From"),
              labelIds: message.labelIds,
              to: getHeader(message, "To"),
            },
            correspondentEmail
          ))
      ) {
        continue;
      }
      if (preferredAnchorId !== undefined && message.id === preferredAnchorId) {
        preferredAnchor = message;
      }
      if (
        anchor === undefined ||
        Number(message.internalDate ?? 0) > Number(anchor.internalDate ?? 0)
      ) {
        anchor = message;
      }
    }
    anchor =
      preferredAnchor ??
      anchor ??
      threadMessages.findLast((message) => draftIds?.has(message.id) === true);
    if (anchor === undefined) {
      return [];
    }
    const folder = getMailConversationFolder(anchor);
    const summaryMessages =
      draftIds?.has(anchor.id) === true ? threadMessages : messages;
    let threadFiles: MessageListItem["threadFiles"] =
      options?.includeThreadFiles === true ? [] : undefined;
    const attachments = summaryMessages.flatMap((message) => {
      if (!threadFiles || getMailConversationFolder(message) !== "active") {
        return extractMessageAttachments(message.payload);
      }
      // Only a full conversation has HTML to distinguish referenced inline
      // parts from named downloads with a Content-ID. Omit incomplete lists.
      let needsBody = false;
      const files = extractMessageAttachments(
        message.payload,
        undefined,
        () => {
          needsBody = true;
        }
      );
      if (needsBody || threadFiles.length + files.length > remainingFiles) {
        threadFiles = undefined;
        return files;
      }
      for (const file of files) {
        threadFiles.push({
          ...file,
          from: getHeader(message, "From"),
          messageId: message.id,
          timestamp: getMessageSortTimestamp({
            date: getHeader(message, "Date"),
            internalDate: message.internalDate,
          }),
        });
      }
      return files;
    });
    remainingFiles -= threadFiles?.length ?? 0;
    return [
      {
        anchor,
        summary: {
          attachmentCount: attachments.length,
          attachmentNames: attachments.map((attachment) => attachment.fileName),
          inboxIncomingMessageIds: messages
            .filter(isIncomingInboxMessage)
            .map((message) => message.id),
          labelIds: [
            ...new Set(
              threadMessages.flatMap(
                (message) => normalizeLabelIds(message.labelIds) ?? []
              )
            ),
          ],
          latestMessageId: getLatestConversationMessageId(messages),
          messageCount: summaryMessages.length,
        },
        threadFiles,
        threadHasIncoming: messages.some(isIncomingConversationMessage),
        threadUnreadMessageIds: messages
          .filter(
            (message) =>
              getMailConversationFolder(message) === folder &&
              hasUnreadLabel(message.labelIds)
          )
          .map(({ id }) => id),
      },
    ];
  });
  const projected = await Promise.all(
    rows.map(
      async ({
        anchor,
        summary,
        threadFiles,
        threadHasIncoming,
        threadUnreadMessageIds,
      }) => {
        const draftId = draftIds?.get(anchor.id);
        let message = anchor;
        if (draftId !== undefined) {
          const draft = await getDraft(accessToken, draftId, signal).catch(
            (error: unknown) => {
              if (!isErrorWithStatus(error) || error.status !== 404) {
                throw error;
              }
              return null;
            }
          );
          if (draft?.message?.id !== anchor.id) {
            return null;
          }
          ({ message } = draft);
        }
        return {
          ...(await toMessageListItem(
            accessToken,
            message,
            { includeBody: draftId !== undefined, threadSummary: summary },
            signal
          )),
          draftId,
          ...(threadFiles && { threadFiles }),
          threadHasIncoming,
          threadUnreadMessageIds,
        };
      }
    )
  );
  return projected.filter((item) => item !== null);
};

export const getGmailThreadListRows = async (
  accessToken: string,
  threadIds: readonly string[],
  options?: {
    preferredAnchorIds?: ReadonlyMap<string, string>;
    signal?: AbortSignal;
  }
): Promise<MessageListItem[]> => {
  const threads = await getGmailThreadsListMetadata(
    accessToken,
    threadIds,
    options?.signal
  );
  return await buildMailboxThreadRows(accessToken, threads, {
    preferredAnchorIds: options?.preferredAnchorIds,
    signal: options?.signal,
  });
};

export const getGmailConversationListRows = async (
  accessToken: string,
  threadIds: readonly string[],
  signal?: AbortSignal
): Promise<ListMessagesPageResult> => {
  const threads = await getGmailThreadsListMetadata(
    accessToken,
    threadIds,
    signal
  );
  const messages = await buildMailboxThreadRows(accessToken, threads, {
    mailbox: "later",
    signal,
  });
  let historyId = threads.find((thread) =>
    isNonEmptyString(thread?.historyId)
  )?.historyId;
  if (historyId === undefined) {
    const profile = await getGmailProfile(accessToken, signal);
    ({ historyId } = profile);
  }
  return { historyId, messages };
};

export const listMessagesWithDetails = async (
  accessToken: string,
  options?: {
    correspondentEmail?: string;
    excludeProtected?: boolean;
    includeThreadFiles?: boolean;
    includeDrafts?: boolean;
    pageToken?: string;
    maxResults?: number;
    mailbox?: MailboxCategory;
    query?: string;
    signal?: AbortSignal;
  }
): Promise<ListMessagesPageResult> => {
  const correspondentEmail = options?.correspondentEmail?.trim().toLowerCase();
  const quotedCorrespondentEmail =
    correspondentEmail === undefined
      ? undefined
      : JSON.stringify(correspondentEmail);
  const translatedQuery = translateGmailSearchQuery(options?.query);
  const searchQuery =
    options?.includeDrafts === true
      ? getListMessagesQuery(undefined, translatedQuery, true)
      : translatedQuery;
  const query =
    options?.excludeProtected === true || correspondentEmail !== undefined
      ? [
          searchQuery?.trim() ? `(${searchQuery.trim()})` : undefined,
          quotedCorrespondentEmail === undefined
            ? undefined
            : `{from:${quotedCorrespondentEmail} to:${quotedCorrespondentEmail} cc:${quotedCorrespondentEmail} bcc:${quotedCorrespondentEmail}}`,
          ...(options?.excludeProtected === true
            ? [
                "-in:spam",
                "-in:trash",
                ...(options.includeDrafts === true ? [] : ["-in:drafts"]),
              ]
            : []),
        ]
          .filter((term) => term !== undefined)
          .join(" ")
      : searchQuery;
  let pageToken = options?.pageToken;
  let pagesScanned = 0;
  while (true) {
    options?.signal?.throwIfAborted();
    const matching =
      options?.includeDrafts === true || options?.query?.trim()
        ? await listMessages(accessToken, { ...options, pageToken, query })
        : null;
    const threadList =
      matching === null
        ? await listThreads(accessToken, { ...options, pageToken, query })
        : null;
    const list = matching ?? threadList;
    const threads = await getGmailThreadsListMetadata(
      accessToken,
      matching === null
        ? (threadList?.threads.map((thread) => thread.id) ?? [])
        : [...new Set(matching.messages.map((message) => message.threadId))],
      options?.signal
    );
    const matchingMessageIds =
      matching === null
        ? undefined
        : new Set(matching.messages.map((message) => message.id));
    const draftIds = new Map<string, string>();
    if (options?.includeDrafts === true) {
      const pendingDraftMessageIds = new Set(
        threads.flatMap((thread) =>
          (thread?.messages ?? [])
            .filter(
              (message) =>
                hasDraftLabel(message.labelIds) &&
                matchingMessageIds?.has(message.id) === true
            )
            .map((message) => message.id)
        )
      );
      let nextDraftPageToken: string | undefined;
      while (pendingDraftMessageIds.size > 0) {
        const draftPage = await listDrafts(accessToken, {
          maxResults: 500,
          pageToken: nextDraftPageToken,
          query: getListMessagesQuery(undefined, query),
          signal: options.signal,
        });
        for (const draft of draftPage.drafts) {
          const messageId = draft.message?.id;
          if (
            messageId !== undefined &&
            pendingDraftMessageIds.delete(messageId)
          ) {
            draftIds.set(messageId, draft.id);
          }
        }
        nextDraftPageToken = draftPage.nextPageToken;
        if (nextDraftPageToken === undefined) {
          break;
        }
      }
    }
    const messages = await buildMailboxThreadRows(accessToken, threads, {
      ...options,
      correspondentEmail,
      draftIds,
      matchingMessageIds,
    });
    pagesScanned += 1;
    if (
      options?.mailbox === "done" &&
      messages.length === 0 &&
      list?.nextPageToken !== undefined &&
      pagesScanned < 5
    ) {
      pageToken = list?.nextPageToken;
      continue;
    }
    let historyId = threads.find((thread) =>
      isNonEmptyString(thread?.historyId)
    )?.historyId;
    if (historyId === undefined) {
      const profile = await getGmailProfile(accessToken, options?.signal);
      ({ historyId } = profile);
    }
    return {
      historyId,
      messages,
      nextPageToken: list?.nextPageToken,
      resultSizeEstimate:
        matching === null ? list?.resultSizeEstimate : undefined,
    };
  }
};

/** Live, compact mailbox search for agent tools. Skips thread summaries and avatar lookups. */
export const listMessagesForAgent = async (
  accessToken: string,
  options?: {
    pageToken?: string;
    maxResults?: number;
    mailbox?: MailboxCategory;
    query?: string;
    signal?: AbortSignal;
  }
): Promise<ListMessagesPageResult> => {
  const list = await listMessages(accessToken, options);
  const details = await getGmailMessagesMetadata(
    accessToken,
    list.messages.map((message) => message.id),
    options?.signal
  );
  const threadMailbox = options?.mailbox;
  const scopedThreads =
    threadMailbox === "done" || threadMailbox === "later"
      ? await getGmailThreadsListMetadata(
          accessToken,
          list.messages.map((message) => message.threadId),
          options?.signal
        )
      : null;
  const scopedMessageIds = scopedThreads
    ? new Set(
        scopedThreads.flatMap((thread) =>
          thread
            ? getThreadMailboxMessages({
                mailbox: threadMailbox,
                messages: thread.messages ?? [],
              }).map((message) => message.id)
            : []
        )
      )
    : null;
  const threadStates = new Map<
    string,
    { inboxIncomingMessageIds: string[]; labelIds: string[] }
  >();
  for (const thread of scopedThreads ?? []) {
    if (thread) {
      threadStates.set(thread.id, {
        inboxIncomingMessageIds: (thread.messages ?? [])
          .filter(isIncomingInboxMessage)
          .map((message) => message.id),
        labelIds: [
          ...new Set(
            (thread.messages ?? []).flatMap((message) => message.labelIds ?? [])
          ),
        ],
      });
    }
  }
  const messages = details.flatMap((message) => {
    if (!message || (scopedMessageIds && !scopedMessageIds.has(message.id))) {
      return [];
    }

    const labelIds = normalizeLabelIds(message.labelIds) ?? [];
    if (options?.mailbox && !isMessageInMailbox(options.mailbox, labelIds)) {
      return [];
    }
    const snippet = decodeMimeHeaderValue(message.snippet);

    return [
      {
        date: getHeader(message, "Date"),
        from: getHeader(message, "From"),
        id: message.id,
        internalDate: message.internalDate,
        isUnread: hasUnreadLabel(labelIds),
        labelIds,
        snippet: snippet === undefined ? undefined : decodeHTML(snippet),
        subject: getHeader(message, "Subject"),
        threadId: message.threadId,
        threadInboxIncomingMessageIds: threadStates.get(message.threadId)
          ?.inboxIncomingMessageIds,
        threadLabelIds: threadStates.get(message.threadId)?.labelIds,
        to: getHeader(message, "To"),
      },
    ];
  });

  if (
    options?.mailbox === "done" &&
    messages.length === 0 &&
    list.nextPageToken
  ) {
    return await listMessagesForAgent(accessToken, {
      ...options,
      pageToken: list.nextPageToken,
    });
  }

  return {
    messages,
    nextPageToken: list.nextPageToken,
    resultSizeEstimate: list.resultSizeEstimate,
  };
};

export const getDraftWithContent = async (
  accessToken: string,
  draftId: string,
  signal?: AbortSignal
): Promise<{ draft: GmailDraft; bodyHtml?: string; bodyText?: string }> => {
  const draft = await getDraft(accessToken, draftId, signal);
  const content = draft.message
    ? await resolveMessageContent(accessToken, draft.message, signal)
    : undefined;
  return { bodyHtml: content?.html, bodyText: content?.text, draft };
};

export const listDraftsWithDetails = async (
  accessToken: string,
  options?: {
    pageToken?: string;
    maxResults?: number;
    query?: string;
    signal?: AbortSignal;
  }
): Promise<ListMessagesPageResult> => {
  const list = await listDrafts(accessToken, {
    ...options,
    query: getListMessagesQuery(
      undefined,
      translateGmailSearchQuery(options?.query),
      true
    ),
  });
  const draftRefs = list.drafts.flatMap((draft) => {
    const messageId = draft.message?.id;
    const threadId = draft.message?.threadId;
    if (
      messageId === undefined ||
      messageId === "" ||
      threadId === undefined ||
      threadId === ""
    ) {
      return [];
    }

    return [
      {
        draftId: draft.id,
        messageId,
        threadId,
      },
    ];
  });
  const [draftDetails, threadSummariesById] = await Promise.all([
    Promise.all(
      draftRefs.map(async (draft) => {
        try {
          return {
            draft: await getDraft(accessToken, draft.draftId, options?.signal),
            draftId: draft.draftId,
          };
        } catch (error) {
          if (isErrorWithStatus(error) && error.status === 404) {
            return null;
          }

          throw error;
        }
      })
    ),
    getThreadListSummaries(
      accessToken,
      draftRefs.map((draft) => draft.threadId),
      { includeDrafts: true },
      options?.signal
    ),
  ]);
  const orderedDrafts = draftDetails.flatMap((draft) => {
    const message = draft?.draft.message;
    return message ? [{ draftId: draft.draftId, message }] : [];
  });

  return {
    messages: await Promise.all(
      orderedDrafts.map(async (draft) => ({
        ...(await toMessageListItem(
          accessToken,
          draft.message,
          {
            includeBody: true,
            threadSummary: threadSummariesById.get(draft.message.threadId),
          },
          options?.signal
        )),
        draftId: draft.draftId,
      }))
    ),
    nextPageToken: list.nextPageToken,
    resultSizeEstimate: list.resultSizeEstimate,
  };
};

const toGmailCapturedSnapshot = (
  message: GmailMessage,
  content: { html?: string; text?: string }
): CapturedMailSnapshot => {
  if (!message.historyId || !/^\d+$/u.test(message.historyId)) {
    throw new Error("Message has no reliable revision.");
  }
  const bounded = boundMailCaptureContent({
    bodyHtml: content.html,
    bodyText: content.text,
    headers: message.payload?.headers ?? [],
  });
  const attachments = extractMessageAttachments(
    message.payload,
    bounded.bodyHtml ?? undefined
  );
  return {
    ...bounded,
    attachments: attachments.slice(0, 128).map((attachment) => ({
      ...attachment,
      fileName: truncateMailCaptureText(attachment.fileName, 512),
      mimeType: truncateMailCaptureText(attachment.mimeType, 256),
    })),
    id: message.id,
    internalDate: message.internalDate ?? null,
    labelIds: message.labelIds ?? [],
    providerRevision: message.historyId,
    threadId: message.threadId,
    truncation: {
      ...bounded.truncation,
      attachments: attachments.length > 128,
    },
  };
};

export const getThreadWithDetails = async (
  accessToken: string,
  threadId: string,
  signal?: AbortSignal,
  onSnapshot?: (snapshot: CapturedMailSnapshot) => void | Promise<void>,
  maxMessages?: number
): Promise<ThreadMessagesResult> => {
  const thread = await requestGmail(
    accessToken,
    `/gmail/v1/users/me/threads/${encodeURIComponent(threadId)}`,
    gmailThreadSchema,
    {
      query: {
        fields: onSnapshot ? undefined : GMAIL_THREAD_DETAIL_FIELDS,
        format: "full",
      },
      signal,
    }
  );

  if (
    maxMessages !== undefined &&
    (thread.messages?.length ?? 0) > maxMessages
  ) {
    throw createServiceError(
      "This action includes too much conversation history. Choose fewer conversations and try again.",
      413
    );
  }

  const [messageItems, draftIdEntries] = await Promise.all([
    Promise.all(
      (thread.messages ?? []).map(async (message) => {
        const item = await toMessageListItem(
          accessToken,
          message,
          { includeBody: true },
          signal
        );
        if (
          onSnapshot &&
          message.labelIds?.includes(MAILBOX_LABELS.drafts) !== true
        ) {
          await onSnapshot(
            toGmailCapturedSnapshot(message, {
              html: item.bodyHtml,
              text: item.bodyText,
            })
          );
        }
        return item;
      })
    ),
    Promise.all(
      (thread.messages ?? [])
        .filter((message) => {
          const headerId = getHeader(message, "Message-ID")?.trim() ?? "";
          return (
            message.labelIds !== undefined &&
            message.labelIds.includes(MAILBOX_LABELS.drafts) &&
            headerId !== ""
          );
        })
        .map(async (message) => {
          const headerId = getHeader(message, "Message-ID")?.trim() ?? "";
          return [
            message.id,
            await getDraftIdForMessageHeaderId(
              accessToken,
              headerId,
              message.threadId,
              signal
            ),
          ] as const;
        })
    ),
  ]);
  const messages = messageItems.toSorted(
    (left, right) => getMessageTimestamp(left) - getMessageTimestamp(right)
  );
  const draftIdsByMessageId = new Map(
    draftIdEntries.filter(
      (entry): entry is [string, string] => (entry[1] ?? "") !== ""
    )
  );

  let subject: string | undefined;
  for (const message of messages) {
    const trimmedSubject = message.subject?.trim() ?? "";
    if (trimmedSubject !== "") {
      ({ subject } = message);
      break;
    }
  }

  const resolvedMessages = messages.map((message) =>
    draftIdsByMessageId.has(message.id)
      ? {
          ...message,
          draftId: draftIdsByMessageId.get(message.id),
        }
      : message
  );
  const threadLabelIds = [
    ...new Set(resolvedMessages.flatMap((message) => message.labelIds ?? [])),
  ];
  const threadInboxIncomingMessageIds = resolvedMessages
    .filter(isIncomingInboxMessage)
    .map((message) => message.id);
  const snippet = decodeMimeHeaderValue(thread.snippet);

  return {
    messages: resolvedMessages.map((message) => ({
      ...message,
      threadInboxIncomingMessageIds,
      threadLabelIds,
    })),
    snippet: snippet === undefined ? undefined : decodeHTML(snippet),
    subject,
    threadId: thread.id,
  };
};

export const getMessageWithDetails = async (
  accessToken: string,
  messageId: string,
  signal?: AbortSignal,
  onSnapshot?: (snapshot: CapturedMailSnapshot) => void | Promise<void>
): Promise<MessageListItem> => {
  const message = await requestGmail(
    accessToken,
    `/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}`,
    gmailMessageSchema,
    { query: { format: "full" }, signal }
  );

  const item = await toMessageListItem(
    accessToken,
    message,
    { includeAttachmentMetadata: true, includeBody: true },
    signal
  );
  if (
    onSnapshot &&
    message.labelIds?.includes(MAILBOX_LABELS.drafts) !== true
  ) {
    await onSnapshot(
      toGmailCapturedSnapshot(message, {
        html: item.bodyHtml,
        text: item.bodyText,
      })
    );
  }
  return item;
};

export const getMessageInspector = async (
  accessToken: string,
  messageId: string,
  signal?: AbortSignal
): Promise<MessageInspectorResult> => {
  const path = `/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}`;
  const [fullMessage, rawMessage] = await Promise.all([
    requestGmail(accessToken, path, gmailMessageSchema, {
      query: { format: "full" },
      signal,
    }),
    requestGmail(accessToken, path, gmailMessageSchema, {
      query: { format: "raw" },
      signal,
    }),
  ]);

  const headers = (fullMessage.payload?.headers ?? []).map((header) => ({
    name: header.name,
    value: decodeMimeHeaderValue(header.value) ?? header.value,
  }));
  const snippet = decodeMimeHeaderValue(fullMessage.snippet);

  return {
    bcc: getHeader(fullMessage, "Bcc"),
    cc: getHeader(fullMessage, "Cc"),
    date: getHeader(fullMessage, "Date"),
    from: getHeader(fullMessage, "From"),
    headers,
    id: fullMessage.id,
    internalDate: fullMessage.internalDate,
    messageHeaderId: getHeader(fullMessage, "Message-ID"),
    payload: fullMessage.payload,
    raw: rawMessage.raw,
    rawText: decodeRawMessageText(rawMessage.raw),
    references: getHeader(fullMessage, "References"),
    replyTo: getHeader(fullMessage, "Reply-To"),
    snippet: snippet === undefined ? undefined : decodeHTML(snippet),
    subject: getHeader(fullMessage, "Subject"),
    to: getHeader(fullMessage, "To"),
  };
};

export const listLabels = async (
  accessToken: string,
  signal?: AbortSignal
): Promise<MailLabelListItem[]> => {
  const response = await requestGmail(
    accessToken,
    "/gmail/v1/users/me/labels",
    listLabelsSchema,
    {
      query: {
        fields: GMAIL_LABEL_LIST_FIELDS,
      },
      signal,
    }
  );

  return [...(response.labels ?? [])].toSorted((left, right) => {
    if (left.type !== right.type) {
      if (left.type === "user") {
        return -1;
      }
      if (right.type === "user") {
        return 1;
      }
    }

    return left.name.localeCompare(right.name);
  });
};

export const createLabel = async (
  accessToken: string,
  name: string,
  signal?: AbortSignal
): Promise<MailLabelListItem> =>
  await requestGmail(
    accessToken,
    "/gmail/v1/users/me/labels",
    labelMutationSchema,
    {
      body: {
        labelListVisibility: "labelShow",
        messageListVisibility: "show",
        name,
      },
      method: "POST",
      signal,
    }
  );

export const updateLabel = async (
  accessToken: string,
  labelId: string,
  name: string,
  signal?: AbortSignal
): Promise<MailLabelListItem> =>
  await requestGmail(
    accessToken,
    `/gmail/v1/users/me/labels/${encodeURIComponent(labelId)}`,
    labelMutationSchema,
    {
      body: {
        labelListVisibility: "labelShow",
        messageListVisibility: "show",
        name,
      },
      method: "PUT",
      signal,
    }
  );

export const deleteLabel = async (
  accessToken: string,
  labelId: string,
  signal?: AbortSignal
): Promise<{ id: string }> => {
  await requestGmail(
    accessToken,
    `/gmail/v1/users/me/labels/${encodeURIComponent(labelId)}`,
    emptyGmailResponseSchema,
    {
      method: "DELETE",
      signal,
    }
  );

  return { id: labelId };
};

type MailboxSyncDeltaState = {
  changedMessageIds: Set<string>;
  mailboxAdditionCandidateIds: Set<string>;
  removedMessageIds: Set<string>;
  refreshFirstPage: boolean;
  refreshThreadIds: Set<string>;
};

const applyHistoryRecordToMailboxSyncDelta = (
  historyRecord: z.infer<typeof gmailHistoryRecordSchema>,
  mailboxLabel: string | undefined,
  state: MailboxSyncDeltaState
) => {
  for (const deleted of historyRecord.messagesDeleted ?? []) {
    if (deleted.message.threadId) {
      state.refreshThreadIds.add(deleted.message.threadId);
    }
    state.removedMessageIds.add(deleted.message.id);
    state.changedMessageIds.delete(deleted.message.id);
    state.mailboxAdditionCandidateIds.delete(deleted.message.id);
    state.refreshFirstPage = true;
  }

  for (const labelsAdded of historyRecord.labelsAdded ?? []) {
    const labelIds = normalizeLabelIds(labelsAdded.labelIds);
    state.changedMessageIds.add(labelsAdded.message.id);

    if (
      mailboxLabel !== undefined &&
      labelIds !== undefined &&
      labelIds.includes(mailboxLabel)
    ) {
      state.removedMessageIds.delete(labelsAdded.message.id);
      state.mailboxAdditionCandidateIds.add(labelsAdded.message.id);
      state.refreshFirstPage = true;
    }
  }

  for (const labelsRemoved of historyRecord.labelsRemoved ?? []) {
    const labelIds = normalizeLabelIds(labelsRemoved.labelIds);
    if (
      mailboxLabel !== undefined &&
      labelIds?.includes(mailboxLabel) === true
    ) {
      state.removedMessageIds.add(labelsRemoved.message.id);
      if (labelsRemoved.message.threadId) {
        state.refreshThreadIds.add(labelsRemoved.message.threadId);
      }
      state.changedMessageIds.delete(labelsRemoved.message.id);
      state.mailboxAdditionCandidateIds.delete(labelsRemoved.message.id);
      state.refreshFirstPage = true;
      continue;
    }

    state.changedMessageIds.add(labelsRemoved.message.id);
  }

  for (const added of historyRecord.messagesAdded ?? []) {
    if (state.removedMessageIds.has(added.message.id)) {
      state.removedMessageIds.delete(added.message.id);
    }

    state.changedMessageIds.add(added.message.id);
    state.mailboxAdditionCandidateIds.add(added.message.id);
  }
};

const fetchMailboxHistoryPages = async (
  accessToken: string,
  options: {
    startHistoryId: string;
    signal?: AbortSignal;
  },
  mailboxLabel: string | undefined,
  state: MailboxSyncDeltaState
): Promise<string> => {
  const fetchPage = async (
    pageToken: string | undefined,
    nextHistoryId: string
  ): Promise<string> => {
    const response = await requestGmail(
      accessToken,
      "/gmail/v1/users/me/history",
      listHistorySchema,
      {
        query: {
          fields: GMAIL_HISTORY_FIELDS,
          historyTypes: [
            "messageAdded",
            "messageDeleted",
            "labelAdded",
            "labelRemoved",
          ],
          maxResults: 100,
          pageToken,
          startHistoryId: options.startHistoryId,
        },
        signal: options.signal,
      }
    );

    const historyId = response.historyId ?? nextHistoryId;

    for (const historyRecord of response.history ?? []) {
      applyHistoryRecordToMailboxSyncDelta(historyRecord, mailboxLabel, state);
    }

    const { nextPageToken } = response;
    if ((nextPageToken ?? "") === "") {
      return historyId;
    }

    return await fetchPage(nextPageToken, historyId);
  };

  return await fetchPage(undefined, options.startHistoryId);
};

const buildMailboxSyncUpdatedMessages = async (
  accessToken: string,
  mailbox: MailboxCategory,
  changedMessages: (GmailMessage | null)[],
  mailboxAdditionCandidateIds: Set<string>,
  removedMessageIds: Set<string>,
  signal?: AbortSignal
): Promise<{
  messages: MessageListItem[];
  refreshFirstPage: boolean;
  refreshThreadIds: string[];
}> => {
  let refreshFirstPage = false;
  const refreshThreadIds = new Set<string>();
  const inMailboxMessages: GmailMessage[] = [];

  for (const changedMessage of changedMessages) {
    if (changedMessage === null) {
      continue;
    }

    if (
      !isMessageInMailbox(mailbox, normalizeLabelIds(changedMessage.labelIds))
    ) {
      removedMessageIds.add(changedMessage.id);
      refreshThreadIds.add(changedMessage.threadId);
      continue;
    }

    if (mailboxAdditionCandidateIds.has(changedMessage.id)) {
      refreshFirstPage = true;
    }

    inMailboxMessages.push(changedMessage);
  }

  const updatedMessages = await Promise.all(
    inMailboxMessages.map(
      async (message) => await toMessageListItem(accessToken, message)
    )
  );

  const threadSummariesById = await getThreadListSummaries(
    accessToken,
    updatedMessages.map((message) => message.threadId),
    { includeDrafts: mailbox === "drafts" },
    signal
  );

  return {
    messages: updatedMessages.map((updatedMessage) => {
      const threadSummary = threadSummariesById.get(updatedMessage.threadId);
      if (threadSummary === undefined) {
        return updatedMessage;
      }

      return {
        ...updatedMessage,
        threadAttachmentCount: threadSummary.attachmentCount,
        threadAttachmentNames: threadSummary.attachmentNames,
        threadInboxIncomingMessageIds: threadSummary.inboxIncomingMessageIds,
        threadLabelIds: threadSummary.labelIds,
        threadLatestMessageId: threadSummary.latestMessageId,
        threadMessageCount: threadSummary.messageCount,
      };
    }),
    refreshFirstPage,
    refreshThreadIds: [...refreshThreadIds],
  };
};

export const getMailboxSyncDelta = async (
  accessToken: string,
  options: {
    mailbox: MailboxCategory;
    startHistoryId: string;
    signal?: AbortSignal;
  }
): Promise<MailboxSyncDelta> => {
  const mailboxLabel =
    options.mailbox === "important" ||
    options.mailbox === "done" ||
    options.mailbox === "later"
      ? undefined
      : MAILBOX_LABELS[options.mailbox];
  const state: MailboxSyncDeltaState = {
    changedMessageIds: new Set<string>(),
    mailboxAdditionCandidateIds: new Set<string>(),
    refreshFirstPage: false,
    refreshThreadIds: new Set<string>(),
    removedMessageIds: new Set<string>(),
  };

  let nextHistoryId = options.startHistoryId;

  try {
    nextHistoryId = await fetchMailboxHistoryPages(
      accessToken,
      {
        signal: options.signal,
        startHistoryId: options.startHistoryId,
      },
      mailboxLabel,
      state
    );
  } catch (error) {
    if (isErrorWithStatus(error) && error.status === 404) {
      return {
        hasChanges: true,
        historyId: undefined,
        refreshFirstPage: false,
        removedMessageIds: [],
        requiresFullRefresh: true,
        updatedMessages: [],
      };
    }

    throw error;
  }

  if (options.mailbox === "done" || options.mailbox === "later") {
    const hasChanges = nextHistoryId !== options.startHistoryId;
    return {
      hasChanges,
      historyId: nextHistoryId,
      refreshFirstPage: hasChanges,
      removedMessageIds: [],
      requiresFullRefresh: hasChanges,
      updatedMessages: [],
    };
  }

  let updatedMessages: MessageListItem[] = [];

  if (state.changedMessageIds.size > 0) {
    const changedMessages = await getGmailMessagesMetadata(
      accessToken,
      [...state.changedMessageIds],
      options.signal
    );
    const builtMessages = await buildMailboxSyncUpdatedMessages(
      accessToken,
      options.mailbox,
      changedMessages,
      state.mailboxAdditionCandidateIds,
      state.removedMessageIds,
      options.signal
    );
    updatedMessages = builtMessages.messages;
    for (const threadId of builtMessages.refreshThreadIds) {
      state.refreshThreadIds.add(threadId);
    }
    if (builtMessages.refreshFirstPage) {
      state.refreshFirstPage = true;
    }
  }

  return {
    hasChanges: nextHistoryId !== options.startHistoryId,
    historyId: nextHistoryId,
    refreshFirstPage: state.refreshFirstPage,
    refreshThreadIds: [...state.refreshThreadIds],
    removedMessageIds: [...state.removedMessageIds],
    requiresFullRefresh: false,
    updatedMessages,
  };
};

const toMessageMetadataUpdate = (
  message: z.infer<typeof gmailMessageMutationSchema>
) => {
  const labelIds = normalizeLabelIds(message.labelIds) ?? [];

  return {
    id: message.id,
    isUnread: hasUnreadLabel(labelIds),
    labelIds,
  };
};

const toThreadMetadataUpdate = (
  thread: z.infer<typeof gmailThreadMutationSchema>
) => ({
  messages: (thread.messages ?? []).map((message) =>
    toMessageMetadataUpdate(message)
  ),
  threadId: thread.id,
});

export type GmailMetadataChange =
  | "trash"
  | "untrash"
  | {
      addLabelIds?: string[];
      removeLabelIds?: string[];
    };

export const mutateGmailMessage = async (
  accessToken: string,
  messageId: string,
  change: GmailMetadataChange,
  signal?: AbortSignal
) => {
  const updated = await requestGmail(
    accessToken,
    `/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}/${typeof change === "string" ? change : "modify"}`,
    gmailMessageMutationSchema,
    {
      ...(typeof change === "string" ? {} : { body: change }),
      method: "POST",
      query: { fields: "id,labelIds,historyId" },
      signal,
    }
  );
  return {
    ...toMessageMetadataUpdate(updated),
    ...(updated.historyId === undefined
      ? {}
      : { historyId: updated.historyId }),
  };
};

export const mutateGmailThread = async (
  accessToken: string,
  threadId: string,
  change: GmailMetadataChange,
  signal?: AbortSignal
) => {
  const updated = await requestGmail(
    accessToken,
    `/gmail/v1/users/me/threads/${encodeURIComponent(threadId)}/${typeof change === "string" ? change : "modify"}`,
    gmailThreadMutationSchema,
    {
      ...(typeof change === "string" ? {} : { body: change }),
      method: "POST",
      query: { fields: "id,historyId,messages(id,labelIds,historyId)" },
      signal,
    }
  );
  return toThreadMetadataUpdate(updated);
};

export const GMAIL_BATCH_MODIFY_LIMIT = 1000;

export const batchModifyMessages = async (
  accessToken: string,
  messageIds: readonly string[],
  changes: { addLabelIds?: string[]; removeLabelIds?: string[] },
  signal?: AbortSignal
) => {
  const ids = [...new Set(messageIds.map((id) => id.trim()).filter(Boolean))];
  await Promise.all(
    chunkArray(ids, GMAIL_BATCH_MODIFY_LIMIT).map(
      async (chunk) =>
        await requestGmail(
          accessToken,
          "/gmail/v1/users/me/messages/batchModify",
          emptyGmailResponseSchema,
          {
            body: { ids: chunk, ...changes },
            method: "POST",
            signal,
          }
        )
    )
  );
  return { ids };
};

export const getGmailTargetLabelState = async (
  accessToken: string,
  input: { id: string; signal?: AbortSignal; target: "message" | "thread" }
) => {
  const { id, signal, target } = input;
  const path = `/gmail/v1/users/me/${target}s/${encodeURIComponent(id)}`;
  if (target === "message") {
    const message = await requestGmail(
      accessToken,
      path,
      gmailMessageMutationSchema,
      {
        query: { fields: "id,labelIds", format: "minimal" },
        signal,
      }
    );
    return {
      id: message.id,
      messages: [{ id: message.id, labelIds: message.labelIds ?? [] }],
    };
  }
  const thread = await requestGmail(
    accessToken,
    path,
    gmailThreadMutationSchema,
    {
      query: { fields: "id,messages(id,labelIds)", format: "minimal" },
      signal,
    }
  );
  return {
    id: thread.id,
    messages: (thread.messages ?? []).map((message) => ({
      id: message.id,
      labelIds: message.labelIds ?? [],
    })),
  };
};

export const createDraft = async (
  accessToken: string,
  raw: string,
  threadId?: string,
  signal?: AbortSignal
): Promise<GmailDraft> =>
  await requestGmail(
    accessToken,
    "/gmail/v1/users/me/drafts",
    gmailDraftSchema,
    {
      body: {
        message: {
          raw,
          threadId,
        },
      },
      method: "POST",
      signal,
    }
  );

export const updateDraft = async (
  accessToken: string,
  draftId: string,
  raw: string,
  threadId?: string,
  signal?: AbortSignal
): Promise<GmailDraft> =>
  await requestGmail(
    accessToken,
    `/gmail/v1/users/me/drafts/${encodeURIComponent(draftId)}`,
    gmailDraftSchema,
    {
      body: {
        id: draftId,
        message: {
          raw,
          threadId,
        },
      },
      method: "PUT",
      signal,
    }
  );

export const sendDraft = async (
  accessToken: string,
  draftId: string,
  raw?: string,
  threadId?: string,
  signal?: AbortSignal
): Promise<GmailMessage> =>
  await requestGmail(
    accessToken,
    "/gmail/v1/users/me/drafts/send",
    gmailMessageSchema,
    {
      body:
        (raw ?? "") === ""
          ? { id: draftId }
          : {
              id: draftId,
              message: {
                raw,
                threadId,
              },
            },
      method: "POST",
      signal,
    }
  );

export const sendRawMessage = async (
  accessToken: string,
  raw: string,
  threadId?: string,
  signal?: AbortSignal
): Promise<GmailMessage> =>
  await requestGmail(
    accessToken,
    "/gmail/v1/users/me/messages/send",
    gmailMessageSchema,
    {
      body: {
        raw,
        ...((threadId ?? "") === "" ? {} : { threadId }),
      },
      method: "POST",
      signal,
    }
  );

export const deleteDraft = async (
  accessToken: string,
  draftId: string,
  signal?: AbortSignal
): Promise<void> => {
  await requestGmail(
    accessToken,
    `/gmail/v1/users/me/drafts/${encodeURIComponent(draftId)}`,
    emptyGmailResponseSchema,
    {
      method: "DELETE",
      signal,
    }
  );
};

export type GmailCaptureChange = {
  kind: "added" | "deleted" | "labels";
  messageId: string;
  providerRevision: string;
  threadId?: string;
};

export const listGmailCaptureHistoryPage = async (
  accessToken: string,
  options: {
    startHistoryId: string;
    pageToken?: string;
    signal?: AbortSignal;
  }
) => {
  try {
    const response = await requestGmail(
      accessToken,
      "/gmail/v1/users/me/history",
      listHistorySchema,
      {
        query: {
          fields: GMAIL_HISTORY_FIELDS,
          maxResults: 25,
          pageToken: options.pageToken,
          startHistoryId: options.startHistoryId,
        },
        signal: options.signal,
      }
    );
    const changes: GmailCaptureChange[] = [];
    let lastRecordHistoryId: string | null = null;
    for (const record of response.history ?? []) {
      if (!record.id || !/^\d+$/u.test(record.id)) {
        throw new Error("Message history has no reliable revision.");
      }
      lastRecordHistoryId = record.id;
      for (const entry of record.messagesAdded ?? []) {
        changes.push({
          kind: "added",
          messageId: entry.message.id,
          providerRevision: record.id,
          threadId: entry.message.threadId,
        });
      }
      for (const entry of [
        ...(record.labelsAdded ?? []),
        ...(record.labelsRemoved ?? []),
      ]) {
        changes.push({
          kind: "labels",
          messageId: entry.message.id,
          providerRevision: record.id,
          threadId: entry.message.threadId,
        });
      }
      for (const entry of record.messagesDeleted ?? []) {
        changes.push({
          kind: "deleted",
          messageId: entry.message.id,
          providerRevision: record.id,
          threadId: entry.message.threadId,
        });
      }
    }
    const historyId =
      response.historyId ?? lastRecordHistoryId ?? options.startHistoryId;
    if (!/^\d+$/u.test(historyId)) {
      throw new Error("Message history has no reliable revision.");
    }
    return {
      changes,
      historyExpired: false,
      historyId,
      lastRecordHistoryId,
      nextPageToken: response.nextPageToken ?? null,
    };
  } catch (error) {
    if (isGmailServiceError(error) && error.status === 404) {
      return {
        changes: [],
        historyExpired: true,
        historyId: options.startHistoryId,
        lastRecordHistoryId: null,
        nextPageToken: null,
      };
    }
    throw error;
  }
};

const loadGmailThreadChangeFacts = async (
  accessToken: string,
  {
    affectedMessageThreads,
    affectedThreadIds,
    signal,
  }: {
    affectedMessageThreads: ReadonlyMap<string, string | undefined>;
    affectedThreadIds: ReadonlySet<string>;
    signal?: AbortSignal;
  }
): Promise<GmailThreadChangeFacts | null> => {
  const threadIdsToLoad = new Set(affectedThreadIds);
  const unknownMessageIds: string[] = [];
  for (const [messageId, threadId] of affectedMessageThreads) {
    if (threadId) {
      threadIdsToLoad.add(threadId);
    } else {
      unknownMessageIds.push(messageId);
    }
  }
  if (unknownMessageIds.length > 0) {
    const messages = await getGmailMessagesMetadata(
      accessToken,
      unknownMessageIds,
      signal
    );
    for (const message of messages) {
      if (message === null) {
        return null;
      }
      threadIdsToLoad.add(message.threadId);
    }
  }
  if (threadIdsToLoad.size > MAX_GMAIL_REPLAY_THREADS) {
    return null;
  }
  const threadIds = [...threadIdsToLoad];
  const threads = await getGmailThreadsListMetadata(
    accessToken,
    threadIds,
    signal
  );
  return { threadIds, threads };
};

export const getGmailThreadChangeDelta = async (
  accessToken: string,
  options: {
    affectedMessageThreads: ReadonlyMap<string, string | undefined>;
    affectedThreadIds: ReadonlySet<string>;
    mailbox: MailboxCategory;
    reconcileProvider: boolean;
    reuseRecordedFacts?: (
      load: () => Promise<GmailThreadChangeFacts | null>
    ) => Promise<GmailThreadChangeFacts | null>;
    signal?: AbortSignal;
    startHistoryId: string;
  }
): Promise<MailboxSyncDelta> => {
  const fallback: MailboxSyncDelta = {
    hasChanges: true,
    refreshFirstPage: false,
    removedMessageIds: [],
    requiresFullRefresh: true,
    updatedMessages: [],
  };
  const { affectedThreadIds, signal, startHistoryId } = options;
  const affectedMessageThreads = new Map(options.affectedMessageThreads);
  let historyId = startHistoryId;
  if (options.reconcileProvider) {
    let pageToken: string | undefined;
    for (let pageIndex = 0; pageIndex < 3; pageIndex += 1) {
      const page = await listGmailCaptureHistoryPage(accessToken, {
        pageToken,
        signal,
        startHistoryId,
      });
      if (page.historyExpired) {
        return fallback;
      }
      for (const { messageId, threadId } of page.changes) {
        affectedMessageThreads.set(
          messageId,
          threadId ?? affectedMessageThreads.get(messageId)
        );
        if (affectedMessageThreads.size > MAX_GMAIL_REPLAY_THREADS) {
          return fallback;
        }
      }
      if (page.nextPageToken === null) {
        ({ historyId } = page);
        break;
      }
      if (pageIndex === 2) {
        return fallback;
      }
      pageToken = page.nextPageToken;
    }
  }

  const load = async () =>
    await loadGmailThreadChangeFacts(accessToken, {
      affectedMessageThreads,
      affectedThreadIds,
      signal,
    });
  const facts =
    !options.reconcileProvider && options.reuseRecordedFacts !== undefined
      ? await options.reuseRecordedFacts(load)
      : await load();
  if (facts === null) {
    return fallback;
  }
  const { threadIds, threads } = facts;
  return {
    hasChanges: threadIds.length > 0,
    historyId,
    refreshFirstPage: false,
    refreshThreadIds: threadIds,
    removedMessageIds: [],
    replacedThreadIds: threadIds,
    requiresFullRefresh: false,
    updatedMessages: await buildMailboxThreadRows(accessToken, threads, {
      mailbox: options.mailbox,
      signal,
    }),
  };
};

export const getGmailCapturedSnapshot = async (
  accessToken: string,
  messageId: string,
  signal?: AbortSignal
): Promise<CapturedMailSnapshot> => {
  const message = await requestGmail(
    accessToken,
    `/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}`,
    gmailMessageSchema,
    {
      query: { format: "full" },
      signal,
    }
  );
  return toGmailCapturedSnapshot(
    message,
    await resolveMessageContent(accessToken, message, signal)
  );
};

export const getGmailCaptureMetadata = async (
  accessToken: string,
  messageId: string,
  signal?: AbortSignal
) => {
  const message = await requestGmail(
    accessToken,
    `/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}`,
    gmailMessageMutationSchema,
    {
      query: { fields: "id,historyId,labelIds", format: "minimal" },
      signal,
    }
  );
  if (!message.historyId || !/^\d+$/u.test(message.historyId)) {
    throw new Error("Message has no reliable revision.");
  }
  return {
    labelIds: message.labelIds ?? [],
    providerRevision: message.historyId,
  };
};
