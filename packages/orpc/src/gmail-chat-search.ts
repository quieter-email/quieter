import type {
  GmailAttachmentResult,
  GmailLabelListResult,
  GmailMessageResult,
  GmailMessagesResult,
  GmailSearchResult,
  GmailSearchScope,
  GmailThreadResult,
  MailboxOverviewResult,
  ModifyMailBatchInput,
  ModifyMailBatchResult,
  ModifyMailResult,
} from "@quieter/ai/chat-agent";
import type { GmailMetadataChange } from "@quieter/gmail";
import {
  batchModifyMessages,
  getGmailMessageCount,
  getGmailProfile,
  getGmailTargetLabelState,
  getMessageAttachment,
  getMessageWithDetails,
  getThreadWithDetails,
  isGmailServiceError,
  listLabels,
  listMessagesForAgent,
  mutateGmailMessage,
  mutateGmailThread,
} from "@quieter/gmail";
import type { MailboxCategory } from "@quieter/mail/messages";
import { reportError } from "@quieter/observability";

import {
  captureMailboxMessageMemory,
  queueMailboxMessageMemory,
} from "./ai-memory-capture";
import { syncGmailLabels } from "./gmail-labels";
import {
  getAuthorizedGmailMailbox,
  markGmailMailboxNeedsReconnect,
  refreshAuthorizedGmailMailbox,
} from "./gmail-mailbox-access";
import { writeGmailCapturedMessage } from "./mail-capture";
import { learnAiMemoryFromMailAction } from "./mail/feedback";
import { supersedePendingMailPlacement } from "./mail/placement";
import { queriesMailOperations } from "./mail/queries";
import {
  countVisibleMailSnoozes,
  filterMailSnoozeVisibility,
} from "./snooze/queries";

const MAX_VISIBILITY_SCAN_PAGES = 5;

const isGmailAuthError = (error: unknown) =>
  isGmailServiceError(error) &&
  error.status === 401 &&
  ((!!error.googleReason && error.googleReason.toLowerCase() === "autherror") ||
    (!!error.googleStatus &&
      error.googleStatus.toUpperCase() === "UNAUTHENTICATED"));

const trimMessageBody = (
  bodyText: string | null | undefined,
  snippet: string | null | undefined
) => {
  if (bodyText) {
    return bodyText.trim();
  }

  if (snippet) {
    return snippet.trim();
  }

  return "";
};

type GmailChatRequest = {
  mailboxId: string;
  signal?: AbortSignal;
  userId: string;
};

const openAuthorizedGmailChatRequests = async (input: GmailChatRequest) => {
  const { accessToken, mailbox } = await getAuthorizedGmailMailbox({
    mailboxId: input.mailboxId,
    userId: input.userId,
  });
  let refresh: ReturnType<typeof refreshAuthorizedGmailMailbox> | undefined;
  let reconnect: ReturnType<typeof getAuthorizedGmailMailbox> | undefined;

  return async <T>(request: (token: string) => Promise<T>): Promise<T> => {
    if (refresh === undefined) {
      try {
        return await request(accessToken);
      } catch (error) {
        if (!isGmailAuthError(error)) {
          throw error;
        }
        refresh ??= refreshAuthorizedGmailMailbox(input, mailbox);
      }
    }

    const refreshed = await refresh;
    try {
      return await request(refreshed.accessToken);
    } catch (retryError) {
      if (isGmailAuthError(retryError)) {
        reconnect ??= (async () => {
          await markGmailMailboxNeedsReconnect(input, refreshed.mailbox);
          return await getAuthorizedGmailMailbox(input);
        })();
        const current = await reconnect;
        return await request(current.accessToken);
      }

      throw retryError;
    }
  };
};

export const runAuthorizedGmailChatRequest = async <T>(
  input: GmailChatRequest,
  request: (accessToken: string) => Promise<T>
) => await (await openAuthorizedGmailChatRequests(input))(request);

