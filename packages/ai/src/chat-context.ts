import { mailCategorySchema } from "@quieter/mail/data-plane";
import { z } from "zod";

import { chatModelSchema } from "./chat-models";

export const MAX_CHAT_CONTEXT_MESSAGES = 20;

const messageIdentifierSchema = z.string().trim().min(1).max(256);

export const chatMailContextSchema = z
  .object({
    messageId: messageIdentifierSchema.optional(),
    messageIds: z
      .array(messageIdentifierSchema)
      .max(MAX_CHAT_CONTEXT_MESSAGES)
      .transform((messageIds) => [...new Set(messageIds)])
      .optional(),
    query: z.string().trim().min(1).max(500).optional(),
    threadId: messageIdentifierSchema.optional(),
  })
  .strict();

export type ChatMailContext = z.infer<typeof chatMailContextSchema>;

export const CHAT_HISTORY_WINDOW_MESSAGES = 30;
export const CHAT_LIST_PAGE_SIZE = 30;
export const CHAT_PROMPT_MAX_LENGTH = 10_000;
export const CHAT_RENAME_MAX_LENGTH = 120;

export const chatReplySnapshotSchema = z.object({
  category: mailCategorySchema,
  context: chatMailContextSchema,
  model: chatModelSchema,
});
