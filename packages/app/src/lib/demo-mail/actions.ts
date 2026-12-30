import { ORPCError } from "@orpc/client";
import { loadComposeRuntimeFile } from "@quieter/app/features/compose/domain/draft";
import type { ComposeDraftState } from "@quieter/app/features/compose/domain/draft";
import type { MailUndoTicket } from "@quieter/app/features/mailbox/components/mail-action-undo";
import type { MailboxActions } from "@quieter/app/features/mailbox/components/mailbox-action-handlers";
import { applyLabelIdChanges, MAILBOX_LABELS } from "@quieter/app/lib/mail";
import type { MessageListItem } from "@quieter/app/lib/mail";
import {
  applyMessageLabelChangesLocally,
  getMailCommandUpdater,
} from "@quieter/app/lib/mail/inbox-query/data";
import { formatMailSender } from "@quieter/mail/compose/sender";
import type { MailCommand } from "@quieter/mail/data-plane";
import { getMailConversationFolder } from "@quieter/mail/messages";
import { isMailSnoozeLiveStatus } from "@quieter/mail/snooze";
import type { MailSnoozeCommand, MailSnoozeState } from "@quieter/mail/snooze";
import { getUnsubscribeKey } from "@quieter/mail/unsubscribe";

import type { MailSnoozeAttempt } from "../../features/mailbox/domain/mail-snooze";
import { saveDemoComposeFiles } from "./compose-files";

export type DemoMessageStore = {
  updateMessages: (
    update: (messages: MessageListItem[]) => MessageListItem[]
  ) => void;
};

export type DemoSnoozeSchedule = {
  hiddenMessageIds: string[];
  knownIncomingMessageIds: string[];
  state: MailSnoozeState;
};

type DemoSnoozeData = {
  messages: MessageListItem[];
  snoozes: Partial<Record<string, DemoSnoozeSchedule>>;
};

export type DemoSnoozeStore = DemoMessageStore & {
  mailboxId: string;
  updateSnoozes: (update: (state: DemoSnoozeData) => DemoSnoozeData) => void;
};

const placementLabels = new Set<string>([
  MAILBOX_LABELS.inbox,
  MAILBOX_LABELS.spam,
  MAILBOX_LABELS.trash,
  MAILBOX_LABELS.sent,
  MAILBOX_LABELS.drafts,
]);

const capturePlacement = (message: MessageListItem) => ({
  labels: message.labelIds?.filter((id) => placementLabels.has(id)),
  snoozeVersion: message.snooze?.version,
  threadId: message.threadId,
  threadLabels: message.threadLabelIds?.filter((id) => placementLabels.has(id)),
});

type DemoPlacement = ReturnType<typeof capturePlacement>;

const samePlacement = (left: DemoPlacement, right: DemoPlacement) =>
  left.threadId === right.threadId &&
  left.snoozeVersion === right.snoozeVersion &&
  left.labels?.join(",") === right.labels?.join(",") &&
  left.threadLabels?.join(",") === right.threadLabels?.join(",");

export const reconcileDemoSnoozes = ({
  messages,
  snoozes,
}: DemoSnoozeData): DemoSnoozeData => {
  const nextSchedules = { ...snoozes };
  for (const [threadId, schedule] of Object.entries(nextSchedules)) {
    if (
      schedule === undefined ||
      !["active", "suspended"].includes(schedule.state.status)
    ) {
      continue;
    }
    const newReply = messages.some(
      (message) =>
        message.threadId === threadId &&
        !schedule.knownIncomingMessageIds.includes(message.id) &&
        message.labelIds?.includes(MAILBOX_LABELS.inbox) === true &&
        !message.labelIds.some((id) =>
          ["SENT", "DRAFT", "SPAM", "TRASH"].includes(id)
        )
    );
    if (newReply) {
      nextSchedules[threadId] = {
        ...schedule,
        state: {
          ...schedule.state,
          status: "superseded",
          version: schedule.state.version + 1,
        },
      };
    }
  }
  return {
    messages: messages.map((message) => {
      const schedule = nextSchedules[message.threadId];
      return schedule === undefined
        ? message
        : { ...message, snooze: schedule.state };
    }),
    snoozes: nextSchedules,
  };
};

