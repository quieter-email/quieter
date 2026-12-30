"use client";

import { describeActionError, toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import { OLDER_MAIL_PREVIEW_TTL_MS } from "@quieter/mail/search";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, useEffect } from "react";

import { priceOlderMail, validOlderMailRange } from "../domain/older-mail";
import type { OlderMailReview } from "../domain/older-mail";

const RUNNING_POLL_MS = 5000;
const PREVIEW_FRESH_MS = (OLDER_MAIL_PREVIEW_TTL_MS * 2) / 3;

export const olderMailQueryOptions = (mailboxId: string) =>
  orpc.search.olderMail.queryOptions({ input: { mailboxId } });

/** Undefined until loaded, then how far back a feature reaches. */
export const useOlderMailCoverage = (mailboxId: string, enabled: boolean) =>
  useQuery({ ...olderMailQueryOptions(mailboxId), enabled }).data;

const getError = (error: unknown, fallback: string) =>
  error === null ? null : describeActionError(error, { fallback }).message;
export const useOlderMailFunding = (
  mailboxId: string,
  amount: number | null
) => {
  const requested = Math.round((amount ?? 0) * 100_000_000);
  const [amountMicroCents, setAmountMicroCents] = useState(requested);
  useEffect(() => {
    const timer = setTimeout(() => {
      setAmountMicroCents(requested);
    }, 200);
    return () => {
      clearTimeout(timer);
    };
  }, [requested]);
  const ready = requested > 0 && requested === amountMicroCents;
  const query = useQuery({
    ...orpc.search.olderMailFunding.queryOptions({
      input: { amountMicroCents, mailboxId },
    }),
    enabled: ready,
    refetchInterval: (state) =>
      state.state.data?.approved === false ? 30_000 : false,
    retry: false,
    staleTime: 0,
  });
  return {
    data: ready && !query.isFetching && !query.isError ? query.data : undefined,
    error: ready ? getError(query.error, "Could not check the balance.") : null,
    retry: query.refetch,
  };
};
export const useOlderMail = (mailboxId: string) => {
  const queryClient = useQueryClient();
  const [review, setReview] = useState<OlderMailReview | null>(null);
  const olderMail = useQuery({
    ...olderMailQueryOptions(mailboxId),
    refetchInterval: (query) =>
      query.state.data?.run?.state === "running" ? RUNNING_POLL_MS : false,
  });
  const range = review?.range ?? 30;
  const [custom, setCustom] = useState(range);
  useEffect(() => {
    const timer = setTimeout(() => {
      setCustom(range);
    }, 350);
    return () => {
      clearTimeout(timer);
    };
  }, [range]);
  const ready =
    review !== null &&
    validOlderMailRange(range, new Date(olderMail.dataUpdatedAt)) &&
    (typeof range !== "object" || range === custom);
  const preview = useQuery({
    ...orpc.search.previewOlderMail.queryOptions({
      input: { mailboxId, range: ready ? range : 30 },
    }),
    enabled: ready,
    refetchInterval: (query) =>
      query.state.data?.searchSetupPending === true ? 30_000 : PREVIEW_FRESH_MS,
    refetchOnWindowFocus: false,
    select: (quote) => priceOlderMail(quote, review?.features ?? []),
    staleTime: PREVIEW_FRESH_MS / 2,
  });
  const refreshStatus = async () => {
    await queryClient.invalidateQueries({
      queryKey: orpc.search.olderMailFunding.key({ input: { mailboxId } }),
    });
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
    preview: {
      data: ready ? preview.data : undefined,
      isFetching: preview.isFetching,
      refetch: preview.refetch,
    },
    previewError: ready
      ? getError(preview.error, "Could not estimate the cost.")
      : null,
    review,
    setReview,
    start,
  };
};
