"use client";

import { toastError } from "@quieter/app/lib/error-toast";
import { rpc } from "@quieter/app/lib/orpc";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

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

export const useSemanticSearch = ({
  active,
  kind,
  mailboxId,
  submitted,
}: {
  active: boolean;
  kind: SemanticSearchKind;
  mailboxId: string;
  submitted: SubmittedSemanticSearch | null;
}) => {
  const queryClient = useQueryClient();
  const payer = useSemanticSearchPayer(mailboxId, active);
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
  const preparation = useQuery({
    enabled: active,
    queryFn: async ({ signal }) =>
      await rpc.search.status({ kind, mailboxId }, { signal }),
    queryKey: ["mailbox", mailboxId, "semantic-index-status", kind],
    refetchInterval: (query) =>
      active && query.state.data?.active === true && !query.state.data.complete
        ? 5000
        : false,
    retry: false,
  });
  const prepare = useMutation({
    mutationFn: async (importRecent: boolean) => {
      if (payer.data === undefined) {
        throw new Error("Review the AI balance first.");
      }
      return await rpc.search.prepare({
        importRecent,
        kind,
        mailboxId,
        payer: payer.data.payer,
      });
    },
    onError: (error) => {
      toastError(error, {
        boundary: "semantic-mail-prepare",
        fallback: "Could not start search preparation. Try again.",
      });
    },
    onSuccess: async () => {
      await preparation.refetch();
    },
  });
  const pausePreparation = useMutation({
    mutationFn: async () => await rpc.search.pause({ kind, mailboxId }),
    onError: (error) => {
      toastError(error, {
        boundary: "semantic-index-pause",
        fallback: "Could not stop preparation. Try again.",
      });
    },
    onSuccess: async () => {
      await preparation.refetch();
    },
  });
  const coverage =
    preparation.data !== undefined &&
    preparation.dataUpdatedAt > search.dataUpdatedAt
      ? preparation.data
      : search.data?.coverage;
  const isImportingMail =
    kind === "mail" &&
    preparation.data?.canImport === true &&
    preparation.data.active &&
    preparation.data.importRequested &&
    !preparation.data.importComplete;
  const isLimitedToSavedMail =
    kind === "mail" &&
    (preparation.data?.canImport ?? search.data?.retainedOnly) === true;

  return {
    cancelSearch: async () => {
      await queryClient.cancelQueries({ exact: true, queryKey: searchKey });
    },
    coverage,
    coverageReady:
      coverage !== undefined &&
      coverage.indexedSources >= coverage.totalSources,
    isImportingMail,
    isLimitedToSavedMail,
    kind,
    pausePreparation,
    payer,
    preparation,
    prepare,
    search,
  };
};

export type SemanticSearchState = ReturnType<typeof useSemanticSearch>;
