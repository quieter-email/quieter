import type { MailboxCapabilities } from "@quieter/mail/data-plane";
import type {
  ListMessagesPageResult,
  MessageListItem,
} from "@quieter/mail/messages";
import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { randomUUID } from "expo-crypto";
import { useEffect, useRef, useState } from "react";

import type { MobileClient } from "./data";
import { mailErrorMessage } from "./reader-error";

type ListInput = Parameters<MobileClient["rpc"]["mail"]["listThreads"]>[0];
type ChangeInput = Parameters<MobileClient["rpc"]["mail"]["applyChanges"]>[0];

export const mailFolders = {
  all: "All mail",
  done: "Done",
  drafts: "Drafts",
  important: "Important",
  inbox: "Inbox",
  later: "Snoozed",
  sent: "Sent",
  spam: "Spam",
  trash: "Trash",
  unread: "Unread",
} satisfies Record<ListInput["category"], string>;

export type MailFolder = keyof typeof mailFolders;
export type MailAction = {
  command: ChangeInput["command"];
  conversationFolder?: "spam" | "trash";
  icon: "Check" | "Inbox" | "ShieldCheck";
  label: string;
  title: string;
};

export const getMailAction = (
  folder: MailFolder,
  message: MessageListItem,
  capabilities: MailboxCapabilities
): MailAction | undefined => {
  if (folder === "trash" || folder === "spam") {
    if (!capabilities.canMoveToInbox) {
      return undefined;
    }
    return {
      command: { destination: "inbox", kind: "move" },
      conversationFolder: folder,
      icon: folder === "spam" ? "ShieldCheck" : "Inbox",
      label: folder === "spam" ? "Not spam" : "Move to inbox",
      title: "Moved to inbox",
    };
  }
  if (!capabilities.canSetPlacement || message.draftId !== undefined) {
    return undefined;
  }
  if (folder === "done") {
    return {
      command: { kind: "set-placement", placement: "inbox" },
      icon: "Inbox",
      label: "Move to inbox",
      title: "Moved to inbox",
    };
  }
  if (
    folder === "inbox" ||
    ((folder === "unread" || folder === "important" || folder === "all") &&
      (message.threadLabelIds ?? message.labelIds)?.includes("INBOX") === true)
  ) {
    return {
      command: { kind: "set-placement", placement: "done" },
      icon: "Check",
      label: "Done",
      title: "Marked done",
    };
  }
  return undefined;
};

export const useMailList = (
  client: MobileClient,
  mailboxId: string,
  category: MailFolder,
  query: string,
  enabled: boolean
) =>
  useInfiniteQuery({
    enabled,
    getNextPageParam: (page: ListMessagesPageResult) => page.nextPageToken,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) =>
      await client.rpc.mail.listThreads(
        {
          category,
          mailboxId,
          maxResults: 25,
          pageToken: pageParam,
          query: query || undefined,
        },
        { signal }
      ),
    queryKey: ["mail", mailboxId, "list", category, query],
    staleTime: 30_000,
  });

type Receipt = { expiresAt: number; requestId: string };
type Notice = { title: string; receipts: Receipt[] };
type ActionInput = {
  action: MailAction;
  threadId: string;
  messageIds: string[];
};

export const useMailActions = (client: MobileClient, mailboxId: string) => {
  const [notice, setNotice] = useState<Notice | null>(null);
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    if (notice) {
      timeout = setTimeout(
        () => {
          setNotice((current) => {
            if (current !== notice) {
              return current;
            }
            const receipts = notice.receipts.filter(
              ({ expiresAt }) => expiresAt > Date.now()
            );
            if (!receipts.length) {
              return null;
            }
            return {
              receipts,
              title:
                receipts.length === 1
                  ? "Conversation updated"
                  : `${receipts.length} conversations updated`,
            };
          });
        },
        notice.receipts.length
          ? Math.max(
              0,
              Math.min(...notice.receipts.map(({ expiresAt }) => expiresAt)) -
                Date.now()
            )
          : 4000
      );
    }
    return () => {
      clearTimeout(timeout);
    };
  }, [notice]);

  const pendingRef = useRef(new Set<string>());
  const { queryClient, rpc } = client;
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["mail", mailboxId] });
  };
  const actionMutation = useMutation({
    mutationFn: async ({ action, messageIds, threadId }: ActionInput) =>
      await rpc.mail.applyChanges({
        command: action.command,
        mailboxId,
        requestId: randomUUID(),
        targets: [
          {
            conversationFolder: action.conversationFolder,
            messageIds: action.conversationFolder ? [] : messageIds,
            threadId,
          },
        ],
      }),
    onError: (error) => {
      setNotice((current) => ({
        receipts: current?.receipts ?? [],
        title: mailErrorMessage(
          error,
          "Could not update the conversation. Try again."
        ),
      }));
    },
    onSettled: async (_result, _error, { threadId }) => {
      await refresh();
      pendingRef.current.delete(threadId);
      setPendingIds(new Set(pendingRef.current));
    },
    onSuccess: (result, { action }) => {
      const [target] = result.targets;
      const applied = target?.status === "applied";
      const partial = (target?.failedMessageIds?.length ?? 0) > 0;
      const uncertain =
        result.receipt?.status !== "completed" && result.receipt !== undefined;
      const { undo } = result;
      setNotice((current) => {
        const receipts = (current?.receipts ?? []).filter(
          ({ expiresAt }) => expiresAt > Date.now()
        );
        if (undo !== undefined) {
          receipts.push({
            expiresAt: Date.parse(undo.expiresAt),
            requestId: undo.requestId,
          });
        }
        let title =
          receipts.length > 1
            ? `${receipts.length} conversations updated`
            : action.title;
        if (uncertain) {
          title = "This update is still being confirmed.";
        } else if (partial) {
          title = "Some messages could not be updated.";
        } else if (!applied) {
          title =
            target?.message ?? "Could not update the conversation. Try again.";
        }
        return { receipts, title };
      });
    },
  });
  const undoMutation = useMutation({
    mutationFn: async (receipts: Receipt[]) => {
      const results = await Promise.allSettled(
        receipts.map(
          async ({ requestId }) =>
            await rpc.mail.undoChanges({ mailboxId, requestId })
        )
      );
      if (results.length === 1 && results[0]?.status === "rejected") {
        throw results[0].reason;
      }
      return results.some(
        (result) => result.status === "rejected" || result.value.skipped > 0
      );
    },
    onError: (error) => {
      setNotice((current) => ({
        receipts: current?.receipts ?? [],
        title: mailErrorMessage(
          error,
          "Could not undo this action. Try again."
        ),
      }));
    },
    onSettled: refresh,
    onSuccess: (partial) => {
      setNotice(
        (current) =>
          current ?? {
            receipts: [],
            title: partial ? "Some messages could not be restored." : "Undone",
          }
      );
    },
  });
  return {
    act: (input: ActionInput) => {
      if (pendingRef.current.has(input.threadId)) {
        return;
      }
      pendingRef.current.add(input.threadId);
      setPendingIds(new Set(pendingRef.current));
      actionMutation.mutate(input);
    },
    dismiss: () => {
      setNotice(null);
    },
    notice,
    pendingIds,
    undo: () => {
      const receipts =
        notice?.receipts.filter(({ expiresAt }) => expiresAt > Date.now()) ??
        [];
      if (receipts.length > 0 && !undoMutation.isPending) {
        setNotice(null);
        undoMutation.mutate(receipts);
      }
    },
    undoPending: undoMutation.isPending,
  };
};