export const createDemoActions = (
  store: DemoSnoozeStore,
  invalidate: () => Promise<void>,
  placementScope: MailboxActions["placementScope"] = "personal"
): MailboxActions => {
  const applySnooze = async (
    threadIds: string[],
    command: MailSnoozeCommand,
    expectedVersions?: ReadonlyMap<string, number | null>,
    attempt?: MailSnoozeAttempt
  ) => {
    let versionConflict = false;
    const update = ({ messages, snoozes }: DemoSnoozeData): DemoSnoozeData => {
      const nextSchedules = { ...snoozes };
      let nextMessages = messages;
      for (const threadId of threadIds) {
        const thread = nextMessages.filter(
          (message) => message.threadId === threadId
        );
        const previous = nextSchedules[threadId];
        if (
          expectedVersions &&
          expectedVersions.get(threadId) !== (previous?.state.version ?? null)
        ) {
          versionConflict = true;
          throw new ORPCError("CONFLICT", {
            message: "This snooze changed. Refresh before trying again.",
          });
        }
        if (
          thread.length === 0 ||
          thread.some(
            (message) =>
              message.labelIds?.some((id) =>
                ["DRAFT", "SPAM", "TRASH"].includes(id)
              ) === true
          )
        ) {
          throw new ORPCError("CONFLICT", {
            message:
              "This conversation cannot be snoozed. Refresh before trying again.",
          });
        }
        if (
          command.kind === "snooze" &&
          previous !== undefined &&
          [
            "active",
            "suspended",
            "preparing",
            "returning",
            "uncertain",
          ].includes(previous.state.status)
        ) {
          throw new ORPCError("CONFLICT", {
            message:
              "This conversation is already snoozed. Reschedule it instead.",
          });
        }
        const hiddenMessageIds =
          command.kind === "snooze"
            ? thread
                .filter(
                  (message) =>
                    message.labelIds?.includes(MAILBOX_LABELS.inbox) === true &&
                    !message.labelIds.includes(MAILBOX_LABELS.sent)
                )
                .map((message) => message.id)
            : previous?.hiddenMessageIds;
        if (
          hiddenMessageIds === undefined ||
          hiddenMessageIds.length === 0 ||
          (command.kind !== "snooze" &&
            (previous === undefined ||
              !["active", "suspended", "failed", "uncertain"].includes(
                previous.state.status
              )))
        ) {
          throw new ORPCError("CONFLICT", {
            message: "This conversation changed. Refresh before trying again.",
          });
        }
        const schedule =
          command.kind === "snooze" || command.kind === "reschedule"
            ? command
            : previous?.state;
        if (
          schedule === undefined ||
          ((command.kind === "snooze" || command.kind === "reschedule") &&
            new Date(schedule.returnAt).getTime() <= Date.now())
        ) {
          throw new ORPCError("BAD_REQUEST", {
            message: "Choose a time in the future.",
          });
        }
        let status: MailSnoozeState["status"] = "active";
        if (command.kind === "cancel") {
          status = "cancelled";
        } else if (command.kind === "return-now") {
          status = "returned";
        }
        const state: MailSnoozeState = {
          id: previous?.state.id ?? crypto.randomUUID(),
          mailboxId: store.mailboxId,
          returnAt: schedule.returnAt,
          status,
          threadId,
          timeZone: schedule.timeZone,
          version: (previous?.state.version ?? 0) + 1,
        };
        nextSchedules[threadId] = {
          hiddenMessageIds,
          knownIncomingMessageIds:
            command.kind === "snooze"
              ? thread
                  .filter(
                    (message) =>
                      message.labelIds?.includes(MAILBOX_LABELS.sent) !==
                        true && !message.draftId
                  )
                  .map((message) => message.id)
              : (previous?.knownIncomingMessageIds ?? []),
          state,
        };
        const hidden = new Set(hiddenMessageIds);
        nextMessages = nextMessages.map((message) => {
          if (message.threadId !== threadId) {
            return message;
          }
          let placement: "done" | "inbox" | undefined;
          if (hidden.has(message.id)) {
            if (command.kind === "snooze") {
              placement = "done";
            } else if (command.kind === "return-now") {
              placement = "inbox";
            }
          }
          return {
            ...(placement
              ? getMailCommandUpdater({ kind: "set-placement", placement })(
                  message
                )
              : message),
            snooze: state,
          };
        });
      }
      return { messages: nextMessages, snoozes: nextSchedules };
    };
    try {
      store.updateSnoozes(update);
    } catch (error) {
      if (versionConflict) {
        if (attempt) {
          attempt.reopen = true;
        }
        await invalidate();
      }
      throw error;
    }
    await invalidate();
  };
  const apply = async (
    ids: string[],
    scope: "message" | "thread",
    command: MailCommand,
    undo?: MailUndoTicket[]
  ) => {
    const selected = new Set(ids);
    const update = getMailCommandUpdater(command);
    if (command.kind === "move" || command.kind === "set-placement") {
      const changes = new Map<
        string,
        { before: DemoPlacement; after: DemoPlacement }
      >();
      store.updateSnoozes(({ messages, snoozes }) => {
        const affectedThreads = new Set<string>();
        const nextMessages = messages.flatMap((message) => {
          if (
            !selected.has(scope === "message" ? message.id : message.threadId)
          ) {
            return [message];
          }
          affectedThreads.add(message.threadId);
          const next = update(message);
          const schedule = snoozes[message.threadId];
          if (
            undo !== undefined &&
            next !== message &&
            (schedule === undefined ||
              !isMailSnoozeLiveStatus(schedule.state.status))
          ) {
            const before = capturePlacement(message);
            const after = capturePlacement(next);
            if (!samePlacement(before, after)) {
              changes.set(message.id, { after, before });
            }
          }
          return [next];
        });
        const nextSchedules = { ...snoozes };
        for (const threadId of affectedThreads) {
          const schedule = nextSchedules[threadId];
          if (
            schedule !== undefined &&
            isMailSnoozeLiveStatus(schedule.state.status)
          ) {
            nextSchedules[threadId] = {
              ...schedule,
              state: {
                ...schedule.state,
                status: "superseded",
                version: schedule.state.version + 1,
              },
            };
          }
        }
        return {
          messages: nextMessages.map((message) => {
            const schedule = nextSchedules[message.threadId];
            return schedule === undefined
              ? message
              : { ...message, snooze: schedule.state };
          }),
          snoozes: nextSchedules,
        };
      });
      if (changes.size > 0) {
        undo?.push({
          mailboxId: store.mailboxId,
          restorePreview: async () => {
            let restored = 0;
            store.updateMessages((messages) =>
              messages.map((message) => {
                const change = changes.get(message.id);
                if (!change) {
                  return message;
                }
                const { before, after } = change;
                if (!samePlacement(capturePlacement(message), after)) {
                  return message;
                }
                restored += 1;
                return {
                  ...message,
                  labelIds: applyLabelIdChanges(message.labelIds, {
                    addLabelIds: before.labels,
                    removeLabelIds: after.labels,
                  }),
                  threadLabelIds:
                    before.threadLabels === undefined
                      ? undefined
                      : applyLabelIdChanges(message.threadLabelIds, {
                          addLabelIds: before.threadLabels,
                          removeLabelIds: after.threadLabels,
                        }),
                };
              })
            );
            await invalidate();
            return { restored, skipped: changes.size - restored };
          },
        });
      }
      await invalidate();
      return;
    }
    const deletedFileOwners: string[] = [];
    store.updateMessages((messages) =>
      messages.flatMap((message) => {
        if (
          !selected.has(scope === "message" ? message.id : message.threadId)
        ) {
          return [message];
        }
        if (command.kind === "delete-permanently") {
          if (
            message.draftId === undefined &&
            message.labelIds?.includes(MAILBOX_LABELS.drafts) !== true &&
            getMailConversationFolder(message) === "active"
          ) {
            return [message];
          }
          if (
            (message.attachments?.length ?? 0) > 0 ||
            (message.inlineImages?.length ?? 0) > 0
          ) {
            deletedFileOwners.push(message.id);
          }
          return [];
        }
        if (
          command.kind === "set-importance" &&
          (message.labelIds?.some(
            (id) => id === MAILBOX_LABELS.sent || id === MAILBOX_LABELS.drafts
          ) ??
            false)
        ) {
          return [message];
        }
        return [update(message)];
      })
    );
    await Promise.all([
      invalidate(),
      ...deletedFileOwners.map(async (id) => {
        await saveDemoComposeFiles(store.mailboxId, id, {});
      }),
    ]);
  };
  return {
    applyThreadSnooze: async (threadId, command, expectedVersion, attempt) => {
      await applySnooze(
        [threadId],
        command,
        expectedVersion === undefined
          ? undefined
          : new Map([[threadId, expectedVersion]]),
        attempt
      );
    },
    applyThreadsSnooze: async (threads, command, attempt) => {
      await applySnooze(
        threads.map((thread) => thread.threadId),
        command,
        new Map(
          threads.map((thread) => [
            thread.threadId,
            thread.anchorMessage.snooze?.version ?? null,
          ])
        ),
        attempt
      );
    },
    canDeletePermanently: placementScope === "shared",
    canMarkRead: true,
    canMoveToInbox: true,
    canMoveToSpam: true,
    canMoveToTrash: true,
    canSetImportance: true,
    canSetPlacement: true,
    deleteDraft: async (message) => {
      await apply([message.id], "message", { kind: "delete-permanently" });
    },
    deleteDrafts: async (threads) => {
      await apply(
        threads.map(({ anchorMessage }) => anchorMessage.id),
        "message",
        { kind: "delete-permanently" }
      );
    },
    deleteThreadsPermanently: async (threads) => {
      await apply(
        threads.map(({ threadId }) => threadId),
        "thread",
        { kind: "delete-permanently" }
      );
    },
    markMessageAsRead: async (id) => {
      await apply([id], "message", { kind: "set-read", read: true });
    },
    markMessageAsSpam: async (id) => {
      await apply([id], "message", { destination: "spam", kind: "move" });
    },
    markMessageAsUnread: async (id) => {
      await apply([id], "message", { kind: "set-read", read: false });
    },
    markThreadAsRead: async (id) => {
      await apply([id], "thread", { kind: "set-read", read: true });
    },
    markThreadAsSpam: async (id, undo) => {
      await apply([id], "thread", { destination: "spam", kind: "move" }, undo);
    },
    markThreadAsUnread: async (id) => {
      await apply([id], "thread", { kind: "set-read", read: false });
    },
    markThreadDone: async (id, undo) => {
      await apply(
        [id],
        "thread",
        { kind: "set-placement", placement: "done" },
        undo
      );
    },
    markThreadsAsRead: async (threads) => {
      await apply(
        threads.map((thread) => thread.threadId),
        "thread",
        { kind: "set-read", read: true }
      );
    },
    markThreadsAsSpam: async (threads, undo) => {
      await apply(
        threads.map((thread) => thread.threadId),
        "thread",
        { destination: "spam", kind: "move" },
        undo
      );
    },
    markThreadsAsUnread: async (threads) => {
      await apply(
        threads.map((thread) => thread.threadId),
        "thread",
        { kind: "set-read", read: false }
      );
    },
    markThreadsDone: async (threads, undo) => {
      await apply(
        threads.map((thread) => thread.threadId),
        "thread",
        { kind: "set-placement", placement: "done" },
        undo
      );
    },
    moveMessageToTrash: async (id) => {
      await apply([id], "message", { destination: "trash", kind: "move" });
    },
    moveThreadToTrash: async (id, _folder, undo) => {
      await apply([id], "thread", { destination: "trash", kind: "move" }, undo);
    },
    moveThreadsToTrash: async (threads, undo) => {
      await apply(
        threads.map((thread) => thread.threadId),
        "thread",
        { destination: "trash", kind: "move" },
        undo
      );
    },
    placementScope,
    returnThreadToInbox: async (id, undo) => {
      await apply(
        [id],
        "thread",
        {
          kind: "set-placement",
          placement: "inbox",
        },
        undo
      );
    },
    returnThreadsToInbox: async (threads, undo) => {
      await apply(
        threads.map((thread) => thread.threadId),
        "thread",
        { kind: "set-placement", placement: "inbox" },
        undo
      );
    },
    setThreadImportance: async (id, important) => {
      await apply([id], "thread", { important, kind: "set-importance" });
    },
    setThreadsImportance: async (threads, important) => {
      await apply(
        threads.map((thread) => thread.threadId),
        "thread",
        { important, kind: "set-importance" }
      );
    },
    unmarkMessageAsSpam: async (id) => {
      await apply([id], "message", { destination: "inbox", kind: "move" });
    },
    unmarkThreadAsSpam: async (id, undo) => {
      await apply([id], "thread", { destination: "inbox", kind: "move" }, undo);
    },
    unmarkThreadsAsSpam: async (threads, undo) => {
      await apply(
        threads.map((thread) => thread.threadId),
        "thread",
        { destination: "inbox", kind: "move" },
        undo
      );
    },
    unsubscribeFromMessage: async (id) => {
      let newlyRequested = false;
      store.updateMessages((messages) => {
        const selected = messages.find((message) => message.id === id);
        const key =
          selected?.unsubscribeKey ??
          getUnsubscribeKey([{ name: "From", value: selected?.from ?? "" }]);
        if (
          !key ||
          !selected?.unsubscribeMailto ||
          selected.unsubscribeStatus === "requested"
        ) {
          return messages;
        }
        newlyRequested = true;
        return messages.map((message) =>
          (message.unsubscribeKey ??
            getUnsubscribeKey([
              { name: "From", value: message.from ?? "" },
            ])) === key
            ? {
                ...message,
                unsubscribeKey: key,
                unsubscribeStatus: "requested",
              }
            : message
        );
      });
      await invalidate();
      return newlyRequested;
    },
    untrashMessage: async (id) => {
      await apply([id], "message", { destination: "inbox", kind: "move" });
    },
    untrashThread: async (id, undo) => {
      await apply([id], "thread", { destination: "inbox", kind: "move" }, undo);
    },
    untrashThreads: async (threads, undo) => {
      await apply(
        threads.map((thread) => thread.threadId),
        "thread",
        { destination: "inbox", kind: "move" },
        undo
      );
    },
    updateMessageLabels: async (id, changes) => {
      await apply([id], "message", {
        addIds: changes.addLabelIds ?? [],
        kind: "set-labels",
        removeIds: changes.removeLabelIds ?? [],
      });
    },
    updateThreadLabels: async (id, changes) => {
      await apply([id], "thread", {
        addIds: changes.addLabelIds ?? [],
        kind: "set-labels",
        removeIds: changes.removeLabelIds ?? [],
      });
    },
    updateThreadsLabels: async (updates) => {
      const changes = new Map(
        updates.map((update) => [update.threadId, update])
      );
      store.updateMessages((messages) =>
        messages.map((message) => {
          const change = changes.get(message.threadId);
          return change === undefined
            ? message
            : applyMessageLabelChangesLocally(message, change);
        })
      );
      await invalidate();
    },
  };
};

