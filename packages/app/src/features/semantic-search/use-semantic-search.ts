"use client";

import { toastError } from "@quieter/app/lib/error-toast";
import { rpc } from "@quieter/app/lib/orpc";
import { useMutation, useQuery } from "@tanstack/react-query";

export type SemanticSearchKind = "chat" | "mail";
export type SemanticSearchItem = Awaited<
  ReturnType<typeof rpc.search.history>
>["items"][number];
export type SubmittedSemanticSearch = { query: string; request: number };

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
  const search = useQuery({
    enabled: submitted !== null,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      if (submitted === null) {
        throw new Error("Submit a search first.");
      }
      try {
        return await rpc.search.history(
          { kind, mailboxId, query: submitted.query },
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
    queryKey: [
      "mailbox",
      mailboxId,
      "semantic-history",
      { kind, ...submitted },
    ],
    refetchOnMount: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: "static",
  });
  const preparation = useQuery({
    enabled: active && submitted !== null,
    queryFn: async ({ signal }) =>
      await rpc.search.status({ kind, mailboxId }, { signal }),
    queryKey: ["mailbox", mailboxId, "semantic-index-status", kind],
    refetchInterval: active ? 5000 : false,
    retry: false,
  });
  const prepareMail = useMutation({
    mutationFn: async () => await rpc.search.prepareMail({ mailboxId }),
    onError: (error) => {
      toastError(error, {
        boundary: "semantic-mail-prepare",
        fallback: "Could not prepare recent mail. Try again.",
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
    preparation.data.importRequested &&
    !preparation.data.importComplete;
  const isLimitedToSavedMail =
    kind === "mail" &&
    (preparation.data?.canImport ?? search.data?.retainedOnly) === true &&
    preparation.data?.importComplete !== true;

  return {
    coverage,
    coverageReady:
      coverage !== undefined &&
      coverage.indexedSources >= coverage.totalSources,
    isImportingMail,
    isLimitedToSavedMail,
    kind,
    pausePreparation,
    preparation,
    prepareMail,
    search,
  };
};

export type SemanticSearchState = ReturnType<typeof useSemanticSearch>;
