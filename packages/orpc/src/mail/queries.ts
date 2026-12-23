import { ORPCError } from "@orpc/server";
import { withRequestDatabaseClient } from "@quieter/database/client";
import {
  GmailApiError,
  getGmailThreadChangeDelta,
  getMailboxSyncDelta,
  getMessageAttachment,
  getDraftWithContent,
  getMessageInspector,
  getThreadWithDetails,
  getGmailConversationListRows,
  getGmailThreadListRows,
  isGmailServiceError,
  listDraftsWithDetails,
  listGmailMailboxRowIds,
  listMessagesWithDetails,
  listLabels,
} from "@quieter/gmail";
import { parseDraftMessage } from "@quieter/gmail/compose";
import type { CapturedMailSnapshot } from "@quieter/mail/capture";
import {
  isOrganizationApiMailboxId,
  parseOrganizationApiMailboxId,
} from "@quieter/mail/messages";
import type {
  ListConversationRowsResult,
  ListMessagesPageResult,
  MailboxSyncDelta,
  MessageListItem,
} from "@quieter/mail/messages";
import type { MailSearchFilter } from "@quieter/mail/search";
import { getMailSearchIssue } from "@quieter/mail/search-expression";
import type { MailSearchExpression } from "@quieter/mail/search-expression";
import { reportError } from "@quieter/observability";

import {
  captureMailboxDraftMemory,
  captureMailboxMessageMemory,
  queueMailboxMessageMemory,
} from "../ai-memory-capture";
import {
  hydrateUnsubscribeStatus,
  restoreGmailDraftRecipients,
} from "../gmail-compose";
import { getGmailMessageDelivery } from "../gmail-open-tracking";
import { callGmail } from "../gmail-request";
import type { MailRequestContext } from "../gmail-request";
import { writeGmailCapturedMessage } from "../mail-capture";
import { assertUserOrganizationMember } from "../mail-domain/service";
import {
  hydrateMailImportance,
  listCapturedImportantMessages,
  parseCapturedImportanceSearch,
  processPendingMailImportance,
} from "../mail-importance";
import { readMailboxChanges } from "../mailbox-changes";
import { assertAccessibleMailbox } from "../mailbox/service";
import {
  getManagedMessageAttachment,
  getManagedMessageAttachments,
} from "../managed-mail/messages/attachments";
import { getManagedDraft } from "../managed-mail/messages/get-draft";
import {
  getManagedMessageDelivery,
  getManagedMessageInspector,
  getManagedThread,
  listManagedMessageDeliveryStatuses,
  listManagedMessages,
  listManagedConversationRows,
} from "../managed-mail/messages/service";
import {
  getOrganizationApiInlineAttachments,
  getOrganizationApiMailInspector,
  getOrganizationApiMailDelivery,
  getOrganizationApiMailThread,
  listOrganizationApiMailDeliveryStatuses,
  listOrganizationApiMailMessages,
} from "../organization-api-mail";
import { withMailboxReadEffects } from "../personal-gmail/admission";
import { loadDraftMetadata } from "../reminders/draft-state";
import { attachScheduledSendMetadata } from "../scheduled-send/sent-metadata";
import {
  attachMailSnoozeStates,
  countVisibleMailSnoozes,
  filterMailSnoozeVisibility,
  listMailSnoozePage,
} from "../snooze/queries";
import { reuseGmailReplayMetadata } from "./gmail-replay-metadata";
import type { MailInputs } from "./inputs";
import {
  projectManagedMailboxRows,
  replayManagedMailbox,
} from "./managed-replay";

const MAX_VISIBILITY_SCAN_PAGES = 5;

const hydrateGmailMessageMetadata = async <T extends MessageListItem>(
  mailboxId: string,
  messages: T[],
  responseHeaders?: Headers
) => {
  const startedAt = performance.now();
  const [importance, unsubscribe] = await Promise.all([
    hydrateMailImportance(mailboxId, messages),
    hydrateUnsubscribeStatus(mailboxId, messages),
  ]);
  responseHeaders?.append(
    "Server-Timing",
    `mail_metadata;dur=${(performance.now() - startedAt).toFixed(1)}`
  );
  return importance.map((message, index) => {
    const unsubscribeStatus = unsubscribe[index]?.unsubscribeStatus;
    return unsubscribeStatus === undefined
      ? message
      : { ...message, unsubscribeStatus };
  });
};

