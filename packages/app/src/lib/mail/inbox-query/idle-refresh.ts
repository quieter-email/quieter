import type { QueryClient } from "@tanstack/react-query";

/** Refetches the open lists of one mailbox that no other sync has refreshed lately. */
export const refreshIdleLists = async (
  queryClient: QueryClient,
  mailboxId: string,
  idleMs: number
) => {
  await queryClient.refetchQueries(
    {
      predicate: ({ queryKey, state }) =>
        queryKey[0] === "messages" &&
        queryKey[1] === mailboxId &&
        queryKey.at(-1) === "live-sync" &&
        Date.now() - Math.max(state.dataUpdatedAt, state.errorUpdatedAt) >=
          idleMs,
      type: "active",
    },
    { cancelRefetch: false }
  );
};
