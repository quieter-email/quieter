"use client";

import { toastError } from "@quieter/app/lib/error-toast";
import { rpc } from "@quieter/app/lib/orpc";
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

export type SemanticSearchKind = "chat" | "mail";
export type SemanticSearchItem = Awaited<
  ReturnType<typeof rpc.search.history>
>["items"][number];
export type SubmittedSemanticSearch = { query: string; request: number };

export const useSemanticSearchPayer = (mailboxId: string, active: boolean) =>
  useQuery({
    enabled: active && mailboxId !== "",
    queryFn: async ({ signal }) =>
      await rpc.search.payer({ mailboxId }, { signal }),
    queryKey: ["mailbox", mailboxId, "semantic-search-payer"],
    retry: false,
  });

export const semanticIndexStatusQueryOptions = (
  kind: SemanticSearchKind,
  mailboxId: string
) =>
  queryOptions({
    queryFn: async ({ signal }) =>
      await rpc.search.status({ kind, mailboxId }, { signal }),
    queryKey: ["mailbox", mailboxId, "semantic-index-status", kind],
    retry: false,
  });

export const useSemanticSearchPreparation = ({
  active,
  kind,
  mailboxId,
  poll,
}: {
  active: boolean;
  kind: SemanticSearchKind;
  mailboxId: string;
  poll: boolean;
}) => {
  const queryClient = useQueryClient();
  const payer = useSemanticSearchPayer(mailboxId, active);
  const statusOptions = semanticIndexStatusQueryOptions(kind, mailboxId);
  const preparation = useQuery({
    ...statusOptions,
    enabled: active && mailboxId !== "",
    refetchInterval: (query) =>
      poll &&
      active &&
      query.state.data?.active === true &&
      !query.state.data.complete
        ? 5000
        : false,
  });
  const status = preparation.data;
  useQuery({
    enabled:
      active &&
      kind === "chat" &&
      payer.data !== undefined &&
      status !== undefined &&
      !status.active &&
      !status.complete &&
      !status.paused,
    queryFn: async () => {
      if (payer.data === undefined || status === undefined) {
        throw new Error("Search preparation is not ready.");
      }
      await rpc.search.prepare({
        automatic: true,
        importRecent: status.canImport,
        kind,
        mailboxId,
        payer: payer.data.payer,
      });
      await queryClient.invalidateQueries({
        exact: true,
        queryKey: statusOptions.queryKey,
      });
      return true;
    },
    queryKey: [
      "mailbox",
      mailboxId,
      "semantic-index-start",
      kind,
      payer.data?.payer,
    ],
    retry: false,
    staleTime: "static",
  });
  return { payer, preparation };
};

export const useSemanticIndexingActions = ({
  importRecent,
  kind,
  mailboxId,
  payer,
}: {
  importRecent: boolean | undefined;
  kind: SemanticSearchKind;
  mailboxId: string;
  payer: Awaited<ReturnType<typeof rpc.search.payer>>["payer"] | undefined;
}) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (action: "pause" | "resume") => {
      if (action === "pause") {
        await rpc.search.pause({ kind, mailboxId });
        return;
      }
      if (payer !== undefined) {
        await rpc.search.prepare({
          importRecent,
          kind,
          mailboxId,
          payer,
        });
      }
    },
    onError: (error) => {
      toastError(error, {
        boundary: "semantic-search-indexing",
        fallback: "Could not change search indexing. Try again.",
      });
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({
        exact: true,
        queryKey: ["mailbox", mailboxId, "semantic-index-status", kind],
      });
    },
  });
};

export const useSemanticSearch = ({
  active,
  kind,
  mailboxId,
  poll,
  submitted,
}: {
  active: boolean;
  kind: SemanticSearchKind;
  mailboxId: string;
  poll: boolean;
  submitted: SubmittedSemanticSearch | null;
}) => {
  const queryClient = useQueryClient();
  const { payer, preparation } = useSemanticSearchPreparation({
    active,
    kind,
    mailboxId,
    poll,
  });
  const indexing = useSemanticIndexingActions({
    importRecent: preparation.data?.canImport,
    kind,
    mailboxId,
    payer: payer.data?.payer,
  });
  const searchKey = [
    "mailbox",
    mailboxId,
    "semantic-history",
    { kind, ...submitted },
  ];
  const search = useQuery({
    enabled: active && submitted !== null && payer.data !== undefined,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      if (submitted === null || payer.data === undefined) {
        throw new Error("Submit a search first.");
      }
      try {
        return await rpc.search.history(
          { kind, mailboxId, payer: payer.data.payer, query: submitted.query },
          { signal }
        );
      } catch (error) {
        if (!signal.aborted) {
          toastError(error, {
            boundary: "semantic-search",
            fallback:
              kind === "mail"
                ? "Could not find related emails. Try again."
                : "Could not search your conversations. Try again.",
          });
        }
        throw error;
      }
    },
    queryKey: searchKey,
    refetchOnMount: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: "static",
  });
  const coverage =
    preparation.data !== undefined &&
    preparation.dataUpdatedAt > search.dataUpdatedAt
      ? preparation.data
      : search.data?.coverage;
  return {
    cancelSearch: async () => {
      await queryClient.cancelQueries({ exact: true, queryKey: searchKey });
    },
    coverage,
    coverageReady:
      coverage !== undefined &&
      coverage.indexedSources >= coverage.totalSources,
    indexing,
    kind,
    payer,
    preparation,
    search,
  };
};

export type SemanticSearchState = ReturnType<typeof useSemanticSearch>;