const listLaterMessages = async (input: {
  context: MailRequestContext;
  mailboxId: string;
  provider: "gmail" | "managed";
  contentRevision: number;
  maxResults?: number;
  pageToken?: string;
}): Promise<ListMessagesPageResult> => {
  let { pageToken } = input;
  let pagesScanned = 0;
  while (true) {
    input.context.signal?.throwIfAborted();
    const scheduled = await listMailSnoozePage({
      mailboxId: input.mailboxId,
      maxResults: input.maxResults,
      pageToken,
      userId: input.context.userId,
    });
    const threadIds = scheduled.snoozes.map((snooze) => snooze.threadId);
    pagesScanned += 1;
    if (threadIds.length === 0) {
      if (
        scheduled.nextPageToken === undefined ||
        pagesScanned >= MAX_VISIBILITY_SCAN_PAGES
      ) {
        return {
          messages: [],
          nextPageToken: scheduled.nextPageToken,
        };
      }
      pageToken = scheduled.nextPageToken;
      continue;
    }
    const page =
      input.provider === "managed"
        ? await listManagedMessages({
            category: "later",
            mailboxId: input.mailboxId,
            maxResults: Math.max(1, threadIds.length),
            threadIds,
            userId: input.context.userId,
          })
        : await callGmail(
            input.context,
            input.mailboxId,
            async (accessToken, signal) =>
              await getGmailConversationListRows(
                accessToken,
                threadIds,
                signal
              ),
            { kind: "read" }
          );
    const messages = await attachMailSnoozeStates({
      mailboxId: input.mailboxId,
      messages:
        input.provider === "managed"
          ? page.messages
          : await hydrateGmailMessageMetadata(
              input.mailboxId,
              page.messages,
              input.context.resHeaders
            ),
      userId: input.context.userId,
    });
    const visible = await filterMailSnoozeVisibility({
      category: "later",
      mailboxId: input.mailboxId,
      threadIds,
      userId: input.context.userId,
    });
    const rows = new Map(
      messages.map((message) => [message.threadId, message])
    );
    const ordered = threadIds.flatMap((threadId) => {
      const message = rows.get(threadId);
      return message && visible.has(threadId) ? [message] : [];
    });
    if (
      ordered.length > 0 ||
      scheduled.nextPageToken === undefined ||
      pagesScanned >= MAX_VISIBILITY_SCAN_PAGES
    ) {
      return {
        historyId:
          input.provider === "gmail" && page.historyId
            ? `gmail:${page.historyId}:${input.contentRevision}`
            : page.historyId,
        messages: ordered,
        nextPageToken: scheduled.nextPageToken,
      };
    }
    pageToken = scheduled.nextPageToken;
  }
};

const gmailReplayFallback: MailboxSyncDelta = {
  hasChanges: true,
  refreshFirstPage: false,
  removedMessageIds: [],
  requiresFullRefresh: true,
  updatedMessages: [],
};

const projectSnoozableGmailRows = async (input: {
  category?: Exclude<MailInputs["listThreads"]["category"], "all">;
  context: MailRequestContext;
  includeSnoozeState?: boolean;
  mailboxId: string;
  messages: MessageListItem[];
}) => {
  const { category, context, mailboxId } = input;
  const hydrated = await hydrateGmailMessageMetadata(
    mailboxId,
    input.messages,
    context.resHeaders
  );
  if (category === undefined && input.includeSnoozeState !== true) {
    return hydrated;
  }
  const messages = await attachMailSnoozeStates({
    mailboxId,
    messages: hydrated,
    userId: context.userId,
  });
  if (category === undefined) {
    return messages;
  }
  const visible = await filterMailSnoozeVisibility({
    category,
    mailboxId,
    threadIds: messages.map((message) => message.threadId),
    userId: context.userId,
  });
  const filtered = messages.filter((message) => visible.has(message.threadId));
  return category === "sent"
    ? await attachScheduledSendMetadata({
        mailboxId,
        messages: filtered,
        source: { provider: "gmail" },
        userId: context.userId,
      })
    : filtered;
};