export const searchGmailForUser = async (
  input: GmailChatRequest & {
    category: MailboxCategory;
    maxResults: number;
    pageToken?: string;
    query: string;
    scope?: GmailSearchScope;
  }
): Promise<GmailSearchResult> => {
  if (input.category === "important" && input.scope !== "all_mail") {
    const result = await queriesMailOperations.listThreads({
      context: { signal: input.signal, userId: input.userId },
      input: {
        category: input.category,
        mailboxId: input.mailboxId,
        maxResults: input.maxResults,
        pageToken: input.pageToken,
        query: input.query,
      },
    });
    return {
      category: input.category,
      coverage: "Only saved messages in conversations classified as important.",
      fetchedAt: new Date().toISOString(),
      messages: result.messages.map((message) => ({
        date: message.date ?? message.internalDate,
        from: message.from,
        id: message.id,
        isUnread: message.isUnread,
        labelIds: message.labelIds,
        snippet: message.snippet,
        subject: message.subject,
        threadId: message.threadId,
      })),
      nextPageToken: result.nextPageToken,
      query: input.query,
      scope: input.scope,
      status: "success",
    };
  }
  return await runAuthorizedGmailChatRequest(input, async (accessToken) => {
    if (
      input.scope !== "all_mail" &&
      input.category === "later" &&
      (await countVisibleMailSnoozes({
        mailboxId: input.mailboxId,
        userId: input.userId,
      })) === 0
    ) {
      return {
        category: input.category,
        fetchedAt: new Date().toISOString(),
        messages: [],
        nextPageToken: undefined,
        query: input.query,
        resultSizeEstimate: 0,
        scope: input.scope,
        status: "success",
      };
    }
    let { pageToken } = input;
    let pagesScanned = 0;
    while (true) {
      const result = await listMessagesForAgent(accessToken, {
        mailbox: input.scope === "all_mail" ? undefined : input.category,
        maxResults: input.maxResults,
        pageToken,
        query: input.query,
        signal: input.signal,
      });
      let { messages } = result;
      pagesScanned += 1;
      if (
        input.scope !== "all_mail" &&
        (input.category === "done" || input.category === "later")
      ) {
        const visible = await filterMailSnoozeVisibility({
          category: input.category,
          mailboxId: input.mailboxId,
          messages,
          threadIds: messages.map((message) => message.threadId),
          userId: input.userId,
        });
        messages = messages.filter((message) => visible.has(message.threadId));
        if (
          messages.length === 0 &&
          result.nextPageToken &&
          pagesScanned < MAX_VISIBILITY_SCAN_PAGES
        ) {
          pageToken = result.nextPageToken;
          continue;
        }
      }

      return {
        category: input.category,
        fetchedAt: new Date().toISOString(),
        messages: messages.map((message) => ({
          date: message.date ?? message.internalDate,
          from: message.from,
          id: message.id,
          isUnread: message.isUnread,
          labelIds: message.labelIds,
          snippet: message.snippet,
          subject: message.subject,
          threadId: message.threadId,
        })),
        nextPageToken: result.nextPageToken,
        query: input.query,
        resultSizeEstimate: result.resultSizeEstimate,
        scope: input.scope,
        status: "success",
      };
    }
  });
};

const THREAD_MESSAGE_LIMIT = 12;
const THREAD_MESSAGE_BODY_LIMIT = 2000;
const MESSAGE_BODY_LIMIT = 8000;
const ATTACHMENT_CONTENT_LIMIT = 50_000;
const ATTACHMENT_SIZE_LIMIT = 1_000_000;
const TEXT_ATTACHMENT_EXTENSIONS = new Set([
  "csv",
  "ics",
  "json",
  "log",
  "md",
  "srt",
  "text",
  "txt",
  "vtt",
  "xml",
  "yaml",
  "yml",
]);
const GMAIL_STARRED_LABEL = "STARRED";
const GMAIL_NON_SPAM_TRASH_UNREAD_QUERY = "is:unread -in:spam -in:trash";

