"use client";

import { ORPCError } from "@orpc/client";
import { toastError } from "@quieter/app/lib/error-toast";
import { labelsQueryOptions } from "@quieter/app/lib/mail/labels-query";
import {
  getGmailUnreadCountsQueryKey,
  getMailboxesQueryKey,
} from "@quieter/app/lib/mailboxes-query";
import { orpc, rpc } from "@quieter/app/lib/orpc";
import { shouldRetryOrpcError } from "@quieter/app/lib/orpc-errors";
import { bulkMailJobKeySchema } from "@quieter/mail/bulk-jobs";
import type {
  BulkMailAction,
  BulkMailControl,
  BulkMailJob,
} from "@quieter/mail/bulk-jobs";
import { toast } from "@quieter/ui/toast";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import {
  describeBulkMailJob,
  isBulkMailJobActive,
  isBulkMailJobPolling,
} from "../domain/bulk-mail-jobs";
import type { BulkMailFolder } from "../domain/bulk-mail-jobs";

const ACTIVE_JOB_POLL_MS = 2000;

export type FocusedBulkMailJobStatus =
  | "error"
  | "found"
  | "idle"
  | "loading"
  | "missing";

const upsertBulkMailJob = (
  jobs: readonly BulkMailJob[] | undefined,
  next: BulkMailJob
): BulkMailJob[] => {
  if (jobs === undefined) {
    return [next];
  }
  return jobs.some((entry) => entry.id === next.id)
    ? jobs.map((entry) => (entry.id === next.id ? next : entry))
    : [next, ...jobs];
};