const replayGmailMailbox = async ({
  context,
  contentRevision,
  headVersion,
  input,
  providerCursor,
  startChangeVersion,
}: {
  context: MailRequestContext;
  contentRevision: number;
  headVersion: bigint;
  input: MailInputs["syncMailbox"];
  providerCursor?: { provider?: string; revision?: string };
  startChangeVersion: string;
}): Promise<MailboxSyncDelta> => {
  const replay = await readMailboxChanges({
    afterVersion: startChangeVersion,
    headVersion,
    mailboxId: input.mailboxId,
    userId: context.userId,
  });
  const important = input.category === "important";
  const previousRevision = important
    ? /^app:(?<revision>\d+)$/u.exec(input.startHistoryId)?.groups?.revision
    : providerCursor?.revision;
  const previous = Number(previousRevision);
  if (
    replay === null ||
    !Number.isSafeInteger(previous) ||
    replay.contentRevisions.length !== contentRevision - previous ||
    replay.contentRevisions.some(
      (revision, index) => revision !== previous + index + 1
    )
  ) {
    return gmailReplayFallback;
  }
  const affectedThreadIds = new Set<string>();
  const affectedMessageThreads = new Map<string, string | undefined>();
  for (const change of replay.changes) {
    if ("messageId" in change) {
      affectedMessageThreads.set(
        change.messageId,
        change.threadId ?? affectedMessageThreads.get(change.messageId)
      );
    } else if (
      change.kind === "importance.changed" ||
      change.kind === "capture.changed"
    ) {
      affectedThreadIds.add(change.threadId);
    }
  }
  const changeVersion = String(headVersion);
  if (important) {
    for (const threadId of affectedMessageThreads.values()) {
      if (threadId === undefined) {
        return gmailReplayFallback;
      }
      affectedThreadIds.add(threadId);
    }
    const threadIds = [...affectedThreadIds];
    const page =
      threadIds.length > 0
        ? await listCapturedImportantMessages({
            mailboxId: input.mailboxId,
            matchingThreadIds: threadIds,
            maxResults: threadIds.length,
          })
        : undefined;
    return {
      changeVersion,
      hasChanges: threadIds.length > 0,
      historyId: `app:${contentRevision}`,
      refreshFirstPage: false,
      refreshThreadIds: threadIds,
      removedMessageIds: [],
      replacedThreadIds: threadIds,
      requiresFullRefresh: false,
      updatedMessages: page
        ? await attachMailSnoozeStates({
            mailboxId: input.mailboxId,
            messages: await hydrateUnsubscribeStatus(
              input.mailboxId,
              page.messages
            ),
            userId: context.userId,
          })
        : [],
    };
  }
  const startHistoryId = providerCursor?.provider ?? "";
  const delta = await callGmail(
    context,
    input.mailboxId,
    async (accessToken, signal) =>
      await getGmailThreadChangeDelta(accessToken, {
        affectedMessageThreads,
        affectedThreadIds,
        mailbox: input.category,
        reconcileProvider:
          input.targetChangeVersion === undefined ||
          BigInt(input.targetChangeVersion) > headVersion,
        reuseRecordedFacts: async (load) =>
          await reuseGmailReplayMetadata(
            {
              affectedMessageThreads,
              affectedThreadIds,
              contentRevision,
              headVersion,
              mailboxId: input.mailboxId,
              signal,
              startHistoryId,
            },
            load
          ),
        signal,
        startHistoryId,
      }),
    { kind: "read" }
  );
  return {
    ...delta,
    changeVersion: delta.requiresFullRefresh ? undefined : changeVersion,
    historyId: delta.historyId
      ? `gmail:${delta.historyId}:${contentRevision}`
      : undefined,
    updatedMessages: await projectSnoozableGmailRows({
      category: input.category,
      context,
      mailboxId: input.mailboxId,
      messages: delta.updatedMessages,
    }),
  };
};

const getGmailAttachmentFile = async (
  accessToken: string,
  input: {
    attachmentId: string;
    fileName: string;
    messageId: string;
    mimeType: string;
  },
  signal?: AbortSignal
) => {
  const attachment = await getMessageAttachment(
    accessToken,
    input.messageId,
    input.attachmentId,
    signal
  );
  const bytes = attachment.data
    ? Uint8Array.from(
        atob(attachment.data.replaceAll("-", "+").replaceAll("_", "/")),
        (char) => char.codePointAt(0) ?? 0
      )
    : new Uint8Array();
  return {
    attachmentId: input.attachmentId,
    file: new File([bytes], input.fileName, { type: input.mimeType }),
    size: attachment.size ?? bytes.byteLength,
  };
};