const getUnreadOverviewQuery = (category: MailboxCategory) =>
  category === "spam" || category === "trash"
    ? "is:unread"
    : GMAIL_NON_SPAM_TRASH_UNREAD_QUERY;

export const readGmailThreadForUser = async (
  input: GmailChatRequest & { category: MailboxCategory; threadId: string }
): Promise<GmailThreadResult> =>
  await runAuthorizedGmailChatRequest(input, async (accessToken) => {
    const thread = await getThreadWithDetails(
      accessToken,
      input.threadId,
      input.signal,
      async (snapshot) => {
        await writeGmailCapturedMessage({
          mailboxId: input.mailboxId,
          snapshot,
          source: "on_demand",
        });
      }
    );
    const includedMessages = thread.messages.slice(-THREAD_MESSAGE_LIMIT);
    await Promise.all(
      includedMessages.map(
        async (message) =>
          await captureMailboxMessageMemory({
            actorUserId: input.userId,
            mailboxId: input.mailboxId,
            message,
            source: "ai_read",
          })
      )
    );

    return {
      category: input.category,
      fetchedAt: new Date().toISOString(),
      messages: includedMessages.map((message) => {
        const body = trimMessageBody(message.bodyText, message.snippet);

        return {
          attachmentCount: message.attachments?.length ?? 0,
          body: body.slice(0, THREAD_MESSAGE_BODY_LIMIT),
          bodyTruncated: body.length > THREAD_MESSAGE_BODY_LIMIT,
          date: message.date ?? message.internalDate,
          from: message.from,
          id: message.id,
          isUnread: message.isUnread,
          snippet: message.snippet,
          to: message.to,
        };
      }),
      omittedMessageCount: Math.max(
        0,
        thread.messages.length - includedMessages.length
      ),
      snippet: thread.snippet,
      status: "success",
      subject: thread.subject,
      threadId: thread.threadId,
    };
  });

export const readGmailMessageForUser = async (
  input: GmailChatRequest & { category: MailboxCategory; messageId: string }
): Promise<GmailMessageResult> =>
  await runAuthorizedGmailChatRequest(input, async (accessToken) => {
    const message = await getMessageWithDetails(
      accessToken,
      input.messageId,
      input.signal
    );
    await captureMailboxMessageMemory({
      actorUserId: input.userId,
      mailboxId: input.mailboxId,
      message,
      source: "ai_read",
    });
    const body = trimMessageBody(message.bodyText, message.snippet);

    return {
      attachmentCount: message.attachments?.length ?? 0,
      attachments: message.attachments ?? [],
      body: body.slice(0, MESSAGE_BODY_LIMIT),
      bodyTruncated: body.length > MESSAGE_BODY_LIMIT,
      category: input.category,
      date: message.date ?? message.internalDate,
      fetchedAt: new Date().toISOString(),
      from: message.from,
      id: message.id,
      isUnread: message.isUnread,
      labelIds: message.labelIds,
      snippet: message.snippet,
      status: "success",
      subject: message.subject,
      threadId: message.threadId,
      to: message.to,
    };
  });

