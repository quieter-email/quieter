import type { QueryClient } from "@tanstack/react-query";

import type { MessagesQueryData } from "./data";
import { getMessagesQueryKey } from "./keys";

type InboxClearedListener = (mailboxId: string) => void;

const inboxClearedListeners = new WeakMap<
  QueryClient,
  Set<InboxClearedListener>
>();

export const getCachedInboxContents = (
  client: QueryClient,
  mailboxId: string
) => {
  const pages = client.getQueryData<MessagesQueryData>(
    getMessagesQueryKey(mailboxId, "inbox")
  )?.pages;
  if (pages?.some(({ messages }) => messages.length > 0) === true) {
    return "has-mail";
  }
  const last = pages?.at(-1);
  return last && !last.nextPageToken && last.refreshing !== true
    ? "empty"
    : "unknown";
};

export const notifyInboxCleared = (client: QueryClient, mailboxId: string) => {
  if (getCachedInboxContents(client, mailboxId) !== "empty") {
    return;
  }
  queueMicrotask(() => {
    for (const listener of inboxClearedListeners.get(client) ?? []) {
      listener(mailboxId);
    }
  });
};

export const subscribeToInboxCleared = (
  client: QueryClient,
  listener: InboxClearedListener
) => {
  const listeners = inboxClearedListeners.get(client) ?? new Set();
  listeners.add(listener);
  inboxClearedListeners.set(client, listeners);
  return () => {
    listeners.delete(listener);
  };
};
