import { flushChatRecovery } from "@quieter/app/features/chat/domain/chat-recovery";
import { reportActionError } from "@quieter/app/lib/error-toast";
import type { QueryClient } from "@tanstack/react-query";

import { pendingMailMutations } from "./mail-mutation-state";

type DraftStatus = "ready" | "pending" | "draft";
type DraftCheckpoint = {
  pending: () => boolean;
  save: () => Promise<DraftStatus>;
};

const clients = new Set<QueryClient>();
const checkpoints = new Set<DraftCheckpoint>();

export const registerReloadClient = (client: QueryClient) => {
  clients.add(client);
  return () => {
    clients.delete(client);
  };
};

export const registerReloadCheckpoint = (checkpoint: DraftCheckpoint) => {
  checkpoints.add(checkpoint);
  return () => {
    checkpoints.delete(checkpoint);
  };
};

export const prepareForDeploymentReload = async (): Promise<
  DraftStatus | "chat"
> => {
  const editors = [...checkpoints];
  const pending = () =>
    [...checkpoints].some(
      (editor) => !editors.includes(editor) || editor.pending()
    ) ||
    [...clients].some(
      (client) =>
        client.isMutating() > 0 ||
        (pendingMailMutations.get(client)?.size ?? 0) > 0
    );
  if (pending()) {
    return "pending";
  }
  const deadline = Promise.withResolvers<DraftStatus[]>();
  const timer = setTimeout(() => {
    deadline.resolve(["draft"]);
  }, 3000);
  const results = await Promise.race([
    Promise.all(
      editors.map(async (editor) => {
        try {
          return await editor.save();
        } catch (error) {
          reportActionError(error, { boundary: "deployment-reload" });
          return "draft";
        }
      })
    ),
    deadline.promise,
  ]);
  clearTimeout(timer);
  if (pending() || results.includes("pending")) {
    return "pending";
  }
  const chatSaved = flushChatRecovery();
  if (results.includes("draft")) {
    return "draft";
  }
  return chatSaved ? "ready" : "chat";
};