export const readGmailMessagesForUser = async (
  input: GmailChatRequest & { category: MailboxCategory; messageIds: string[] }
): Promise<GmailMessagesResult> =>
  await runAuthorizedGmailChatRequest(input, async (accessToken) => {
    const fetchedAt = new Date().toISOString();
    const results = await Promise.allSettled(
      input.messageIds.map(async (messageId) => {
        const message = await getMessageWithDetails(
          accessToken,
          messageId,
          input.signal
        );
        await captureMailboxMessageMemory({
          actorUserId: input.userId,
          mailboxId: input.mailboxId,
          message,
          source: "ai_read",
        });
        const body = trimMessageBody(message.bodyText, message.snippet);

        return {
          attachmentCount: message.attachments?.length ?? 0,
          attachments: message.attachments ?? [],
          body: body.slice(0, MESSAGE_BODY_LIMIT),
          bodyTruncated: body.length > MESSAGE_BODY_LIMIT,
          category: input.category,
          date: message.date ?? message.internalDate,
          fetchedAt,
          from: message.from,
          id: message.id,
          isUnread: message.isUnread,
          labelIds: message.labelIds,
          snippet: message.snippet,
          status: "success" as const,
          subject: message.subject,
          threadId: message.threadId,
          to: message.to,
        };
      })
    );

    return {
      failed: results.flatMap((result, index) =>
        result.status === "rejected"
          ? [
              {
                error:
                  result.reason instanceof Error
                    ? result.reason.message
                    : "Could not read this message.",
                messageId: input.messageIds[index],
              },
            ]
          : []
      ),
      fetchedAt,
      messages: results.flatMap((result) =>
        result.status === "fulfilled" ? [result.value] : []
      ),
      status: "success",
    };
  });

