import type { GmailToolsContext } from "@quieter/ai/chat-agent";
import type { MailboxCategory } from "@quieter/mail/messages";

import {
  getMailboxOverviewForUser,
  listGmailLabelsForUser,
  modifyMailBatchForUser,
  modifyMailForUser,
  readGmailAttachmentForUser,
  readGmailMessageForUser,
  readGmailMessagesForUser,
  readGmailThreadForUser,
  searchGmailForUser,
} from "../gmail-chat-search";

const MAIL_TOOL_TIMEOUT_MS = 25_000;
export const MAIL_BATCH_TIMEOUT_MS = 120_000;

export const runMailTool = async <T>(
  signal: AbortSignal | undefined,
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs = MAIL_TOOL_TIMEOUT_MS
) => {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const combined =
    signal === undefined
      ? timeoutSignal
      : AbortSignal.any([signal, timeoutSignal]);
  try {
    return await operation(combined);
  } catch (error) {
    if (signal?.aborted !== true && timeoutSignal.aborted) {
      throw new Error(
        "The mail lookup timed out. Retry with a narrower search.",
        { cause: error }
      );
    }
    throw error;
  }
};

export const createGmailToolsContext = (input: {
  category: MailboxCategory;
  mailboxId: string;
  userId: string;
}): GmailToolsContext => ({
  category: input.category,
  getMailboxOverview: async (signal) =>
    await runMailTool(
      signal,
      async (runSignal) =>
        await getMailboxOverviewForUser({
          category: input.category,
          mailboxId: input.mailboxId,
          signal: runSignal,
          userId: input.userId,
        })
    ),
  listGmailLabels: async (signal) =>
    await runMailTool(
      signal,
      async (runSignal) =>
        await listGmailLabelsForUser({
          category: input.category,
          mailboxId: input.mailboxId,
          signal: runSignal,
          userId: input.userId,
        })
    ),
  modifyMail: async ({ action, id, signal, target }) =>
    await runMailTool(
      signal,
      async (runSignal) =>
        await modifyMailForUser({
          action,
          category: input.category,
          id,
          mailboxId: input.mailboxId,
          signal: runSignal,
          target,
          userId: input.userId,
        })
    ),
  modifyMailBatch: async ({ action, ids, signal, target }) =>
    await runMailTool(
      signal,
      async (runSignal) =>
        await modifyMailBatchForUser({
          action,
          category: input.category,
          ids,
          mailboxId: input.mailboxId,
          signal: runSignal,
          target,
          userId: input.userId,
        }),
      MAIL_BATCH_TIMEOUT_MS
    ),
  readGmailAttachment: async ({ attachmentId, messageId, signal }) =>
    await runMailTool(
      signal,
      async (runSignal) =>
        await readGmailAttachmentForUser({
          attachmentId,
          category: input.category,
          mailboxId: input.mailboxId,
          messageId,
          signal: runSignal,
          userId: input.userId,
        })
    ),
  readGmailMessage: async ({ messageId, signal }) =>
    await runMailTool(
      signal,
      async (runSignal) =>
        await readGmailMessageForUser({
          category: input.category,
          mailboxId: input.mailboxId,
          messageId,
          signal: runSignal,
          userId: input.userId,
        })
    ),
  readGmailMessages: async ({ messageIds, signal }) =>
    await runMailTool(
      signal,
      async (runSignal) =>
        await readGmailMessagesForUser({
          category: input.category,
          mailboxId: input.mailboxId,
          messageIds,
          signal: runSignal,
          userId: input.userId,
        })
    ),
  readGmailThread: async ({ signal, threadId }) =>
    await runMailTool(
      signal,
      async (runSignal) =>
        await readGmailThreadForUser({
          category: input.category,
          mailboxId: input.mailboxId,
          signal: runSignal,
          threadId,
          userId: input.userId,
        })
    ),
  searchGmail: async ({ maxResults, pageToken, query, scope, signal }) =>
    await runMailTool(
      signal,
      async (runSignal) =>
        await searchGmailForUser({
          category: input.category,
          mailboxId: input.mailboxId,
          maxResults,
          pageToken,
          query,
          scope,
          signal: runSignal,
          userId: input.userId,
        })
    ),
});
