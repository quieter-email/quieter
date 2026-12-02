import { ORPCError } from "@orpc/server";
import { foregroundSnapshotSchema } from "@quieter/ai/chat-tools";
import { db } from "@quieter/database/client";
import { chat, chatMessage } from "@quieter/database/schema";
import type { ChatMessagePart } from "@quieter/database/schema";
import { reportError } from "@quieter/observability";
import { and, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";

import { ConnectorHttpError } from "../connectors/runtime";
import { callRegisteredConnectorTool } from "../connectors/tool-registry";
import { hashRequest } from "../request-hash";
import { replaceChatParts } from "./continuation";

const todoistWriteReplay = z.object({
  connectorOperationId: z.uuid(),
  input: z.object({
    arguments: z.record(z.string(), z.unknown()),
    connectionId: z.string().min(1),
    provider: z.literal("todoist"),
    toolName: z.string().min(1),
  }),
});

const connectorRetryClaim = z.object({
  expiresAt: z.number(),
  nonce: z.uuid(),
});
// Todoist guarantees deduplication for at least 14 days after a command succeeds.
const todoistReplayWindowMs = 7 * 24 * 60 * 60_000;
const connectorRetryLeaseMs = 2 * 60_000;

export const connectorWriteOutcome = (part: ChatMessagePart) => {
  if (part.state === "output-error" && part.attempted !== false) {
    return "unresolved";
  }
  if (part.state === "output-available") {
    const { output } = part;
    const status =
      typeof output === "object" && output !== null && "status" in output
        ? output.status
        : undefined;
    if (status === "success") {
      return "confirmed";
    }
    if (status !== "rejected") {
      return "unresolved";
    }
  }
  return null;
};

export const claimConnectorWrite = async (
  input: Parameters<typeof replaceChatParts>[0] & {
    mailboxId: string;
    write: ChatMessagePart;
  }
) => {
  const action = hashRequest({ input: input.write.input });
  const candidate = JSON.stringify([
    { input: input.write.input, type: input.write.type },
  ]);
  return await db.transaction(async (transaction) => {
    await transaction.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${hashRequest({
        action,
        mailboxId: input.mailboxId,
        purpose: "chat-connector-write",
        userId: input.userId,
      })}, 0))`
    );
    const rows = await transaction
      .select({ parts: chatMessage.parts })
      .from(chat)
      .innerJoin(
        chatMessage,
        and(
          eq(chatMessage.chatId, chat.id),
          eq(chatMessage.userId, chat.userId)
        )
      )
      .where(
        and(
          eq(chat.mailboxId, input.mailboxId),
          eq(chat.userId, input.userId),
          eq(chatMessage.role, "assistant"),
          ne(chatMessage.id, input.messageId),
          sql`${chatMessage.parts} @> ${candidate}::jsonb`
        )
      );
    if (
      rows.some(({ parts }) =>
        parts.some(
          (part) =>
            part.type === input.write.type &&
            // Edit forks retain the transcript but strip the original journal lease.
            part.foreground !== undefined &&
            connectorWriteOutcome(part) === "unresolved" &&
            hashRequest({ input: part.input }) === action
        )
      )
    ) {
      return "unresolved";
    }
    return (await replaceChatParts(input, transaction)) ? "claimed" : "changed";
  });
};

export const retryTodoistConnectorWrite = async (input: {
  chatId: string;
  mailboxId: string;
  messageId: string;
  signal?: AbortSignal;
  toolCallId: string;
  userId: string;
}) => {
  const { chatId, mailboxId, messageId, toolCallId, userId } = input;
  const read = async () => {
    const [message] = await db
      .select({ createdAt: chatMessage.createdAt, parts: chatMessage.parts })
      .from(chatMessage)
      .innerJoin(
        chat,
        and(eq(chat.id, chatMessage.chatId), eq(chat.userId, userId))
      )
      .where(
        and(
          eq(chat.mailboxId, mailboxId),
          eq(chatMessage.chatId, chatId),
          eq(chatMessage.id, messageId),
          eq(chatMessage.userId, userId),
          eq(chatMessage.role, "assistant")
        )
      )
      .limit(1);
    return message;
  };
  const message = await read();
  const part = message?.parts.find(
    (item) =>
      item.toolCallId === toolCallId && item.type === "tool-connector_write"
  );
  const original = todoistWriteReplay.safeParse(part);
  if (message === undefined || part === undefined || !original.success) {
    throw new ORPCError("NOT_FOUND", {
      message: "This saved change is unavailable for retry.",
    });
  }
  const now = Date.now();
  if (
    connectorWriteOutcome(part) !== "unresolved" ||
    now - message.createdAt.getTime() >= todoistReplayWindowMs ||
    !foregroundSnapshotSchema.safeParse(part.foreground).success
  ) {
    throw new ORPCError("CONFLICT", {
      message:
        "Check the connected account. This change is no longer eligible for retry.",
    });
  }
  const foregroundActive = message.parts.some((item) => {
    if (item.type !== "data-foreground") {
      return false;
    }
    const lease = foregroundSnapshotSchema.safeParse(item.foreground);
    return lease.success && lease.data.expiresAt > now;
  });
  const previousClaim = connectorRetryClaim.safeParse(part.connectorRetry);
  if (
    foregroundActive ||
    (previousClaim.success && previousClaim.data.expiresAt > now)
  ) {
    throw new ORPCError("CONFLICT", {
      message: "This change is still running. Wait before retrying.",
    });
  }
  input.signal?.throwIfAborted();
  const nonce = crypto.randomUUID();
  const claimed = await replaceChatParts({
    chatId,
    expectedParts: message.parts,
    messageId,
    parts: message.parts.map((item) =>
      item === part
        ? {
            ...item,
            connectorRetry: { expiresAt: now + connectorRetryLeaseMs, nonce },
          }
        : item
    ),
    userId,
  });
  if (!claimed) {
    throw new ORPCError("CONFLICT", {
      message: "This conversation changed. Reload it before retrying.",
    });
  }
  let confirmed: { status: "success"; output: unknown } | undefined;
  let retryError: ORPCError<string, unknown> | undefined;
  try {
    confirmed = {
      output: await callRegisteredConnectorTool({
        ...original.data.input,
        effect: "write",
        operationId: original.data.connectorOperationId,
        signal: input.signal,
        userId,
      }),
      status: "success",
    };
  } catch (error) {
    if (error instanceof ORPCError && error.status < 500) {
      retryError = error;
    } else if (
      error instanceof ConnectorHttpError &&
      error.status >= 400 &&
      error.status < 500 &&
      error.status !== 408 &&
      error.status !== 499
    ) {
      // Rejection of the retry does not establish what happened to the original write.
      retryError =
        error.status === 429
          ? new ORPCError("TOO_MANY_REQUESTS", {
              message: "The connected account is busy. Wait before retrying.",
            })
          : new ORPCError("CONFLICT", {
              message:
                "The connected account rejected this retry. Check whether the original change took effect.",
            });
    } else if (input.signal?.aborted !== true) {
      reportError(error, { operation: "chat:retry-todoist-write" });
    }
  }
  const latest = await read();
  const current = latest?.parts.find(
    (item) => item.toolCallId === toolCallId && item.type === part.type
  );
  const currentClaim = connectorRetryClaim.safeParse(current?.connectorRetry);
  if (
    latest === undefined ||
    current === undefined ||
    currentClaim.data?.nonce !== nonce
  ) {
    throw new ORPCError("CONFLICT", {
      message: "This conversation changed. Reload it to check the result.",
    });
  }
  const { connectorRetry: _connectorRetry, ...unclaimed } = current;
  const nextPart =
    confirmed === undefined
      ? unclaimed
      : {
          ...unclaimed,
          errorText: undefined,
          output: confirmed,
          state: "output-available",
        };
  const settled = await replaceChatParts({
    chatId,
    expectedParts: latest.parts,
    messageId,
    parts: latest.parts.map((item) => (item === current ? nextPart : item)),
    userId,
  });
  if (!settled) {
    throw new ORPCError("CONFLICT", {
      message: "This conversation changed. Reload it to check the result.",
    });
  }
  if (confirmed === undefined) {
    if (retryError !== undefined) {
      throw retryError;
    }
    throw new ORPCError("CONFLICT", {
      message:
        "The result is still uncertain. Check the connected account before retrying.",
    });
  }
  return confirmed;
};
