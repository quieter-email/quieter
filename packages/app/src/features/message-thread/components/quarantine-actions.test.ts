import type { MailboxActions } from "@quieter/app/features/mailbox/components/mailbox-action-handlers";
import {
  captureListMessage,
  retainSelectedMessageInList,
} from "@quieter/app/features/mailbox/components/mailbox-workspace/retained-list-message";
import { createUnifiedInboxActions } from "@quieter/app/features/mailbox/components/unified-inbox-actions";
import { getMessageRowContextMenuTarget } from "@quieter/app/features/message-list/components/message-row";
import { createMailboxThreadMessageActionHandlers } from "@quieter/app/features/message-thread/components/message-action-handlers";
import { getMessageActionEntries } from "@quieter/app/features/message-thread/components/message-actions";
import { createDemoActions } from "@quieter/app/lib/demo-mail/actions";
import { toastError } from "@quieter/app/lib/error-toast";
import { buildThreadListEntries } from "@quieter/app/lib/gmail/thread-list";
import { isMessageExcludedFromMailbox } from "@quieter/app/lib/mail";
import type { MessageListItem } from "@quieter/app/lib/mail";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

vi.mock(import("@quieter/app/lib/error-toast"), () => ({
  toastError: vi.fn<typeof toastError>(),
}));

const createBaseActions = (
  overrides: Partial<MailboxActions> = {}
): MailboxActions => ({
  ...createDemoActions(
    {
      mailboxId: "mailbox-1",
      updateMessages: vi.fn<() => void>(),
      updateSnoozes: vi.fn<() => void>(),
    },
    async () => {
      await Promise.resolve();
    }
  ),
  ...overrides,
});

