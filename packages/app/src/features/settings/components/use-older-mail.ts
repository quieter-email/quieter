"use client";

import { describeActionError, toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import { OLDER_MAIL_PREVIEW_TTL_MS } from "@quieter/mail/search";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useState } from "react";

import { priceOlderMail } from "../domain/older-mail";
import type { OlderMailReview } from "../domain/older-mail";

const RUNNING_POLL_MS = 5000;
const PREVIEW_FRESH_MS = (OLDER_MAIL_PREVIEW_TTL_MS * 2) / 3;

const olderMailQueryOptions = (mailboxId: string) =>
  orpc.search.olderMail.queryOptions({ input: { mailboxId } });

/** Undefined until loaded, then how far back a feature reaches. */
export const useOlderMailCoverage = (mailboxId: string, enabled: boolean) =>
  useQuery({ ...olderMailQueryOptions(mailboxId), enabled }).data?.coverage;

const getError = (error: unknown, fallback: string) =>
  error === null ? null : describeActionError(error, { fallback }).message;
export const useOlderMail = (mailboxId: string) => {
  const queryClient = useQueryClient();
  const [review, setReview] = useState<OlderMailReview | null>(null);
  const olderMail = useQuery({
    ...olderMailQueryOptions(mailboxId),
    refetchInterval: (query) =>
      query.state.data?.run?.state === "running" ? RUNNING_POLL_MS : false,
  });
  const preview = useQuery({
    ...orpc.search.previewOlderMail.queryOptions({
      input: { days: review?.days ?? 30, mailboxId },
    }),
    enabled: review !== null,
    placeholderData: keepPreviousData,
    refetchInterval: PREVIEW_FRESH_MS,
    refetchOnWindowFocus: false,
    select: (quote) => priceOlderMail(quote, review?.features ?? []),
    staleTime: PREVIEW_FRESH_MS / 2,
  });
  const refreshStatus = async () => {
    await queryClient.invalidateQueries({
      queryKey: olderMailQueryOptions(mailboxId).queryKey,
    });
  };
  const previewKey = orpc.search.previewOlderMail.key({ input: { mailboxId } });
  const start = useMutation(
    orpc.search.startOlderMail.mutationOptions({
      onError: async (error) => {
        toastError(error, {
          boundary: "older-mail",
          fallback: "Could not include older mail. Try again.",
        });
        await refreshStatus();
        await queryClient.invalidateQueries({ queryKey: previewKey });
      },
      onSuccess: async () => {
        await refreshStatus();
        setReview(null);
        await queryClient.invalidateQueries({
          queryKey: previewKey,
          refetchType: "none",
        });
      },
    })
  );
  const change = useMutation(
    orpc.search.changeOlderMail.mutationOptions({
      onError: (error) => {
        toastError(error, {
          boundary: "older-mail",
          fallback: "Could not update older mail. Try again.",
        });
      },
      onSettled: refreshStatus,
    })
  );
  return {
    change,
    error: getError(olderMail.error, "Could not load older mail."),
    olderMail,
    preview,
    previewError: getError(preview.error, "Could not estimate the cost."),
    review,
    setReview,
    start,
  };
};
