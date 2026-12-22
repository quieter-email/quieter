import {
  CHAT_PROMPT_MAX_LENGTH,
  chatMailContextSchema,
} from "@quieter/ai/chat-context";
import {
  chatModelSchema,
  retiredChatModelSchema,
} from "@quieter/ai/chat-models";
import { mailCategorySchema } from "@quieter/mail/data-plane";
import { z } from "zod";

import type { ChatQueues } from "./chat-queue";

const contextItem = z.object({
  id: z.string(),
  label: z.string(),
  messageId: z.string().optional(),
  query: z.string().optional(),
  threadId: z.string().optional(),
});
const draftSchema = z.object({
  attached: z.array(contextItem),
  dismissed: z.array(z.string()),
  model: chatModelSchema
    .or(z.literal("auto"))
    .or(retiredChatModelSchema.transform(() => "auto" as const)),
  text: z.string(),
});
const queuedSchema = z.object({
  category: mailCategorySchema,
  context: chatMailContextSchema,
  id: z.string(),
  model: chatModelSchema
    .or(retiredChatModelSchema.transform((): undefined => undefined))
    .optional(),
  text: z.string().min(1).max(CHAT_PROMPT_MAX_LENGTH),
});
const journalSchema = z.object({
  drafts: z.record(z.string(), draftSchema),
  queues: z.record(z.string(), z.array(queuedSchema)),
});

export const emptyChatDraft: z.infer<typeof draftSchema> = {
  attached: [],
  dismissed: [],
  model: "auto",
  text: "",
};

const retiredSessions = new Set<string>();
const unsavedJournals = new Map<string, z.infer<typeof journalSchema>>();

export const retireChatRecovery = (sessionId: string): void => {
  retiredSessions.add(sessionId);
  unsavedJournals.delete(sessionId);
  if (typeof window !== "undefined") {
    window.sessionStorage.removeItem(`quieter:assistant:${sessionId}`);
  }
};

const readJournal = (sessionId: string | undefined) => {
  if (
    sessionId === undefined ||
    typeof window === "undefined" ||
    retiredSessions.has(sessionId)
  ) {
    return { drafts: {}, queues: {} } satisfies z.infer<typeof journalSchema>;
  }
  const pending = unsavedJournals.get(sessionId);
  if (pending !== undefined) {
    return pending;
  }
  try {
    const raw = sessionStorage.getItem(`quieter:assistant:${sessionId}`);
    const value: unknown = raw === null ? null : JSON.parse(raw);
    return journalSchema.safeParse(value).data ?? { drafts: {}, queues: {} };
  } catch {
    return { drafts: {}, queues: {} } satisfies z.infer<typeof journalSchema>;
  }
};

const saveJournal = (
  sessionId: string | undefined,
  journal: z.infer<typeof journalSchema>
) => {
  if (
    sessionId !== undefined &&
    typeof window !== "undefined" &&
    !retiredSessions.has(sessionId)
  ) {
    try {
      sessionStorage.setItem(
        `quieter:assistant:${sessionId}`,
        JSON.stringify(journal)
      );
      unsavedJournals.delete(sessionId);
    } catch {
      unsavedJournals.set(sessionId, journal);
    }
  }
};

export const flushChatRecovery = () => {
  for (const [sessionId, journal] of unsavedJournals) {
    saveJournal(sessionId, journal);
  }
  return unsavedJournals.size === 0;
};

export const loadChatQueues = (sessionId: string | undefined): ChatQueues =>
  new Map(
    Object.entries(readJournal(sessionId).queues).map(([key, items]) => [
      key,
      { items, phase: "paused" },
    ])
  );

export const saveChatQueues = (
  sessionId: string | undefined,
  queues: ChatQueues
) => {
  const journal = readJournal(sessionId);
  journal.queues = Object.fromEntries(
    [...queues].flatMap(([key, queue]) =>
      queue.items.length > 0 ? [[key, [...queue.items]]] : []
    )
  );
  saveJournal(sessionId, journal);
};

export const readChatDraft = (sessionId: string | undefined, key: string) =>
  readJournal(sessionId).drafts[key] ?? emptyChatDraft;

export const saveChatDraft = (
  sessionId: string | undefined,
  key: string,
  draft: z.infer<typeof draftSchema>,
  previousKey = key
) => {
  const journal = readJournal(sessionId);
  const empty =
    !draft.text &&
    draft.attached.length === 0 &&
    draft.dismissed.length === 0 &&
    draft.model === "auto";
  if (previousKey !== key || empty) {
    journal.drafts = Object.fromEntries(
      Object.entries(journal.drafts).filter(
        ([id]) => id !== previousKey && id !== key
      )
    );
  }
  if (!empty) {
    journal.drafts[key] = draft;
  }
  saveJournal(sessionId, journal);
};

export const readQueuedChatText = (sessionId: string | undefined) =>
  Object.values(readJournal(sessionId).queues)
    .flatMap((messages) => messages.map((message) => message.text))
    .join("\n\n");