const saveDemoComposeMessage = async (
  draft: ComposeDraftState,
  {
    mailboxId,
    sender,
    senderName,
  }: { mailboxId: string; sender: string; senderName?: string },
  messageId: string,
  draftId?: string
): Promise<MessageListItem> => {
  const files = await Promise.all(
    [...draft.attachments, ...draft.inlineImages].map(async (asset) => {
      const { file } = await loadComposeRuntimeFile(
        asset,
        mailboxId,
        draft.messageId
      );
      return [asset.id, file] as const;
    })
  );
  if (files.length > 0 || draft.messageId) {
    await saveDemoComposeFiles(mailboxId, messageId, Object.fromEntries(files));
  }
  let { bodyHtml } = draft;
  if (draft.inlineImages.length > 0) {
    const doc = new DOMParser().parseFromString(bodyHtml, "text/html");
    for (const element of doc.querySelectorAll<HTMLImageElement>(
      "img[data-compose-inline-id]"
    )) {
      const image = draft.inlineImages.find(
        ({ id }) => id === element.dataset.composeInlineId
      );
      if (image) {
        element.setAttribute("src", `cid:${image.contentId}`);
        delete element.dataset.composeInlineId;
      }
    }
    bodyHtml = doc.body.innerHTML;
  }
  return {
    attachments: draft.attachments.map((attachment) => ({
      attachmentId: attachment.id,
      fileName: attachment.name,
      mimeType: attachment.mimeType,
      size: attachment.size,
    })),
    bcc: draft.recipients.bcc,
    bodyHtml,
    bodyText: draft.bodyText,
    cc: draft.recipients.cc,
    date: new Date().toISOString(),
    draftAnchor: draft.draftAnchor ?? undefined,
    draftId,
    from: formatMailSender({
      address: sender,
      name: draft.senderName?.trim() || senderName || "",
    }),
    id: messageId,
    inReplyTo: draft.replyContext?.messageHeaderId,
    inlineImages: draft.inlineImages.map((image) => ({
      attachmentId: image.id,
      contentId: image.contentId,
      fileName: image.name,
      mimeType: image.mimeType,
      size: image.size,
    })),
    isUnread: false,
    labelIds: [draftId ? MAILBOX_LABELS.drafts : MAILBOX_LABELS.sent],
    references: draft.replyContext?.references.join(" "),
    snippet: draft.bodyText || draft.subject,
    subject: draft.subject,
    threadId:
      draft.replyContext?.threadId ??
      draft.draftAnchor?.sourceThreadId ??
      messageId,
    to: draft.recipients.to,
  };
};