export const queriesMailOperations = {
  getAttachment: async ({
    context,
    input,
  }: {
    context: MailRequestContext;
    input: MailInputs["getAttachment"];
  }) => {
    const selectedMailbox = await assertAccessibleMailbox({
      mailboxId: input.mailboxId,
      userId: context.userId,
    });
    if (selectedMailbox.provider === "managed") {
      return await getManagedMessageAttachment({
        ...input,
        userId: context.userId,
      });
    }
    return await callGmail(
      context,
      input.mailboxId,
      async (accessToken, signal) =>
        await getGmailAttachmentFile(accessToken, input, signal),
      { kind: "read" }
    );
  },
  getDraft: async ({
    context,
    input,
  }: {
    context: MailRequestContext;
    input: MailInputs["getDraft"];
  }) => {
    const selectedMailbox = await assertAccessibleMailbox({
      mailboxId: input.mailboxId,
      userId: context.userId,
    });
    const scope = {
      draftId: input.draftId,
      mailboxId: input.mailboxId,
      userId: context.userId,
    };
    if (selectedMailbox.provider === "managed") {
      const { followUpReminder } = await loadDraftMetadata(scope);
      const draft = await getManagedDraft({ ...input, userId: context.userId });
      await captureMailboxDraftMemory({
        draft,
        draftId: input.draftId,
        mailboxId: input.mailboxId,
        userId: context.userId,
      });
      return {
        ...draft,
        ...(followUpReminder === undefined ? {} : { followUpReminder }),
      };
    }
    return await callGmail(
      context,
      input.mailboxId,
      async (accessToken, signal) => {
        const { draft, bodyHtml, bodyText } = await getDraftWithContent(
          accessToken,
          input.draftId,
          signal
        ).catch((error: unknown) => {
          if (isGmailServiceError(error) && error.status === 404) {
            throw new ORPCError("NOT_FOUND", {
              message: "This draft is no longer available.",
            });
          }
          throw error;
        });
        if (!draft.message) {
          throw new ORPCError("NOT_FOUND", {
            message: "This draft is no longer available.",
          });
        }
        const { followUpReminder, snippetSource } = await loadDraftMetadata({
          ...scope,
          messageId: draft.message.id,
        });
        let recipientsUnavailable = false;
        const parsed = parseDraftMessage(draft, {
          bodyHtml,
          bodyText,
          restoreRecipients: (sealedRecipients) => {
            const recipients = restoreGmailDraftRecipients(
              sealedRecipients,
              input.mailboxId
            );
            recipientsUnavailable = recipients === undefined;
            return recipients;
          },
        });
        await withMailboxReadEffects(
          input.mailboxId,
          async () =>
            await captureMailboxDraftMemory({
              draft: {
                ...parsed,
                bodyHtml: bodyHtml ?? parsed.bodyHtml,
                bodyText: bodyText ?? parsed.bodyText,
              },
              draftId: draft.id,
              mailboxId: input.mailboxId,
              userId: context.userId,
            })
        );
        return {
          ...parsed,
          attachments: parsed.attachments.map((asset) => ({
            gmailAttachmentId: asset.attachmentId,
            id: crypto.randomUUID(),
            isInline: false as const,
            mimeType: asset.mimeType,
            name: asset.fileName,
            size: asset.size,
            sourceMessageId: draft.message?.id,
          })),
          baseRevision: draft.message.id,
          bodyHtml: snippetSource?.bodyHtml ?? bodyHtml ?? parsed.bodyHtml,
          bodyText: snippetSource?.bodyText ?? bodyText ?? parsed.bodyText,
          draftId: draft.id,
          senderAddress: undefined,
          ...(followUpReminder === undefined ? {} : { followUpReminder }),
          inlineImages: parsed.inlineImages.map((asset) => ({
            contentId: asset.contentId,
            gmailAttachmentId: asset.attachmentId,
            id: crypto.randomUUID(),
            isInline: true as const,
            mimeType: asset.mimeType,
            name: asset.fileName,
            size: asset.size,
            sourceMessageId: draft.message?.id,
          })),
          lastSavedAt: Number(draft.message.internalDate) || undefined,
          recipientsUnavailable,
          replyContext:
            parsed.draftAnchor?.seededBy !== "forward" && parsed.inReplyTo
              ? parsed.replyContext
              : null,
        };
      },
      { kind: "read" }
    );
  },
  getInlineAttachments: async ({
    context,
    input,
  }: {
    context: MailRequestContext;
    input: MailInputs["getInlineAttachments"];
  }) => {
    if (isOrganizationApiMailboxId(input.mailboxId)) {
      return await getOrganizationApiInlineAttachments({
        attachmentIds: input.attachments.map(
          ({ attachmentId }) => attachmentId
        ),
        mailboxId: input.mailboxId,
        messageId: input.messageId,
        userId: context.userId,
      });
    }
    const selectedMailbox = await assertAccessibleMailbox({
      mailboxId: input.mailboxId,
      userId: context.userId,
    });
    if (selectedMailbox.provider === "managed") {
      return await getManagedMessageAttachments({
        attachmentIds: input.attachments.map(
          ({ attachmentId }) => attachmentId
        ),
        mailboxId: input.mailboxId,
        messageId: input.messageId,
        userId: context.userId,
      });
    }
    return await callGmail(
      context,
      input.mailboxId,
      async (accessToken, signal) => {
        const files: Awaited<ReturnType<typeof getGmailAttachmentFile>>[] = [];
        for (let offset = 0; offset < input.attachments.length; offset += 4) {
          const batch = await Promise.all(
            input.attachments
              .slice(offset, offset + 4)
              .map(async (attachment) => {
                try {
                  return [
                    await getGmailAttachmentFile(
                      accessToken,
                      { ...attachment, messageId: input.messageId },
                      signal
                    ),
                  ];
                } catch (error) {
                  if (isGmailServiceError(error) && error.status === 404) {
                    return [];
                  }
                  throw error;
                }
              })
          );
          files.push(...batch.flat());
        }
        return files;
      },
      { kind: "read" }
    );
  },
  getMessageDelivery: async ({
    context,
    input,
  }: {
    context: MailRequestContext;
    input: MailInputs["getMessageDelivery"];
  }) => {
    if (isOrganizationApiMailboxId(input.mailboxId)) {
      return await getOrganizationApiMailDelivery({
        ...input,
        userId: context.userId,
      });
    }

    const selectedMailbox = await assertAccessibleMailbox({
      mailboxId: input.mailboxId,
      userId: context.userId,
    });
    if (selectedMailbox.provider !== "managed") {
      return await getGmailMessageDelivery(input);
    }
    return await getManagedMessageDelivery({
      ...input,
      userId: context.userId,
    });
  },
  getMessageInspector: async ({
    context,
    input,
  }: {
    context: MailRequestContext;
    input: MailInputs["getMessageInspector"];
  }) => {
    if (isOrganizationApiMailboxId(input.mailboxId)) {
      return await getOrganizationApiMailInspector({
        ...input,
        userId: context.userId,
      });
    }

    const selectedMailbox = await assertAccessibleMailbox({
      mailboxId: input.mailboxId,
      userId: context.userId,
    });
    await withMailboxReadEffects(input.mailboxId, async () => {
      await queueMailboxMessageMemory({
        mailboxId: input.mailboxId,
        messageIds: [input.messageId],
        userId: context.userId,
      });
    });
    if (selectedMailbox.provider === "managed") {
      return await getManagedMessageInspector({
        ...input,
        userId: context.userId,
      });
    }

    return await callGmail(
      context,
      input.mailboxId,
      async (accessToken, signal) =>
        await getMessageInspector(accessToken, input.messageId, signal),
      { kind: "read" }
    );
  },
  getThread: async ({
    context,
    input,
    reader,
  }: {
    context: MailRequestContext;
    input: MailInputs["getThread"];
    reader?:
      | { kind: "assistant"; messageLimit: number }
      | { kind: "management" };
  }) => {
    if (isOrganizationApiMailboxId(input.mailboxId)) {
      return await getOrganizationApiMailThread({
        ...input,
        userId: context.userId,
      });
    }

    const selectedMailbox = await assertAccessibleMailbox({
      mailboxId: input.mailboxId,
      userId: context.userId,
    });
    const snapshots: CapturedMailSnapshot[] = [];
    const thread =
      selectedMailbox.provider === "managed"
        ? await getManagedThread({ ...input, userId: context.userId })
        : await callGmail(
            context,
            input.mailboxId,
            async (accessToken, signal) =>
              await getThreadWithDetails(
                accessToken,
                input.threadId,
                signal,
                input.prefetch === true
                  ? undefined
                  : (snapshot) => {
                      snapshots.push(snapshot);
                    }
              ),
            { kind: "read" }
          ).catch((error: unknown) => {
            if (
              (isGmailServiceError(error) && error.status === 404) ||
              (error instanceof GmailApiError &&
                error.status === 400 &&
                error.message === "Invalid id value")
            ) {
              throw new ORPCError("NOT_FOUND", {
                message: "Message thread not found.",
              });
            }
            throw error;
          });
    const result =
      selectedMailbox.provider === "managed"
        ? thread
        : {
            ...thread,
            messages: await hydrateGmailMessageMetadata(
              input.mailboxId,
              thread.messages,
              context.resHeaders
            ),
          };
    if (input.prefetch === true) {
      return result;
    }
    const capture = (async () => {
      try {
        await withRequestDatabaseClient(
          async () => {
            await withMailboxReadEffects(input.mailboxId, async () => {
              const failures: unknown[] = [];
              for (const snapshot of snapshots) {
                try {
                  await writeGmailCapturedMessage({
                    mailboxId: input.mailboxId,
                    snapshot,
                    source: "on_demand",
                  });
                } catch (error) {
                  failures.push(error);
                }
              }
              const messagesToLearn =
                reader?.kind === "assistant"
                  ? thread.messages.slice(-reader.messageLimit)
                  : thread.messages;
              const memoryMessages =
                reader?.kind === "management" ? [] : messagesToLearn;
              for (
                let offset = 0;
                offset < memoryMessages.length;
                offset += 4
              ) {
                const outcomes = await Promise.allSettled(
                  memoryMessages.slice(offset, offset + 4).map(
                    async (message) =>
                      await captureMailboxMessageMemory({
                        actorUserId: context.userId,
                        mailboxId: input.mailboxId,
                        message,
                        source:
                          reader?.kind === "assistant" ? "ai_read" : "open",
                      })
                  )
                );
                for (const outcome of outcomes) {
                  if (outcome.status === "rejected") {
                    failures.push(outcome.reason);
                  }
                }
              }
              if (
                reader === undefined &&
                selectedMailbox.provider !== "managed"
              ) {
                try {
                  await processPendingMailImportance({
                    limit: 4,
                    mailboxId: input.mailboxId,
                  });
                } catch (error) {
                  failures.push(error);
                }
              }
              if (failures.length > 0) {
                throw new AggregateError(failures, "Thread capture failed.");
              }
            });
          },
          { independent: context.scheduleBackgroundTask !== undefined }
        );
      } catch (error) {
        if (reader === undefined && !context.scheduleBackgroundTask) {
          throw error;
        }
        reportError(error, { operation: "mail:capture-open-thread" });
      }
    })();
    if (context.scheduleBackgroundTask) {
      context.scheduleBackgroundTask(capture);
    } else {
      await capture;
    }
    const messages = await attachMailSnoozeStates({
      mailboxId: input.mailboxId,
      messages: result.messages,
      userId: context.userId,
    });
    return { ...result, messages, snooze: messages[0]?.snooze };
  },
  listConversationRows: async ({
    context,
    input,
  }: {
    context: MailRequestContext;
    input: MailInputs["listConversationRows"];
  }): Promise<ListConversationRowsResult> => {
    const { mailboxId } = input;
    const { userId } = context;
    if (isOrganizationApiMailboxId(mailboxId)) {
      const organizationId = parseOrganizationApiMailboxId(mailboxId);
      if (organizationId === null || organizationId.length === 0) {
        throw new ORPCError("NOT_FOUND", { message: "API mailbox not found." });
      }
      await assertUserOrganizationMember({
        organizationId,
        resource: "mailbox",
        userId,
      });
      throw new ORPCError("BAD_REQUEST", {
        message: "Conversation refresh is unavailable for this mailbox.",
      });
    }
    const threadIds: string[] = [];
    const seen = new Set<string>();
    const preferredAnchorIds = new Map<string, string>();
    for (const { anchorMessageId, threadId } of input.conversations) {
      if (!seen.has(threadId)) {
        seen.add(threadId);
        threadIds.push(threadId);
      }
      if (anchorMessageId !== undefined && !preferredAnchorIds.has(threadId)) {
        preferredAnchorIds.set(threadId, anchorMessageId);
      }
    }
    const { provider } = await assertAccessibleMailbox({ mailboxId, userId });
    const messages =
      provider === "managed"
        ? await listManagedConversationRows({
            mailboxId,
            preferredAnchorIds,
            threadIds,
            userId,
          })
        : await hydrateGmailMessageMetadata(
            mailboxId,
            await callGmail(
              context,
              mailboxId,
              async (accessToken, signal) =>
                await getGmailThreadListRows(accessToken, threadIds, {
                  preferredAnchorIds,
                  signal,
                }),
              { kind: "read" }
            ),
            context.resHeaders
          );
    const rows = await attachMailSnoozeStates({ mailboxId, messages, userId });
    const rowsByThreadId = new Map(rows.map((row) => [row.threadId, row]));
    return {
      conversations: threadIds.map((threadId) => ({
        row: rowsByThreadId.get(threadId) ?? null,
        threadId,
      })),
    };
  },
  listMailboxRowIds: async ({
    context,
    input,
  }: {
    context: MailRequestContext;
    input: MailInputs["listMailboxRowIds"];
  }) => {
    const { category, mailboxId } = input;
    if (
      !isOrganizationApiMailboxId(mailboxId) &&
      category !== "important" &&
      category !== "later"
    ) {
      const mailbox = await assertAccessibleMailbox({
        mailboxId,
        userId: context.userId,
      });
      if (mailbox.provider === "gmail") {
        const page = await callGmail(
          context,
          mailboxId,
          async (accessToken, signal) =>
            await listGmailMailboxRowIds(accessToken, {
              ...input,
              mailbox: category,
              signal,
            }),
          { kind: "read" }
        );
        if (category !== "done") {
          return page;
        }
        const visible = await filterMailSnoozeVisibility({
          category,
          mailboxId,
          threadIds: page.ids,
          userId: context.userId,
        });
        return { ...page, ids: [...visible] };
      }
    }

    const page: ListMessagesPageResult =
      await queriesMailOperations.listThreads({ context, input });
    return {
      ids: page.messages.map((message) =>
        category === "drafts"
          ? (message.draftId ?? message.id)
          : message.threadId
      ),
      nextPageToken: page.nextPageToken,
    };
  },
  listMessageDeliveryStatuses: async ({
    context,
    input,
  }: {
    context: MailRequestContext;
    input: MailInputs["listMessageDeliveryStatuses"];
  }) => {
    if (isOrganizationApiMailboxId(input.mailboxId)) {
      return await listOrganizationApiMailDeliveryStatuses({
        ...input,
        userId: context.userId,
      });
    }

    const selectedMailbox = await assertAccessibleMailbox({
      mailboxId: input.mailboxId,
      userId: context.userId,
    });
    if (selectedMailbox.provider !== "managed") {
      return {};
    }
    return await listManagedMessageDeliveryStatuses({
      ...input,
      userId: context.userId,
    });
  },
  listThreads: async ({
    context,
    input,
    managedProjection,
    receivedAfter,
  }: {
    context: MailRequestContext;
    input: MailInputs["listThreads"];
    managedProjection?: "summary";
    receivedAfter?: Date;
  }) => {
    // Kept out of the zod schema: refined object schemas break .omit() callers
    // such as the chat mail tools, and this funnel sees every caller anyway.
    if (input.correspondentEmail !== undefined && input.scope !== "all_mail") {
      throw new ORPCError("BAD_REQUEST", {
        message: "Correspondent history requires all mail.",
      });
    }
    if (isOrganizationApiMailboxId(input.mailboxId)) {
      if (input.scope === "all_mail") {
        throw new ORPCError("BAD_REQUEST", {
          message: "All mail history is unavailable for this mailbox.",
        });
      }
      return await listOrganizationApiMailMessages({
        ...input,
        userId: context.userId,
      });
    }

    const selectedMailbox = await assertAccessibleMailbox({
      includeChangeVersion: true,
      mailboxId: input.mailboxId,
      userId: context.userId,
    });
    const searchesAllFolders = input.category === "all";
    const category =
      input.scope === "all_mail" || input.category === "all"
        ? undefined
        : input.category;
    const searchIssue = getMailSearchIssue(
      input.query ?? "",
      [selectedMailbox.provider],
      category
    );
    if (searchIssue !== null) {
      throw new ORPCError("BAD_REQUEST", { message: searchIssue });
    }
    if (selectedMailbox.provider === "managed") {
      const cursor = {
        changeVersion: String(selectedMailbox.mailChangeVersion ?? 0n),
        historyId: String(selectedMailbox.contentRevision),
      };
      if (category === "later" && !input.query?.trim()) {
        return {
          ...(await listLaterMessages({
            ...input,
            contentRevision: selectedMailbox.contentRevision,
            context,
            provider: "managed",
          })),
          ...cursor,
        };
      }

      let { pageToken } = input;
      let pagesScanned = 0;
      while (true) {
        context.signal?.throwIfAborted();
        const page = await listManagedMessages({
          ...input,
          pageToken,
          projection: managedProjection,
          receivedAfter,
          userId: context.userId,
        });
        if (category === undefined) {
          return {
            ...page,
            ...cursor,
            messages: searchesAllFolders
              ? await attachMailSnoozeStates({
                  mailboxId: input.mailboxId,
                  messages: page.messages,
                  userId: context.userId,
                })
              : page.messages,
          };
        }
        const messages = await projectManagedMailboxRows({
          category,
          mailboxId: input.mailboxId,
          messages: page.messages,
          organizationId: selectedMailbox.organizationId,
          userId: context.userId,
        });
        pagesScanned += 1;
        if (
          messages.length > 0 ||
          page.nextPageToken === undefined ||
          pagesScanned >= MAX_VISIBILITY_SCAN_PAGES
        ) {
          return { ...page, ...cursor, messages };
        }
        pageToken = page.nextPageToken;
      }
    }
    if (category === "later" && !input.query?.trim()) {
      return await listLaterMessages({
        ...input,
        contentRevision: selectedMailbox.contentRevision,
        context,
        provider: "gmail",
      });
    }

    if (category === "important") {
      const searchExpression = parseCapturedImportanceSearch(input.query);
      const pending: MailSearchExpression[] = searchExpression
        ? [searchExpression]
        : [];
      const labelFilters: MailSearchFilter[] = [];
      while (pending.length > 0) {
        const expression = pending.pop();
        if (
          expression?.type === "filter" &&
          expression.filter.type === "label"
        ) {
          labelFilters.push(expression.filter);
        } else if (expression?.type === "and" || expression?.type === "or") {
          pending.push(expression.left, expression.right);
        } else if (expression?.type === "not") {
          pending.push(expression.operand);
        }
      }
      if (labelFilters.length > 0) {
        const labels = await callGmail(
          context,
          input.mailboxId,
          async (accessToken, signal) => await listLabels(accessToken, signal),
          { kind: "read" }
        );
        const labelIdsByName = new Map(
          labels.map((label) => [label.name.toLocaleLowerCase(), label.id])
        );
        for (const filter of labelFilters) {
          filter.value =
            labels.find((label) => label.id === filter.value)?.id ??
            labelIdsByName.get(filter.value.toLocaleLowerCase()) ??
            filter.value;
        }
      }
      const page = await listCapturedImportantMessages({
        ...input,
        searchExpression,
      });
      return {
        ...page,
        changeVersion: String(selectedMailbox.mailChangeVersion),
        historyId: `app:${selectedMailbox.contentRevision}`,
        messages: await attachMailSnoozeStates({
          mailboxId: input.mailboxId,
          messages: await hydrateUnsubscribeStatus(
            input.mailboxId,
            page.messages
          ),
          userId: context.userId,
        }),
      };
    }
    if (category === "later") {
      const visibleSnoozeCount = await countVisibleMailSnoozes({
        mailboxId: input.mailboxId,
        userId: context.userId,
      });
      if (visibleSnoozeCount === 0) {
        return { messages: [] };
      }
    }
    let { pageToken } = input;
    let pagesScanned = 0;
    while (true) {
      context.signal?.throwIfAborted();
      const currentPageToken = pageToken;
      const page = await callGmail(
        context,
        input.mailboxId,
        async (accessToken, signal) =>
          category === "drafts"
            ? await listDraftsWithDetails(accessToken, {
                maxResults: input.maxResults,
                pageToken: currentPageToken,
                query: input.query?.trim() || undefined,
                signal,
              })
            : await listMessagesWithDetails(accessToken, {
                correspondentEmail: input.correspondentEmail,
                excludeProtected:
                  input.scope === "all_mail" || searchesAllFolders,
                includeDrafts: searchesAllFolders && input.scope !== "all_mail",
                mailbox: category,
                maxResults: input.maxResults,
                pageToken: currentPageToken,
                query: input.query?.trim() || undefined,
                signal,
              }),
        { kind: "read" }
      );
      const messages = await projectSnoozableGmailRows({
        category,
        context,
        includeSnoozeState: searchesAllFolders,
        mailboxId: input.mailboxId,
        messages: page.messages,
      });
      pagesScanned += 1;
      if (
        category === undefined ||
        messages.length > 0 ||
        page.nextPageToken === undefined ||
        pagesScanned >= MAX_VISIBILITY_SCAN_PAGES
      ) {
        return {
          ...page,
          changeVersion:
            category === "later"
              ? undefined
              : String(selectedMailbox.mailChangeVersion),
          historyId: page.historyId
            ? `gmail:${page.historyId}:${selectedMailbox.contentRevision}`
            : undefined,
          messages,
        };
      }
      pageToken = page.nextPageToken;
    }
  },
  syncMailbox: async ({
    context,
    input,
  }: {
    context: MailRequestContext;
    input: MailInputs["syncMailbox"];
  }): Promise<MailboxSyncDelta> => {
    if (isOrganizationApiMailboxId(input.mailboxId)) {
      const organizationId = parseOrganizationApiMailboxId(input.mailboxId);
      if (organizationId === null || organizationId.length === 0) {
        throw new ORPCError("NOT_FOUND", {
          message: "API mailbox not found.",
        });
      }
      await assertUserOrganizationMember({
        organizationId,
        resource: "mailbox",
        userId: context.userId,
      });
      return {
        hasChanges: true,
        refreshFirstPage: true,
        removedMessageIds: [],
        requiresFullRefresh: true,
        updatedMessages: [],
      };
    }

    const selectedMailbox = await assertAccessibleMailbox({
      includeChangeVersion: input.startChangeVersion !== undefined,
      mailboxId: input.mailboxId,
      userId: context.userId,
    });
    if (selectedMailbox.provider === "managed") {
      return await replayManagedMailbox({
        contentRevision: selectedMailbox.contentRevision,
        headVersion: selectedMailbox.mailChangeVersion,
        input,
        organizationId: selectedMailbox.organizationId,
        userId: context.userId,
      });
    }

    const token = /^gmail:(?<provider>\d+):(?<revision>\d+)$/u.exec(
      input.startHistoryId
    );
    if (
      input.startChangeVersion !== undefined &&
      selectedMailbox.mailChangeVersion !== undefined
    ) {
      return await replayGmailMailbox({
        contentRevision: selectedMailbox.contentRevision,
        context,
        headVersion: selectedMailbox.mailChangeVersion,
        input,
        providerCursor: token?.groups,
        startChangeVersion: input.startChangeVersion,
      });
    }

    if (input.category === "important") {
      const historyId = `app:${selectedMailbox.contentRevision}`;
      const hasChanges = historyId !== input.startHistoryId;
      return {
        hasChanges,
        historyId,
        refreshFirstPage: hasChanges,
        removedMessageIds: [],
        requiresFullRefresh: hasChanges,
        updatedMessages: [],
      };
    }
    const appChanged =
      token?.groups?.revision !== String(selectedMailbox.contentRevision);
    if (token !== null && appChanged) {
      return {
        hasChanges: true,
        refreshFirstPage: true,
        removedMessageIds: [],
        requiresFullRefresh: true,
        updatedMessages: [],
      };
    }
    const delta = await callGmail(
      context,
      input.mailboxId,
      async (accessToken, signal) =>
        await getMailboxSyncDelta(accessToken, {
          mailbox: input.category,
          signal,
          startHistoryId: token?.groups?.provider ?? input.startHistoryId,
        }),
      { kind: "read" }
    );
    return {
      ...delta,
      hasChanges: delta.hasChanges || appChanged,
      historyId: delta.historyId
        ? `gmail:${delta.historyId}:${selectedMailbox.contentRevision}`
        : undefined,
      refreshFirstPage: delta.refreshFirstPage || appChanged,
      requiresFullRefresh: delta.requiresFullRefresh || appChanged,
      updatedMessages: await projectSnoozableGmailRows({
        category: input.category,
        context,
        mailboxId: input.mailboxId,
        messages: delta.updatedMessages,
      }),
    };
  },
};