export const readGmailAttachmentForUser = async (
  input: GmailChatRequest & {
    attachmentId: string;
    category: MailboxCategory;
    messageId: string;
  }
): Promise<GmailAttachmentResult> =>
  await runAuthorizedGmailChatRequest(input, async (accessToken) => {
    const message = await getMessageWithDetails(
      accessToken,
      input.messageId,
      input.signal
    );
    await captureMailboxMessageMemory({
      actorUserId: input.userId,
      mailboxId: input.mailboxId,
      message,
      source: "ai_read",
    });
    const metadata = message.attachments?.find(
      (attachment) => attachment.attachmentId === input.attachmentId
    );

    if (!metadata) {
      throw new Error("The attachment was not found on this message.");
    }

    if (metadata.size > ATTACHMENT_SIZE_LIMIT) {
      throw new Error("This attachment is too large to read in chat.");
    }

    const extension = metadata.fileName.split(".").at(-1)?.toLowerCase() ?? "";
    if (
      !metadata.mimeType.startsWith("text/") &&
      !["application/json", "application/xml", "application/yaml"].includes(
        metadata.mimeType
      ) &&
      !TEXT_ATTACHMENT_EXTENSIONS.has(extension)
    ) {
      throw new Error("This attachment type cannot be read as text in chat.");
    }

    const attachment = await getMessageAttachment(
      accessToken,
      input.messageId,
      input.attachmentId,
      input.signal
    );
    if (!attachment.data) {
      throw new Error("The attachment did not contain readable data.");
    }

    const base64 = attachment.data.replaceAll("-", "+").replaceAll("_", "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const binary = atob(padded);
    const bytes = Uint8Array.from(
      binary,
      (character) => character.codePointAt(0) ?? 0
    );
    const content = new TextDecoder().decode(bytes).replaceAll("\0", "");

    return {
      attachmentId: input.attachmentId,
      content: content.slice(0, ATTACHMENT_CONTENT_LIMIT),
      contentTruncated: content.length > ATTACHMENT_CONTENT_LIMIT,
      fetchedAt: new Date().toISOString(),
      fileName: metadata.fileName,
      messageId: input.messageId,
      mimeType: metadata.mimeType,
      size: metadata.size,
      status: "success",
    };
  });

export const listGmailLabelsForUser = async (
  input: GmailChatRequest & { category: MailboxCategory }
): Promise<GmailLabelListResult> =>
  await runAuthorizedGmailChatRequest(input, async (accessToken) => {
    const labels = await syncGmailLabels(
      input.mailboxId,
      async (signal) => await listLabels(accessToken, signal),
      input.signal
    );

    return {
      category: input.category,
      fetchedAt: new Date().toISOString(),
      labels: labels.map((label) => ({
        description: label.description,
        id: label.id,
        inclusionCriteria: label.inclusionCriteria,
        name: label.name,
        type: label.type === "user" ? "user" : "system",
      })),
      status: "success",
    };
  });

const gmailChatMailChanges = {
  mark_read: { removeLabelIds: ["UNREAD"] },
  mark_unread: { addLabelIds: ["UNREAD"] },
  star: { addLabelIds: [GMAIL_STARRED_LABEL] },
  trash: "trash",
  unstar: { removeLabelIds: [GMAIL_STARRED_LABEL] },
  untrash: "untrash",
} satisfies Record<ModifyMailResult["action"], GmailMetadataChange>;

type GmailChatMutationReceipt = Awaited<
  ReturnType<typeof mutateGmailMessage | typeof mutateGmailThread>
>;
type GmailChatTarget = Parameters<typeof getGmailTargetLabelState>[1] & {
  change: GmailMetadataChange;
};

const confirmsGmailChange = (labels: string[], change: GmailMetadataChange) => {
  if (typeof change === "string") {
    return labels.includes("TRASH") === (change === "trash");
  }
  return (
    (change.addLabelIds?.every((label) => labels.includes(label)) ?? true) &&
    (change.removeLabelIds?.every((label) => !labels.includes(label)) ?? true)
  );
};

const verifyGmailChatTarget = async (
  run: Awaited<ReturnType<typeof openAuthorizedGmailChatRequests>>,
  input: GmailChatTarget,
  receipt?: GmailChatMutationReceipt
) => {
  const { change, id, signal } = input;
  if (receipt !== undefined) {
    const target = "threadId" in receipt ? receipt.threadId : receipt.id;
    const messages = "messages" in receipt ? receipt.messages : [receipt];
    if (
      target === id &&
      messages.length > 0 &&
      messages.every(
        (message) =>
          message.labelIds !== undefined &&
          confirmsGmailChange(message.labelIds, change)
      )
    ) {
      return messages.map((message) => message.id);
    }
  }
  try {
    const observed = await run(async (accessToken) => {
      signal?.throwIfAborted();
      return await getGmailTargetLabelState(accessToken, input);
    });
    return observed.id === id &&
      observed.messages.every((message) =>
        confirmsGmailChange(message.labelIds, change)
      )
      ? observed.messages.map((message) => message.id)
      : [];
  } catch (error) {
    if (
      signal?.aborted !== true &&
      !(isGmailServiceError(error) && error.status === 404)
    ) {
      reportError(error, { operation: "mailbox-tool:verify mail action" });
    }
    return [];
  }
};

const UNCONFIRMED_MAIL_CHANGE =
  "The mail change could not be confirmed. Check the affected mail before trying again.";

const recordGmailChatAction = async (
  input: GmailChatRequest & { action: ModifyMailResult["action"] },
  messageIds: string[]
) => {
  const { action, mailboxId, userId } = input;
  try {
    await queueMailboxMessageMemory({ mailboxId, messageIds, userId });
    await learnAiMemoryFromMailAction({
      action,
      mailboxId,
      messageIds,
      targetCount: messageIds.length,
      userId,
    });
  } catch (error) {
    reportError(error, { operation: "mailbox-tool:record mail action" });
  }
};

export const modifyMailForUser = async (
  input: GmailChatRequest & {
    action: ModifyMailResult["action"];
    category: MailboxCategory;
    id: string;
    target: ModifyMailResult["target"];
  }
): Promise<ModifyMailResult> => {
  const { action, category, id, signal, target } = input;
  const change = gmailChatMailChanges[action];
  if (action === "trash" || action === "untrash") {
    await supersedePendingMailPlacement({
      context: { signal, userId: input.userId },
      mailboxId: input.mailboxId,
      retireSnoozes: false,
      ...(target === "thread" ? { threadIds: [id] } : { messageId: id }),
    });
  }
  const run = await openAuthorizedGmailChatRequests(input);
  const mutate = target === "thread" ? mutateGmailThread : mutateGmailMessage;
  const receipt = await run(async (accessToken) => {
    signal?.throwIfAborted();
    return await mutate(accessToken, id, change, signal);
  });
  const messageIds = await verifyGmailChatTarget(
    run,
    { change, id, signal, target },
    receipt
  );
  if (messageIds.length === 0) {
    return {
      action,
      category,
      error: UNCONFIRMED_MAIL_CHANGE,
      id,
      status: "error",
      target,
    };
  }
  if (action === "trash" || action === "untrash") {
    await supersedePendingMailPlacement({
      context: { signal, userId: input.userId },
      mailboxId: input.mailboxId,
      matchHiddenMessageIdsOnly: action === "trash" && target === "message",
      retireSnoozes: true,
      ...(target === "thread" ? { threadIds: [id] } : { messageId: id }),
    });
  }
  await recordGmailChatAction(input, messageIds);
  return { action, category, id, status: "success", target };
};

const GMAIL_CHAT_BATCH_CONCURRENCY = 5;

export const modifyMailBatchForUser = async (
  input: GmailChatRequest & ModifyMailBatchInput & { category: MailboxCategory }
): Promise<ModifyMailBatchResult> => {
  const { action, category, signal, target } = input;
  signal?.throwIfAborted();
  const ids = [...new Set(input.ids)];
  if ((action === "trash" || action === "untrash") && ids.length > 0) {
    await supersedePendingMailPlacement({
      context: { signal, userId: input.userId },
      mailboxId: input.mailboxId,
      retireSnoozes: false,
      ...(target === "thread" ? { threadIds: ids } : { messageIds: ids }),
    });
  }
  const run = await openAuthorizedGmailChatRequests(input);
  const change = gmailChatMailChanges[action];
  const results: ModifyMailBatchResult["results"] = [];
  const appliedMessageIds: string[] = [];
  let failure: unknown;

  if (target === "message" && typeof change !== "string") {
    signal?.throwIfAborted();
    let attempted = false;
    try {
      await run(async (accessToken) => {
        signal?.throwIfAborted();
        attempted = true;
        await batchModifyMessages(accessToken, ids, change, signal);
      });
      for (
        let offset = 0;
        offset < ids.length;
        offset += GMAIL_CHAT_BATCH_CONCURRENCY
      ) {
        if (signal?.aborted === true) {
          break;
        }
        const outcomes = await Promise.all(
          ids
            .slice(offset, offset + GMAIL_CHAT_BATCH_CONCURRENCY)
            .map(async (id) => ({
              id,
              messageIds: await verifyGmailChatTarget(run, {
                change,
                id,
                signal,
                target,
              }),
            }))
        );
        for (const { id, messageIds } of outcomes) {
          results.push({
            id,
            status: messageIds.length > 0 ? "success" : "error",
          });
          appliedMessageIds.push(...messageIds);
        }
      }
    } catch (error) {
      failure = error;
    }
    results.push(
      ...ids.slice(results.length).map((id) => ({
        id,
        status: attempted ? ("error" as const) : ("not_attempted" as const),
      }))
    );
  } else {
    const mutate = target === "thread" ? mutateGmailThread : mutateGmailMessage;
    for (
      let offset = 0;
      offset < ids.length;
      offset += GMAIL_CHAT_BATCH_CONCURRENCY
    ) {
      if (signal?.aborted === true || failure !== undefined) {
        break;
      }
      const group = ids.slice(offset, offset + GMAIL_CHAT_BATCH_CONCURRENCY);
      const outcomes = await Promise.all(
        group.map(async (id) => {
          let attempted = false;
          try {
            const receipt = await run(async (accessToken) => {
              signal?.throwIfAborted();
              attempted = true;
              return await mutate(accessToken, id, change, signal);
            });
            const messageIds = await verifyGmailChatTarget(
              run,
              { change, id, signal, target },
              receipt
            );
            return messageIds.length > 0
              ? { id, messageIds, status: "success" as const }
              : {
                  error: new Error(UNCONFIRMED_MAIL_CHANGE),
                  id,
                  status: "error" as const,
                };
          } catch (error) {
            return {
              error,
              id,
              status: attempted
                ? ("error" as const)
                : ("not_attempted" as const),
            };
          }
        })
      );
      for (const outcome of outcomes) {
        results.push({ id: outcome.id, status: outcome.status });
        if (outcome.status === "success") {
          appliedMessageIds.push(...outcome.messageIds);
        } else if (
          !(isGmailServiceError(outcome.error) && outcome.error.status === 404)
        ) {
          failure ??=
            outcome.error ??
            new Error("The mail action could not be confirmed.");
        }
      }
    }
    results.push(
      ...ids.slice(results.length).map((id) => ({
        id,
        status: "not_attempted" as const,
      }))
    );
  }
  if (failure !== undefined && signal?.aborted !== true) {
    reportError(failure, { operation: "mailbox-tool:batch mail action" });
  }
  if (appliedMessageIds.length > 0) {
    if (action === "trash" || action === "untrash") {
      const succeededIds = results.flatMap((result) =>
        result.status === "success" ? [result.id] : []
      );
      if (succeededIds.length > 0) {
        await supersedePendingMailPlacement({
          context: { signal, userId: input.userId },
          mailboxId: input.mailboxId,
          matchHiddenMessageIdsOnly: action === "trash" && target === "message",
          retireSnoozes: true,
          ...(target === "thread"
            ? { threadIds: succeededIds }
            : { messageIds: succeededIds }),
        });
      }
    }
    await recordGmailChatAction(input, [...new Set(appliedMessageIds)]);
  }
  return {
    action,
    category,
    results,
    status: results.every((result) => result.status === "success")
      ? "success"
      : "error",
    target,
  };
};

export const getMailboxOverviewForUser = async (
  input: GmailChatRequest & { category: MailboxCategory }
): Promise<MailboxOverviewResult> =>
  await runAuthorizedGmailChatRequest(input, async (accessToken) => {
    if (input.category === "later") {
      const [profile, categoryMessages] = await Promise.all([
        getGmailProfile(accessToken, input.signal),
        countVisibleMailSnoozes({
          mailboxId: input.mailboxId,
          userId: input.userId,
        }),
      ]);
      return {
        ...(categoryMessages === 0
          ? { attachmentMessages: 0, starredMessages: 0, unreadMessages: 0 }
          : {}),
        category: input.category,
        categoryMessages,
        emailAddress: profile.emailAddress,
        fetchedAt: new Date().toISOString(),
        status: "success",
        totalMessages: profile.messagesTotal,
        totalThreads: profile.threadsTotal,
      };
    }
    const [
      profile,
      categoryMessages,
      unreadMessages,
      starredMessages,
      attachmentMessages,
    ] = await Promise.all([
      getGmailProfile(accessToken, input.signal),
      getGmailMessageCount(accessToken, {
        mailbox: input.category,
        signal: input.signal,
      }),
      getGmailMessageCount(accessToken, {
        accurateUpTo: 200,
        countBy: "threads",
        mailbox: input.category,
        query: getUnreadOverviewQuery(input.category),
        signal: input.signal,
      }),
      getGmailMessageCount(accessToken, {
        mailbox: input.category,
        query: "is:starred",
        signal: input.signal,
      }),
      getGmailMessageCount(accessToken, {
        mailbox: input.category,
        query: "has:attachment",
        signal: input.signal,
      }),
    ]);

    return {
      attachmentMessages,
      category: input.category,
      categoryMessages,
      emailAddress: profile.emailAddress,
      fetchedAt: new Date().toISOString(),
      starredMessages,
      status: "success",
      totalMessages: profile.messagesTotal,
      totalThreads: profile.threadsTotal,
      unreadMessages,
    };
  });