export const createDemoComposeActions = (
  store: DemoMessageStore & {
    mailboxId: string;
    sender: string;
    senderName?: string;
    prefix: string;
  }
) => ({
  deleteDraft: async (draft: ComposeDraftState) => {
    store.updateMessages((messages) =>
      messages.filter(
        (message) =>
          !(draft.messageId && message.id === draft.messageId) &&
          !(draft.draftId && message.draftId === draft.draftId)
      )
    );
    if (draft.messageId) {
      await saveDemoComposeFiles(store.mailboxId, draft.messageId, {});
    }
  },
  saveDraft: async (draft: ComposeDraftState): Promise<ComposeDraftState> => {
    const now = Date.now();
    const messageId =
      draft.messageId ?? `${store.prefix}-draft-message-${draft.localId}`;
    const draftId = draft.draftId ?? `${store.prefix}-draft-${draft.localId}`;
    const message = await saveDemoComposeMessage(
      draft,
      store,
      messageId,
      draftId
    );
    store.updateMessages((messages) => [
      ...messages.filter((entry) => entry.id !== messageId),
      message,
    ]);
    return {
      ...draft,
      draftId,
      errorMessage: null,
      lastSavedAt: now,
      messageId,
      saveStatus: "saved",
      updatedAt: now,
    };
  },
  sendDraft: async (draft: ComposeDraftState) => {
    const id = `${store.prefix}-sent-${crypto.randomUUID()}`;
    const message = await saveDemoComposeMessage(draft, store, id);
    store.updateMessages((messages) => [
      ...messages.filter(
        (entry) =>
          !(draft.messageId && entry.id === draft.messageId) &&
          !(draft.draftId && entry.draftId === draft.draftId)
      ),
      message,
    ]);
    return { id, threadId: message.threadId };
  },
});
