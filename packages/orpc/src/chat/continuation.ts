import {
  foregroundSnapshotSchema,
  mutatingChatToolNames,
} from "@quieter/ai/chat-tools";
import type { ForegroundSnapshot } from "@quieter/ai/chat-tools";
import { db } from "@quieter/database/client";
import { chatMessage } from "@quieter/database/schema";
import type { ChatMessagePart } from "@quieter/database/schema";
import { and, eq } from "drizzle-orm";

import { hashRequest } from "../request-hash";

export const MUTATING_CHAT_TOOLS = new Set<string>([
  ...mutatingChatToolNames,
  "create_reminder",
  "change_reminder",
]);

export const isUnconfirmedChatWrite = (part: ChatMessagePart) =>
  (part.state === "output-error" && part.attempted !== false) ||
  (typeof part.output === "object" &&
    part.output !== null &&
    "status" in part.output &&
    (part.output.status === "error" || part.output.status === "unknown"));

export const CHAT_WRITE_UNCERTAIN =
  "The action could not be confirmed. Check the affected item before trying again.";

export const CONNECTOR_WRITE_PART_TYPES = new Set([
  "tool-connector_write",
  "tool-linear_write",
]);

export const FOREGROUND_LEASE_MS = 5 * 60_000;

export const matchesForegroundLease = (
  stored: unknown,
  foreground: ForegroundSnapshot,
  now = Date.now()
) => {
  const lease = foregroundSnapshotSchema.safeParse(stored);
  return (
    lease.success &&
    lease.data.expiresAt > now &&
    hashRequest({ ...lease.data, expiresAt: foreground.expiresAt }) ===
      hashRequest(foreground)
  );
};

export const replaceChatParts = async (
  input: {
    chatId: string;
    expectedParts: ChatMessagePart[];
    messageId: string;
    parts: ChatMessagePart[];
    userId: string;
  },
  client: Pick<typeof db, "update"> = db
) => {
  const [updated] = await client
    .update(chatMessage)
    .set({ parts: input.parts })
    .where(
      and(
        eq(chatMessage.id, input.messageId),
        eq(chatMessage.chatId, input.chatId),
        eq(chatMessage.userId, input.userId),
        eq(chatMessage.parts, input.expectedParts)
      )
    )
    .returning({ id: chatMessage.id });
  return updated !== undefined;
};

/**
 * Pending tool calls cannot be resumed after a foreground exchange ends. Keep
 * a terminal model-visible result for each one so future transcript conversion
 * remains valid and cannot replay the action.
 */
export const cancelPendingChatParts = (parts: ChatMessagePart[]) => {
  let changed = false;
  const cancelled = parts.map((part) => {
    if (
      (part.state !== "approval-requested" &&
        part.state !== "approval-responded" &&
        part.state !== "input-available") ||
      !part.type.startsWith("tool-")
    ) {
      return part;
    }
    changed = true;
    const { approval, ...withoutApproval } = part;
    const journaled = CONNECTOR_WRITE_PART_TYPES.has(part.type);
    const mayHaveRun =
      !journaled &&
      part.state === "approval-responded" &&
      typeof approval === "object" &&
      approval !== null &&
      "approved" in approval &&
      approval.approved === true;
    return {
      ...withoutApproval,
      ...(mayHaveRun ? {} : { attempted: false }),
      errorText: mayHaveRun
        ? CHAT_WRITE_UNCERTAIN
        : "This workspace action was cancelled before it ran.",
      state: "output-error",
    };
  });
  return changed ? cancelled : parts;
};

export const cancelForegroundExchangeParts = (parts: ChatMessagePart[]) => {
  if (parts.some((part) => part.type === "data-foreground-cancelled")) {
    return parts;
  }
  const pending = cancelPendingChatParts(parts);
  if (
    pending === parts &&
    !parts.some(
      (part) =>
        part.type === "data-foreground" ||
        part.type === "data-foreground-failed"
    )
  ) {
    return parts;
  }
  const checkChanges = pending.some(
    (part) =>
      part.type.startsWith("tool-") &&
      MUTATING_CHAT_TOOLS.has(part.type.slice("tool-".length)) &&
      isUnconfirmedChatWrite(part)
  );
  return [
    ...pending.filter(
      (part) =>
        part.type !== "data-foreground" &&
        part.type !== "data-foreground-failed" &&
        part.type !== "data-chat-interruption"
    ),
    { type: "data-foreground-cancelled" },
    {
      data: checkChanges
        ? "Reply stopped. Check any action without a confirmed result before trying again."
        : "Reply stopped.",
      type: "data-chat-interruption",
    },
  ];
};

export const interruptedChatParts = (input: {
  errorText: string;
  persistedParts: ChatMessagePart[];
  retryable: boolean;
  streamedParts: ChatMessagePart[];
}): ChatMessagePart[] => {
  const persistedTools = new Map(
    input.persistedParts
      .filter((part) => typeof part.toolCallId === "string")
      .map((part) => [part.toolCallId, part])
  );
  const durableParts = (
    input.streamedParts.length === 0
      ? input.persistedParts
      : input.streamedParts
  )
    .filter(
      (part) =>
        part.type !== "data-foreground" &&
        part.type !== "data-foreground-failed" &&
        part.type !== "data-chat-interruption"
    )
    .map((part) => {
      const persisted = persistedTools.get(part.toolCallId);
      persistedTools.delete(part.toolCallId);
      if (
        (part.type === "text" || part.type === "reasoning") &&
        part.state === "streaming"
      ) {
        return { ...part, state: "done" };
      }
      return persisted === undefined ? part : { ...part, ...persisted };
    });
  durableParts.push(...persistedTools.values());
  if (
    input.persistedParts.some(
      (part) => part.type === "data-foreground-cancelled"
    ) &&
    !durableParts.some((part) => part.type === "data-foreground-cancelled")
  ) {
    durableParts.push({ type: "data-foreground-cancelled" });
  }
  const hasResult = durableParts.some(
    (part) =>
      part.type === "data-foreground-cancelled" ||
      part.type.startsWith("tool-") ||
      (part.type === "text" &&
        typeof part.text === "string" &&
        part.text.trim() !== "")
  );
  return [
    ...(input.retryable && !hasResult
      ? [{ type: "data-foreground-failed" }]
      : cancelPendingChatParts(durableParts)),
    { data: input.errorText, type: "data-chat-interruption" },
  ];
};

export const normalizeExpiredChatParts = (
  parts: ChatMessagePart[],
  now = Date.now()
) => {
  const expiredReservation = parts.some((part) => {
    if (part.type !== "data-foreground") {
      return false;
    }
    const foreground = foregroundSnapshotSchema.safeParse(part.foreground);
    return !foreground.success || foreground.data.expiresAt <= now;
  });
  const hasExpiredPendingPart = parts.some((part) => {
    if (
      (part.state !== "approval-requested" &&
        part.state !== "approval-responded" &&
        part.state !== "input-available") ||
      !part.type.startsWith("tool-")
    ) {
      return false;
    }
    const foreground = foregroundSnapshotSchema.safeParse(part.foreground);
    return !foreground.success || foreground.data.expiresAt <= now;
  });
  if (!expiredReservation && !hasExpiredPendingPart) {
    return parts;
  }
  return interruptedChatParts({
    errorText: "The reply was interrupted.",
    persistedParts: parts,
    retryable: expiredReservation,
    streamedParts: [],
  });
};