export const useBulkMailJobs = ({
  enabled,
  focusedJobId = null,
  mailboxId,
}: {
  enabled: boolean;
  focusedJobId?: string | null;
  mailboxId: string;
}) => {
  const queryClient = useQueryClient();
  const [reviewTarget, setReviewTarget] = useState<{
    jobId: string;
    mailboxId: string;
  } | null>(null);
  const listOptions = orpc.mail.bulkJobs.list.queryOptions({
    input: { mailboxId },
  });
  const labelsQuery = useQuery(labelsQueryOptions(mailboxId, enabled));
  const labelNames = useMemo(
    () =>
      new Map((labelsQuery.data ?? []).map((label) => [label.id, label.name])),
    [labelsQuery.data]
  );

  const jobsQuery = useQuery({
    ...listOptions,
    enabled,
    refetchInterval: (query) =>
      query.state.data?.some((job) => isBulkMailJobPolling(job)) === true
        ? ACTIVE_JOB_POLL_MS
        : false,
    refetchIntervalInBackground: false,
  });

  const normalizedFocusedJobId =
    (focusedJobId?.trim() ?? "") === "" ? null : (focusedJobId?.trim() ?? null);
  const parsedFocusedJobId =
    normalizedFocusedJobId === null
      ? null
      : bulkMailJobKeySchema.shape.jobId.safeParse(normalizedFocusedJobId);
  const validFocusedJobId =
    parsedFocusedJobId?.success === true ? parsedFocusedJobId.data : null;
  const isFocusedJobIdInvalid =
    normalizedFocusedJobId !== null && parsedFocusedJobId?.success !== true;

  const listJobs = jobsQuery.data;
  const focusedFromList =
    validFocusedJobId === null
      ? undefined
      : listJobs?.find((job) => job.id === validFocusedJobId);

  const focusedJobQuery = useQuery({
    ...orpc.mail.bulkJobs.get.queryOptions({
      input: {
        jobId: validFocusedJobId ?? "00000000-0000-0000-0000-000000000000",
        mailboxId,
      },
    }),
    enabled:
      enabled && validFocusedJobId !== null && focusedFromList === undefined,
    refetchInterval: (query) =>
      query.state.data !== undefined && isBulkMailJobPolling(query.state.data)
        ? ACTIVE_JOB_POLL_MS
        : false,
    refetchIntervalInBackground: false,
    retry: shouldRetryOrpcError,
  });

  const focusedFromGet =
    validFocusedJobId === null || focusedFromList !== undefined
      ? undefined
      : focusedJobQuery.data;

  const jobs = useMemo(() => {
    const base = listJobs ?? [];
    if (focusedFromGet === undefined) {
      return base;
    }
    return [
      focusedFromGet,
      ...base.filter((job) => job.id !== focusedFromGet.id),
    ];
  }, [focusedFromGet, listJobs]);

  let focusedJobStatus: FocusedBulkMailJobStatus = "idle";
  if (enabled && normalizedFocusedJobId !== null) {
    if (isFocusedJobIdInvalid) {
      focusedJobStatus = "missing";
    } else if (focusedFromList !== undefined || focusedFromGet !== undefined) {
      focusedJobStatus = "found";
    } else if (focusedJobQuery.isError) {
      focusedJobStatus =
        focusedJobQuery.error instanceof ORPCError &&
        focusedJobQuery.error.code === "NOT_FOUND"
          ? "missing"
          : "error";
    } else {
      focusedJobStatus = "loading";
    }
  }

  const previousSnapshotRef = useRef<{
    jobs: Map<string, BulkMailJob>;
    mailboxId: string;
  } | null>(null);

  const handleJobTransitions = useEffectEvent((currentJobs: BulkMailJob[]) => {
    const previous = previousSnapshotRef.current;
    const nextJobs = new Map(currentJobs.map((job) => [job.id, job]));
    if (previous === null || previous.mailboxId !== mailboxId) {
      previousSnapshotRef.current = { jobs: nextJobs, mailboxId };
      return;
    }

    let shouldRefreshMailbox = false;
    for (const job of currentJobs) {
      const prior = previous.jobs.get(job.id);
      if (prior === undefined) {
        continue;
      }
      if (prior.status === job.status) {
        if (
          job.status === "paused" &&
          prior.inFlight &&
          !job.inFlight &&
          (job.changed > prior.changed || job.uncertain > prior.uncertain)
        ) {
          shouldRefreshMailbox = true;
        }
        continue;
      }
      const { detail, title } = describeBulkMailJob(job, labelNames);
      if (
        prior.status === "preparing" &&
        job.status === "ready" &&
        job.matched > 0
      ) {
        toast.message(`${title}. Ready to review.`, {
          action: {
            label: "Review",
            onClick: () => {
              setReviewTarget({ jobId: job.id, mailboxId });
            },
          },
        });
        continue;
      }
      if (
        isBulkMailJobActive(prior.status) &&
        !isBulkMailJobActive(job.status)
      ) {
        if (job.status === "failed") {
          toast.error(`${title}. ${detail}`);
        } else if (
          job.status === "completed" &&
          job.changed > 0 &&
          job.failed === 0 &&
          job.uncertain === 0
        ) {
          toast.success(`${title}.`);
        } else {
          toast.message(`${title}. ${detail}`);
        }
        if (job.changed > 0 || job.uncertain > 0) {
          shouldRefreshMailbox = true;
        }
      }
    }

    previousSnapshotRef.current = { jobs: nextJobs, mailboxId };

    if (shouldRefreshMailbox) {
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ["messages", mailboxId] }),
        queryClient.invalidateQueries({
          queryKey: ["managed-label-counts", mailboxId],
        }),
        queryClient.invalidateQueries({ queryKey: getMailboxesQueryKey() }),
        queryClient.invalidateQueries({
          queryKey: getGmailUnreadCountsQueryKey(),
        }),
      ]);
    }
  });

  useEffect(() => {
    if (!enabled) {
      previousSnapshotRef.current = null;
      return;
    }
    if (listJobs !== undefined || focusedFromGet !== undefined) {
      handleJobTransitions(jobs);
    }
  }, [enabled, focusedFromGet, jobs, listJobs, mailboxId]);

  const syncJobInCaches = (job: BulkMailJob) => {
    const targetListKey = orpc.mail.bulkJobs.list.queryOptions({
      input: { mailboxId: job.mailboxId },
    }).queryKey;
    queryClient.setQueryData<BulkMailJob[]>(targetListKey, (current) =>
      upsertBulkMailJob(current, job)
    );
    const targetGetKey = orpc.mail.bulkJobs.get.queryOptions({
      input: { jobId: job.id, mailboxId: job.mailboxId },
    }).queryKey;
    if (queryClient.getQueryData(targetGetKey) !== undefined) {
      queryClient.setQueryData<BulkMailJob>(targetGetKey, job);
    }
  };

  const isPreparePendingRef = useRef(false);

  const prepare = useMutation({
    mutationFn: async ({
      action,
      autoStart,
      folder,
      labelId,
      query,
    }: {
      action: BulkMailAction;
      autoStart: boolean;
      folder: BulkMailFolder;
      labelId?: string;
      query: string;
    }) =>
      await rpc.mail.bulkJobs.prepare({
        action,
        autoStart,
        mailboxId,
        requestId: crypto.randomUUID(),
        scope: {
          excludedMessageIds: [],
          folder,
          ...(labelId === undefined ? {} : { labelId }),
          query,
        },
      }),
    onError: (error) => {
      toastError(error, {
        boundary: "bulk-mail-jobs",
        fallback: "Could not start this change. Please try again.",
      });
    },
    onSettled: () => {
      isPreparePendingRef.current = false;
    },
    onSuccess: syncJobInCaches,
  });

  const submitPrepare = (
    variables: Parameters<typeof prepare.mutate>[0],
    options?: { onSuccess?: (job: BulkMailJob) => void }
  ) => {
    if (prepare.isPending || isPreparePendingRef.current) {
      return;
    }
    isPreparePendingRef.current = true;
    prepare.mutate(variables, {
      onSuccess: options?.onSuccess,
    });
  };

  const control = useMutation({
    mutationFn: async ({
      jobId,
      operation,
    }: Pick<BulkMailControl, "jobId" | "operation">) =>
      await rpc.mail.bulkJobs.control({ jobId, mailboxId, operation }),
    onError: (error) => {
      toastError(error, {
        boundary: "bulk-mail-jobs",
        fallback: "Could not update this change. Please try again.",
      });
    },
    onSuccess: syncJobInCaches,
  });

  const pendingControl =
    control.isPending && control.variables !== undefined
      ? {
          jobId: control.variables.jobId,
          operation: control.variables.operation,
        }
      : null;

  const handleRetryFocusedJob = async () => {
    try {
      await focusedJobQuery.refetch({ throwOnError: true });
    } catch (error) {
      toastError(error, {
        boundary: "bulk-mail-job-link",
        fallback: "Could not load this bulk action. Try again.",
      });
    }
  };

  return {
    control,
    focusedJobStatus,
    handleRetryFocusedJob,
    isRetryingFocusedJob:
      focusedJobStatus === "error" && focusedJobQuery.isFetching,
    jobs,
    labelNames,
    pendingControl,
    preparePending: prepare.isPending,
    reviewJobId:
      reviewTarget?.mailboxId === mailboxId ? reviewTarget.jobId : null,
    setReviewJobId: (jobId: string | null) => {
      setReviewTarget(jobId === null ? null : { jobId, mailboxId });
    },
    submitPrepare,
  };
};
