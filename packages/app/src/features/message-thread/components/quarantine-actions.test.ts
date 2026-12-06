import type { MailboxActions } from "@quieter/app/features/mailbox/components/mailbox-action-handlers";
import {
  captureListMessage,
  retainSelectedMessageInList,
} from "@quieter/app/features/mailbox/components/mailbox-workspace/retained-list-message";
import { createMailboxThreadMessageActionHandlers } from "@quieter/app/features/message-thread/components/message-action-handlers";
import { createDemoActions } from "@quieter/app/lib/demo-mail/actions";
import { toastError } from "@quieter/app/lib/error-toast";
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
    expect(markThreadAsSpam).toHaveBeenCalledWith(
      "thread-1",
      expect.any(Array)
    );
    expect(onBackToList).toHaveBeenCalledOnce();
    spamDeferred.resolve(null);
    await spamPromise;
    expect(onBackToList).toHaveBeenCalledOnce();

    const trashPromise = handlers.onMoveToTrash?.("thread-1");
    expect(moveThreadToTrash).toHaveBeenCalledWith(
      "thread-1",
      undefined,
      expect.any(Array)
    );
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
