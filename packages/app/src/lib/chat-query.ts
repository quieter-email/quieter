import { CHAT_LIST_PAGE_SIZE } from "@quieter/ai/chat-context";
import { rpc } from "@quieter/app/lib/orpc";
import type { RouterOutputs } from "@quieter/orpc";
import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import type {
  InfiniteData,
  UseInfiniteQueryResult,
} from "@tanstack/react-query";

export const getChatsQueryKey = (mailboxId: string) =>
  ["mailbox", mailboxId, "chats"] as const;
export const getChatQueryKey = (mailboxId: string, chatId: string | null) =>
  ["mailbox", mailboxId, "chat", chatId] as const;

const disabledChatsQueryKey = ["chats", "disabled"] as const;

type ChatListItem = RouterOutputs["chat"]["list"][number];
type ChatListPage = {
  items: ChatListItem[];
  nextCursor: Pick<ChatListItem, "id" | "updatedAt"> | undefined;
};
export type ChatListHistory = UseInfiniteQueryResult<
  InfiniteData<ChatListPage>
>;

export const chatsQueryOptions = (mailboxId: string | null) =>
  infiniteQueryOptions({
    enabled: !!mailboxId,
    getNextPageParam: (page: ChatListPage) => page.nextCursor,
    initialPageParam: undefined,
    queryFn: async ({ pageParam, signal }) => {
      if (!mailboxId) {
        throw new Error("Mailbox id is required.");
      }

      const items = await rpc.chat.list(
        { cursor: pageParam, mailboxId },
        { signal }
      );
      const last = items.at(-1);
      return {
        items,
        nextCursor:
          items.length === CHAT_LIST_PAGE_SIZE && last !== undefined
            ? { id: last.id, updatedAt: last.updatedAt }
            : undefined,
      };
    },
    queryKey: mailboxId ? getChatsQueryKey(mailboxId) : disabledChatsQueryKey,
  });

export const chatQueryOptions = (mailboxId: string, chatId: string | null) =>
  queryOptions({
    enabled: !!chatId,
    queryFn: async ({ signal }) => {
      if (!chatId) {
        throw new Error("Chat id is required.");
      }

      return await rpc.chat.get({ chatId, mailboxId }, { signal });
    },
    queryKey: getChatQueryKey(mailboxId, chatId),
  });

export const olderChatQueryOptions = (
  mailboxId: string,
  chatId: string | null,
  beforePosition: number | null
) =>
  infiniteQueryOptions({
    enabled: false,
    getNextPageParam: (page: RouterOutputs["chat"]["get"]) =>
      page.nextBeforePosition,
    initialPageParam: beforePosition,
    queryFn: async ({ pageParam, signal }) => {
      if (chatId === null || pageParam === null) {
        throw new Error("Chat id and position are required.");
      }

      return await rpc.chat.get(
        { beforePosition: pageParam, chatId, mailboxId },
        { signal }
      );
    },
    queryKey: [...getChatQueryKey(mailboxId, chatId), "older", beforePosition],
    retry: false,
  });