describe("quarantine actions on open conversations", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  test("closes the open conversation immediately and reports a later folder move failure", async () => {
    const spamDeferred = Promise.withResolvers<null>();
    const trashDeferred = Promise.withResolvers<null>();
    const onBackToList = vi.fn<() => void>();
    const markThreadAsSpam = vi.fn<MailboxActions["markThreadAsSpam"]>(
      async () => {
        await spamDeferred.promise;
      }
    );
    const moveThreadToTrash = vi.fn<MailboxActions["moveThreadToTrash"]>(
      async () => {
        await trashDeferred.promise;
      }
    );

    const handlers = createMailboxThreadMessageActionHandlers({
      activeMailbox: "inbox",
      mailboxActions: createBaseActions({
        markThreadAsSpam,
        moveThreadToTrash,
      }),
      onBackToList,
      supportsFolders: true,
    });

    const spamPromise = handlers.onMarkAsSpam?.("thread-1");
    expect(markThreadAsSpam).toHaveBeenCalledWith("thread-1");
    expect(onBackToList).toHaveBeenCalledOnce();
    spamDeferred.resolve(null);
    await spamPromise;
    expect(onBackToList).toHaveBeenCalledOnce();

    const trashPromise = handlers.onMoveToTrash?.("thread-1");
    expect(moveThreadToTrash).toHaveBeenCalledWith("thread-1", undefined);
    expect(onBackToList).toHaveBeenCalledTimes(2);
    const failure = new Error("Network failure");
    trashDeferred.reject(failure);
    await trashPromise;
    expect(onBackToList).toHaveBeenCalledTimes(2);
    expect(toastError).toHaveBeenCalledWith(failure, expect.anything());
  });

  test("closes on unspam or untrash only when leaving spam or trash views", async () => {
    const unspamDeferred = Promise.withResolvers<null>();
    const untrashDeferred = Promise.withResolvers<null>();
    const onBackFromSpam = vi.fn<() => void>();
    const onBackFromTrash = vi.fn<() => void>();
    const onBackFromInbox = vi.fn<() => void>();

    const spamHandlers = createMailboxThreadMessageActionHandlers({
      activeMailbox: "spam",
      mailboxActions: createBaseActions({
        unmarkThreadAsSpam: async () => {
          await unspamDeferred.promise;
        },
      }),
      onBackToList: onBackFromSpam,
      supportsFolders: true,
    });
    const spamPromise = spamHandlers.onUnmarkAsSpam?.("thread-1");
    expect(onBackFromSpam).toHaveBeenCalledOnce();
    unspamDeferred.resolve(null);
    await spamPromise;
    expect(onBackFromSpam).toHaveBeenCalledOnce();

    const trashHandlers = createMailboxThreadMessageActionHandlers({
      activeMailbox: "trash",
      mailboxActions: createBaseActions({
        untrashThread: async () => {
          await untrashDeferred.promise;
        },
      }),
      onBackToList: onBackFromTrash,
      supportsFolders: true,
    });
    const trashPromise = trashHandlers.onUntrash?.("thread-1");
    expect(onBackFromTrash).toHaveBeenCalledOnce();
    untrashDeferred.resolve(null);
    await trashPromise;
    expect(onBackFromTrash).toHaveBeenCalledOnce();

    const inboxHandlers = createMailboxThreadMessageActionHandlers({
      activeMailbox: "inbox",
      mailboxActions: createBaseActions(),
      onBackToList: onBackFromInbox,
      supportsFolders: true,
    });
    await inboxHandlers.onUnmarkAsSpam?.("thread-1");
    await inboxHandlers.onUntrash?.("thread-1");
    expect(onBackFromInbox).not.toHaveBeenCalled();
  });

  test("derives folder menu entries from live labels with trash precedence over spam", () => {
    const handlers = createMailboxThreadMessageActionHandlers({
      activeMailbox: "inbox",
      mailboxActions: createBaseActions(),
      supportsFolders: true,
    });
    const entryIds = (
      message: MessageListItem,
      threadLabelIds = message.labelIds ?? []
    ) =>
      getMessageActionEntries(
        {
          actions: handlers,
          mailbox: "inbox",
          mailboxId: "mailbox-1",
          message,
          reminderMenu: null,
          threadLabelIds,
        },
        { message: false, optimistic: false, thread: false }
      ).map((entry) => entry.id);

    const spamIds = entryIds({
      id: "msg-1",
      labelIds: ["SPAM"],
      threadId: "thread-1",
    });
    expect(spamIds).toContain("unmark-as-spam");
    expect(spamIds).toContain("move-to-trash");
    expect(spamIds).not.toContain("mark-as-spam");
    expect(spamIds).not.toContain("mark-done");
    expect(spamIds).not.toContain("return-to-inbox");

    const trashAndSpamIds = entryIds({
      id: "msg-1",
      labelIds: ["SPAM", "TRASH"],
      threadId: "thread-1",
    });
    expect(trashAndSpamIds).toContain("remove-from-trash");
    expect(trashAndSpamIds).not.toContain("unmark-as-spam");
    expect(trashAndSpamIds).not.toContain("move-to-trash");
    expect(trashAndSpamIds).not.toContain("mark-as-spam");

    const activeThreadWithDeletedSiblingIds = entryIds(
      {
        id: "msg-1",
        labelIds: ["INBOX"],
        threadId: "thread-1",
      },
      ["INBOX", "TRASH"]
    );
    expect(activeThreadWithDeletedSiblingIds).toContain("mark-as-spam");
    expect(activeThreadWithDeletedSiblingIds).toContain("move-to-trash");
    expect(activeThreadWithDeletedSiblingIds).toContain("mark-done");
    expect(activeThreadWithDeletedSiblingIds).not.toContain(
      "remove-from-trash"
    );
  });

  test("starts all mailbox groups before awaiting in unified bulk trash actions", async () => {
    const firstDeferred = Promise.withResolvers<null>();
    const secondStarted = vi.fn<() => void>();
    const firstMessage: MessageListItem = {
      id: "m1",
      labelIds: ["INBOX"],
      threadId: "t1",
    };
    const secondMessage: MessageListItem = {
      id: "m2",
      labelIds: ["INBOX"],
      threadId: "t2",
    };
    const [firstThread] = buildThreadListEntries([firstMessage]);
    const [secondThread] = buildThreadListEntries([secondMessage]);
    const uiFirstId = JSON.stringify(["mb-1", "t1"]);
    const uiSecondId = JSON.stringify(["mb-2", "t2"]);
    const uiFirstMsgId = JSON.stringify(["mb-1", "m1"]);
    const uiSecondMsgId = JSON.stringify(["mb-2", "m2"]);

    const { mailboxActions } = createUnifiedInboxActions({
      contextsByThreadId: new Map([
        [
          uiFirstId,
          {
            badge: null,
            emailAddress: "one@example.test",
            mailboxActions: createBaseActions({
              moveThreadsToTrash: async () => {
                await firstDeferred.promise;
              },
            }),
            mailboxId: "mb-1",
            mailboxProvider: "gmail",
            originalMessageIds: new Map([[uiFirstMsgId, "m1"]]),
            originalThreadId: "t1",
            pendingActions: {
              isMessageActionPending: () => false,
              isThreadActionPending: () => false,
            },
          },
        ],
        [
          uiSecondId,
          {
            badge: null,
            emailAddress: "two@example.test",
            mailboxActions: createBaseActions({
              moveThreadsToTrash: async () => {
                secondStarted();
                await Promise.resolve();
              },
            }),
            mailboxId: "mb-2",
            mailboxProvider: "gmail",
            originalMessageIds: new Map([[uiSecondMsgId, "m2"]]),
            originalThreadId: "t2",
            pendingActions: {
              isMessageActionPending: () => false,
              isThreadActionPending: () => false,
            },
          },
        ],
      ]),
      originalMessageById: new Map([
        [uiFirstMsgId, firstMessage],
        [uiSecondMsgId, secondMessage],
      ]),
      originalThreadById: new Map([
        [uiFirstId, firstThread],
        [uiSecondId, secondThread],
      ]),
    });

    const pending = mailboxActions.moveThreadsToTrash([
      { ...firstThread, threadId: uiFirstId },
      { ...secondThread, threadId: uiSecondId },
    ]);
    expect(secondStarted).toHaveBeenCalledOnce();
    firstDeferred.resolve(null);
    await pending;
  });

  test("closes the active conversation while its row context-menu action is pending", async () => {
    const deferred = Promise.withResolvers<null>();
    const onCloseExcluded = vi.fn<() => void>();
    const markThreadAsSpam = vi.fn<MailboxActions["markThreadAsSpam"]>(
      async () => {
        await deferred.promise;
      }
    );
    const message: MessageListItem = {
      id: "msg-1",
      labelIds: ["INBOX"],
      threadId: "thread-1",
    };
    const [thread] = buildThreadListEntries([message]);
    const target = getMessageRowContextMenuTarget({
      activeMailbox: "inbox",
      mailboxActions: createBaseActions({ markThreadAsSpam }),
      mailboxId: "mailbox-1",
      mailboxProvider: "gmail",
      onCloseExcluded,
      onOpenDraft: vi.fn<() => void>(),
      onThreadSnooze: vi.fn<() => void>(),
      pendingActions: {
        isMessageActionPending: () => false,
        isThreadActionPending: () => false,
      },
      thread,
    });

    const pending = target.actions.onMarkAsSpam?.(thread.threadId);
    expect(markThreadAsSpam).toHaveBeenCalledWith(thread.threadId);
    expect(onCloseExcluded).toHaveBeenCalledOnce();
    deferred.resolve(null);
    await pending;
    expect(onCloseExcluded).toHaveBeenCalledOnce();
  });

  test("does not re-insert excluded rows and handles multi-message spam and trash precedence", () => {
    const scopeKey = "mailbox:inbox";
    const original: MessageListItem = {
      id: "msg-1",
      labelIds: ["INBOX"],
      threadId: "thread-1",
    };
    const other: MessageListItem = {
      id: "msg-2",
      labelIds: ["INBOX"],
      threadId: "thread-2",
    };
    const captured = captureListMessage(
      [{ messages: [original, other] }],
      scopeKey,
      original.id
    );
    const remainingPages = [{ messages: [other] }];

    expect(
      retainSelectedMessageInList({
        activeMailbox: "inbox",
        messageId: original.id,
        pages: remainingPages,
        retainedMessage: captured,
        scopeKey,
        selectedMessage: { ...original, labelIds: ["SPAM"] },
        selectedThreadMessages: [{ ...original, labelIds: ["SPAM"] }],
      })
    ).toBe(remainingPages);

    expect(
      retainSelectedMessageInList({
        activeMailbox: "inbox",
        messageId: original.id,
        pages: remainingPages,
        retainedMessage: captured,
        scopeKey,
        selectedMessage: { ...original, labelIds: ["TRASH"] },
        selectedThreadMessages: [{ ...original, labelIds: ["TRASH"] }],
      })
    ).toBe(remainingPages);

    expect(
      retainSelectedMessageInList({
        activeMailbox: "spam",
        messageId: original.id,
        pages: remainingPages,
        retainedMessage: captured,
        scopeKey,
        selectedMessage: { ...original, labelIds: ["INBOX"] },
        selectedThreadMessages: [{ ...original, labelIds: ["INBOX"] }],
      })
    ).toBe(remainingPages);

    const retainedWithDeletedSibling = retainSelectedMessageInList({
      activeMailbox: "inbox",
      messageId: original.id,
      pages: remainingPages,
      retainedMessage: captured,
      scopeKey,
      selectedMessage: original,
      selectedThreadMessages: [
        original,
        { id: "msg-1b", labelIds: ["TRASH"], threadId: "thread-1" },
      ],
    });
    expect(
      retainedWithDeletedSibling[0]?.messages.map((m) => m.id)
    ).toStrictEqual(["msg-1", "msg-2"]);

    expect(
      isMessageExcludedFromMailbox(
        { labelIds: ["SENT"], threadLabelIds: ["SENT", "SPAM"] },
        "spam"
      )
    ).toBeFalsy();
    expect(
      isMessageExcludedFromMailbox(
        { labelIds: ["INBOX"], threadLabelIds: ["INBOX", "TRASH"] },
        "trash"
      )
    ).toBeFalsy();
    expect(
      isMessageExcludedFromMailbox(
        { labelIds: ["SPAM", "TRASH"], threadLabelIds: ["SPAM", "TRASH"] },
        "spam"
      )
    ).toBeTruthy();
  });
});
