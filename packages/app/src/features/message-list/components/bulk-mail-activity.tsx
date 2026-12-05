"use client";

import {
  Alert02Icon,
  Cancel01Icon,
  Tick01Icon,
} from "@hugeicons/core-free-icons";
import type { BulkMailJob } from "@quieter/mail/bulk-jobs";
import {
  AlertDialog,
  AlertDialogBody,
  AlertDialogCloseButton,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@quieter/ui/alert-dialog";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { useDateTimePreferences } from "@quieter/ui/date-time-preferences";
import {
  Dialog,
  DialogBody,
  DialogCloseButton,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@quieter/ui/dialog";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Pill } from "@quieter/ui/pill";
import {
  Progress,
  ProgressIndicator,
  ProgressTrack,
} from "@quieter/ui/progress";
import { Surface } from "@quieter/ui/surface";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import {
  bulkMailActionNeedsReview,
  bulkMailFolderNames,
  describeBulkMailAction,
  describeBulkMailJob,
  formatBulkCount,
  formatMessageCount,
  getBulkMailJobControls,
  isBulkMailJobActive,
} from "../domain/bulk-mail-jobs";
import type { BulkMailJobOperation } from "../domain/bulk-mail-jobs";
import type { useBulkMailJobs } from "./use-bulk-mail-jobs";

const RECENT_JOB_WINDOW_MS = 60 * 60 * 1000;
const MAX_INLINE_JOBS = 2;

type BulkMailJobs = ReturnType<typeof useBulkMailJobs>;

const controlLabels: Record<BulkMailJobOperation, string> = {
  pause: "Pause",
  resume: "Resume",
  stop: "Stop",
};

const formatJobTimestamp = (iso: string, timeFormat: "12h" | "24h") =>
  new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    hour: "numeric",
    hour12: timeFormat === "12h",
    minute: "2-digit",
    month: "short",
    timeZoneName: "short",
    year: "numeric",
  }).format(new Date(iso));

const BulkMailJobControls = ({
  canReview,
  control,
  job,
  onDismiss,
  onReview,
  pendingControl,
  showDismiss,
}: {
  canReview: boolean;
  control: BulkMailJobs["control"];
  job: BulkMailJob;
  onDismiss?: () => void;
  onReview: () => void;
  pendingControl: BulkMailJobs["pendingControl"];
  showDismiss: boolean;
}) => {
  const isJobPending = pendingControl?.jobId === job.id;
  const active = isBulkMailJobActive(job.status);

  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {canReview && (
        <Button
          disabled={isJobPending}
          onClick={onReview}
          size="sm"
          type="button"
        >
          Review
        </Button>
      )}
      {getBulkMailJobControls(job.status).map((operation) => {
        const isThisOperationPending =
          isJobPending && pendingControl?.operation === operation;
        return (
          <Button
            disabled={isJobPending}
            key={operation}
            onClick={() => {
              control.mutate({ jobId: job.id, operation });
            }}
            pending={isThisOperationPending}
            size="sm"
            type="button"
            variant="secondary"
          >
            {operation === "stop" && job.status === "ready"
              ? "Discard"
              : controlLabels[operation]}
          </Button>
        );
      })}
      {showDismiss && !active && onDismiss !== undefined && (
        <IconButtonTooltip label="Dismiss">
          <Button
            aria-label="Dismiss"
            onClick={onDismiss}
            size="icon-sm"
            type="button"
            variant="ghost"
          >
            <Icon aria-hidden icon={Cancel01Icon} />
          </Button>
        </IconButtonTooltip>
      )}
    </div>
  );
};

const BulkMailReviewDialog = ({
  control,
  job,
  labelNames,
  mailboxLabel,
  mailboxProvider,
  onOpenChange,
  pendingControl,
}: {
  control: BulkMailJobs["control"];
  job: BulkMailJob | null;
  labelNames: ReadonlyMap<string, string>;
  mailboxLabel: string | null;
  mailboxProvider: "gmail" | "managed";
  onOpenChange: (open: boolean) => void;
  pendingControl: BulkMailJobs["pendingControl"];
}) => {
  const { timeFormat } = useDateTimePreferences();
  const copy =
    job === null ? null : describeBulkMailAction(job.action, labelNames);
  const destructive = job !== null && bulkMailActionNeedsReview(job.action);
  const query = job?.scope.query.trim() ?? "";
  const labelId = job?.scope.labelId;
  const labelName = labelId === undefined ? undefined : labelNames.get(labelId);
  const isStarting =
    job !== null &&
    pendingControl?.jobId === job.id &&
    pendingControl.operation === "start";

  return (
    <AlertDialog
      onOpenChange={(open) => {
        if (!isStarting) {
          onOpenChange(open);
        }
      }}
      open={job !== null}
    >
      <AlertDialogContent>
        {job !== null && copy !== null && (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {copy.imperative(formatMessageCount(job.matched))}?
              </AlertDialogTitle>
              <AlertDialogDescription>
                {job.action.kind === "move-trash" &&
                  "Messages can be restored while they are in Trash."}
                {job.action.kind === "move-spam" &&
                  "You can move them back from Spam later."}
                {!destructive &&
                  "This runs in the background. You can pause or stop it at any time."}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogBody spacing="3">
              <Surface padding="snug" variant="detail">
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-body-sm">
                  {mailboxLabel !== null && (
                    <>
                      <dt className="text-muted-fg">Mailbox</dt>
                      <dd className="truncate text-fg">{mailboxLabel}</dd>
                    </>
                  )}
                  <dt className="text-muted-fg">Folder</dt>
                  <dd className="text-fg">
                    {bulkMailFolderNames[job.scope.folder]}
                  </dd>
                  {labelId !== undefined && (
                    <>
                      <dt className="text-muted-fg">Label</dt>
                      <dd className="break-words text-fg">
                        {labelName ?? "Selected label"}
                      </dd>
                    </>
                  )}
                  <dt className="text-muted-fg">Search</dt>
                  <dd className="break-words text-fg">
                    {query === "" ? "All messages in this scope" : query}
                  </dd>
                  <dt className="text-muted-fg">Matched</dt>
                  <dd className="text-fg">{formatMessageCount(job.matched)}</dd>
                  <dt className="text-muted-fg">Search fixed at</dt>
                  <dd className="text-fg">
                    <time dateTime={job.cutoffAt}>
                      {formatJobTimestamp(job.cutoffAt, timeFormat)}
                    </time>
                  </dd>
                </dl>
              </Surface>
              {job.action.kind === "move-trash" &&
                mailboxProvider === "gmail" && (
                  <div className="flex items-start gap-2.5 rounded-md bg-destructive/10 p-3 text-body-sm text-destructive">
                    <Icon
                      aria-hidden
                      className="mt-0.5 shrink-0"
                      icon={Alert02Icon}
                      size={16}
                    />
                    <div className="min-w-0 space-y-1">
                      <p className="font-medium">
                        Gmail keeps each message in Trash for up to 30 days
                      </p>
                      <p className="text-caption">
                        The time starts when each message moves to Trash.
                      </p>
                    </div>
                  </div>
                )}
              <div className="space-y-1.5">
                <Text size="caption" tone="muted" weight="medium">
                  How this job handles changes
                </Text>
                <ul className="space-y-1 text-caption text-muted-fg">
                  <li className="flex items-start gap-2">
                    <Icon
                      aria-hidden
                      className="mt-0.5 shrink-0"
                      icon={Tick01Icon}
                      size={13}
                    />
                    <span>
                      Individual messages only. Newer replies in the same
                      conversation stay where they are.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Icon
                      aria-hidden
                      className="mt-0.5 shrink-0"
                      icon={Tick01Icon}
                      size={13}
                    />
                    <span>Drafts stay out of this job.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Icon
                      aria-hidden
                      className="mt-0.5 shrink-0"
                      icon={Tick01Icon}
                      size={13}
                    />
                    <span>
                      Messages with conflicting changes detected before a batch
                      starts are skipped.
                    </span>
                  </li>
                </ul>
              </div>
            </AlertDialogBody>
            <AlertDialogFooter>
              <AlertDialogCloseButton disabled={isStarting} variant="secondary">
                Cancel
              </AlertDialogCloseButton>
              <Button
                onClick={() => {
                  control.mutate(
                    { jobId: job.id, operation: "start" },
                    {
                      onSuccess: () => {
                        onOpenChange(false);
                      },
                    }
                  );
                }}
                pending={isStarting}
                pendingLabel="Starting…"
                variant={destructive ? "destructive" : "default"}
              >
                {copy.imperative(formatBulkCount(job.matched))}
              </Button>
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
};

const BulkMailJobRow = ({
  control,
  job,
  labelNames,
  onDismiss,
  onReview,
  pendingControl,
}: {
  control: BulkMailJobs["control"];
  job: BulkMailJob;
  labelNames: ReadonlyMap<string, string>;
  onDismiss: () => void;
  onReview: () => void;
  pendingControl: BulkMailJobs["pendingControl"];
}) => {
  const summary = describeBulkMailJob(job, labelNames);
  const canReview = job.status === "ready" && job.matched > 0;
  const showProgress =
    summary.hasSealedTotal &&
    job.matched > 0 &&
    ["running", "paused", "stopping", "queued"].includes(job.status);

  return (
    <li className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-1.5 py-1">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex min-w-0 items-center gap-2">
          <Text size="sm" truncate weight="normal">
            {summary.title}
          </Text>
          <Pill size="xs" tone={summary.badgeTone}>
            {summary.badgeLabel}
          </Pill>
        </div>
        <Text size="caption" tone="muted">
          {summary.detail}
        </Text>
        {showProgress && (
          <Progress
            aria-label={summary.title}
            max={job.matched}
            value={job.processed}
          >
            <ProgressTrack>
              <ProgressIndicator />
            </ProgressTrack>
          </Progress>
        )}
        <output aria-live="polite" className="sr-only">
          {summary.announcement}
        </output>
      </div>
      <BulkMailJobControls
        canReview={canReview}
        control={control}
        job={job}
        onDismiss={onDismiss}
        onReview={onReview}
        pendingControl={pendingControl}
        showDismiss
      />
    </li>
  );
};

const BulkMailActivityDialog = ({
  control,
  focusedJobId,
  jobs,
  labelNames,
  mailboxLabel,
  onOpenChange,
  onReview,
  open,
  pendingControl,
}: {
  control: BulkMailJobs["control"];
  focusedJobId: string | null;
  jobs: readonly BulkMailJob[];
  labelNames: ReadonlyMap<string, string>;
  mailboxLabel: string | null;
  onOpenChange: (open: boolean) => void;
  onReview: (jobId: string) => void;
  open: boolean;
  pendingControl: BulkMailJobs["pendingControl"];
}) => {
  const { timeFormat } = useDateTimePreferences();
  const listRef = useRef<HTMLUListElement>(null);

  useEffect((): (() => void) | undefined => {
    if (!open || focusedJobId === null) {
      return undefined;
    }
    const frame = requestAnimationFrame(() => {
      const target = listRef.current?.querySelector<HTMLElement>(
        `[data-bulk-job-id="${CSS.escape(focusedJobId)}"]`
      );
      if (target === null || target === undefined) {
        return;
      }
      target.scrollIntoView({ block: "nearest" });
      target.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [focusedJobId, jobs.length, open]);

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Bulk activity</DialogTitle>
          <DialogDescription>
            {mailboxLabel === null
              ? "Recent and active bulk actions for this mailbox."
              : `Recent and active bulk actions for ${mailboxLabel}.`}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="max-h-[60dvh] overflow-y-auto" spacing="3">
          {jobs.length === 0 ? (
            <Text size="sm" tone="muted">
              No bulk actions yet.
            </Text>
          ) : (
            <ul className="space-y-2" ref={listRef}>
              {jobs.map((job) => {
                const isFocused = focusedJobId === job.id;
                const summary = describeBulkMailJob(job, labelNames);
                const canReview = job.status === "ready" && job.matched > 0;
                const showProgress =
                  summary.hasSealedTotal &&
                  job.matched > 0 &&
                  ["running", "paused", "stopping", "queued"].includes(
                    job.status
                  );
                const query = job.scope.query.trim();
                let matchedCounter: string | null = null;
                if (summary.hasSealedTotal) {
                  matchedCounter = `${formatBulkCount(job.matched)} matched`;
                } else if (job.status === "preparing" && job.matched > 0) {
                  matchedCounter = `${formatBulkCount(job.matched)} found so far`;
                }
                const counters = [
                  matchedCounter,
                  job.changed > 0
                    ? `${formatBulkCount(job.changed)} changed`
                    : null,
                  job.skipped > 0
                    ? `${formatBulkCount(job.skipped)} skipped`
                    : null,
                  job.failed > 0
                    ? `${formatBulkCount(job.failed)} failed`
                    : null,
                  job.uncertain > 0
                    ? `${formatBulkCount(job.uncertain)} confirming`
                    : null,
                ].filter((entry) => entry !== null);

                return (
                  <li key={job.id}>
                    <div
                      className={cn("rounded-md outline-hidden", {
                        "ring-1 ring-ring": isFocused,
                      })}
                      data-bulk-job-id={job.id}
                      tabIndex={isFocused ? -1 : undefined}
                    >
                      <Surface padding="snug" variant="detail">
                        <div className="space-y-2">
                          <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex min-w-0 items-center gap-2">
                                <Text size="sm" truncate weight="normal">
                                  {summary.title}
                                </Text>
                                <Pill size="xs" tone={summary.badgeTone}>
                                  {summary.badgeLabel}
                                </Pill>
                              </div>
                              <Text size="caption" tone="muted">
                                {summary.detail}
                              </Text>
                            </div>
                            <BulkMailJobControls
                              canReview={canReview}
                              control={control}
                              job={job}
                              onReview={() => {
                                onReview(job.id);
                              }}
                              pendingControl={pendingControl}
                              showDismiss={false}
                            />
                          </div>
                          {showProgress && (
                            <Progress
                              aria-label={summary.title}
                              max={job.matched}
                              value={job.processed}
                            >
                              <ProgressTrack>
                                <ProgressIndicator />
                              </ProgressTrack>
                            </Progress>
                          )}
                          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-caption">
                            <dt className="text-muted-fg">Scope</dt>
                            <dd className="break-words text-fg">
                              {bulkMailFolderNames[job.scope.folder]}
                              {query === "" ? "" : `, ${query}`}
                            </dd>
                            <dt className="text-muted-fg">Cutoff</dt>
                            <dd className="text-fg">
                              <time dateTime={job.cutoffAt}>
                                {formatJobTimestamp(job.cutoffAt, timeFormat)}
                              </time>
                            </dd>
                            {counters.length > 0 && (
                              <>
                                <dt className="text-muted-fg">Counts</dt>
                                <dd className="text-fg tabular-nums">
                                  {counters.join(", ")}
                                </dd>
                              </>
                            )}
                          </dl>
                        </div>
                      </Surface>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </DialogBody>
        <DialogFooter>
          <DialogCloseButton variant="default">Close</DialogCloseButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export const BulkMailActivity = ({
  activityOpen,
  control,
  dataUpdatedAt,
  focusedJobId = null,
  focusedJobStatus,
  isRetryingFocusedJob = false,
  jobs,
  labelNames,
  mailboxLabel,
  mailboxProvider,
  onActivityOpenChange,
  onClearFocusedJob,
  onRetryFocusedJob,
  pendingControl,
}: Pick<
  BulkMailJobs,
  | "control"
  | "dataUpdatedAt"
  | "focusedJobStatus"
  | "jobs"
  | "labelNames"
  | "pendingControl"
> & {
  activityOpen: boolean;
  focusedJobId?: string | null;
  isRetryingFocusedJob?: boolean;
  mailboxLabel: string | null;
  mailboxProvider: "gmail" | "managed";
  onActivityOpenChange: (open: boolean) => void;
  onClearFocusedJob?: () => void;
  onRetryFocusedJob?: BulkMailJobs["handleRetryFocusedJob"];
}) => {
  const [dismissedIds, setDismissedIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const [reviewJobId, setReviewJobId] = useState<string | null>(null);
  const handledFocusRef = useRef<string | null>(null);
  const normalizedFocusedJobId =
    (focusedJobId?.trim() ?? "") === "" ? null : (focusedJobId?.trim() ?? null);
  const focusedJob =
    normalizedFocusedJobId === null
      ? undefined
      : jobs.find((job) => job.id === normalizedFocusedJobId);

  const revealFocusedJob = useEffectEvent(() => {
    if (normalizedFocusedJobId === null) {
      handledFocusRef.current = null;
      return;
    }
    if (focusedJobStatus === "missing") {
      const missingKey = `missing:${normalizedFocusedJobId}`;
      if (handledFocusRef.current !== missingKey) {
        handledFocusRef.current = missingKey;
        toast.info("That bulk action could not be found in this mailbox.");
        onClearFocusedJob?.();
      }
      return;
    }
    if (focusedJob === undefined) {
      return;
    }
    const mode =
      focusedJob.status === "ready" && focusedJob.matched > 0
        ? "review"
        : "activity";
    const key = `${focusedJob.id}:${mode}`;
    if (mode === "review" && handledFocusRef.current !== key) {
      handledFocusRef.current = key;
      onActivityOpenChange(false);
      setReviewJobId(focusedJob.id);
    } else if (
      mode === "activity" &&
      handledFocusRef.current?.startsWith(`${focusedJob.id}:`) !== true
    ) {
      handledFocusRef.current = key;
      onActivityOpenChange(true);
    }
  });

  useEffect(() => {
    revealFocusedJob();
  }, [focusedJob, focusedJobStatus, normalizedFocusedJobId]);

  const recentSince =
    dataUpdatedAt > 0 ? dataUpdatedAt - RECENT_JOB_WINDOW_MS : 0;
  const visibleJobs = jobs.filter(
    (job) =>
      job.id === normalizedFocusedJobId ||
      (!dismissedIds.has(job.id) &&
        (isBulkMailJobActive(job.status) ||
          Date.parse(job.updatedAt) >= recentSince))
  );
  const orderedVisibleJobs =
    focusedJob === undefined
      ? visibleJobs
      : [focusedJob, ...visibleJobs.filter((job) => job.id !== focusedJob.id)];
  const displayedJobs = orderedVisibleJobs.slice(0, MAX_INLINE_JOBS);
  const hasMoreActivity = jobs.length > displayedJobs.length;
  const reviewJob =
    jobs.find((job) => job.id === reviewJobId && job.status === "ready") ??
    null;

  return (
    <>
      {(displayedJobs.length > 0 || focusedJobStatus === "error") && (
        <section aria-label="Bulk activity">
          <Surface padding="compact">
            <div className="space-y-1">
              {focusedJobStatus === "error" && (
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-1.5 py-1">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <Text size="sm" weight="normal">
                      Could not load this bulk action
                    </Text>
                    <Text size="caption" tone="muted">
                      Check your connection and try again.
                    </Text>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {onRetryFocusedJob !== undefined && (
                      <Button
                        disabled={isRetryingFocusedJob}
                        onClick={() => {
                          void onRetryFocusedJob();
                        }}
                        pending={isRetryingFocusedJob}
                        pendingLabel="Retrying…"
                        size="sm"
                        type="button"
                        variant="secondary"
                      >
                        Retry
                      </Button>
                    )}
                    {onClearFocusedJob !== undefined && (
                      <IconButtonTooltip label="Dismiss">
                        <Button
                          aria-label="Dismiss"
                          onClick={onClearFocusedJob}
                          size="icon-sm"
                          type="button"
                          variant="ghost"
                        >
                          <Icon aria-hidden icon={Cancel01Icon} />
                        </Button>
                      </IconButtonTooltip>
                    )}
                  </div>
                </div>
              )}
              {displayedJobs.length > 0 && (
                <ul className="space-y-1">
                  {displayedJobs.map((job) => (
                    <BulkMailJobRow
                      control={control}
                      job={job}
                      key={job.id}
                      labelNames={labelNames}
                      onDismiss={() => {
                        setDismissedIds(
                          (current) => new Set([...current, job.id])
                        );
                        if (job.id === normalizedFocusedJobId) {
                          onClearFocusedJob?.();
                        }
                      }}
                      onReview={() => {
                        setReviewJobId(job.id);
                      }}
                      pendingControl={pendingControl}
                    />
                  ))}
                </ul>
              )}
              {hasMoreActivity && (
                <div className="flex justify-end px-1.5 pt-0.5">
                  <Button
                    onClick={() => {
                      onActivityOpenChange(true);
                    }}
                    size="xs"
                    type="button"
                    variant="ghost"
                  >
                    All activity ({formatBulkCount(jobs.length)})
                  </Button>
                </div>
              )}
            </div>
          </Surface>
        </section>
      )}
      <BulkMailActivityDialog
        control={control}
        focusedJobId={normalizedFocusedJobId}
        jobs={jobs}
        labelNames={labelNames}
        mailboxLabel={mailboxLabel}
        onOpenChange={(open) => {
          onActivityOpenChange(open);
          if (!open && focusedJob !== undefined) {
            onClearFocusedJob?.();
          }
        }}
        onReview={(jobId) => {
          if (
            normalizedFocusedJobId !== null &&
            jobId !== normalizedFocusedJobId
          ) {
            onClearFocusedJob?.();
          }
          onActivityOpenChange(false);
          setReviewJobId(jobId);
        }}
        open={activityOpen}
        pendingControl={pendingControl}
      />
      <BulkMailReviewDialog
        control={control}
        job={reviewJob}
        labelNames={labelNames}
        mailboxLabel={mailboxLabel}
        mailboxProvider={mailboxProvider}
        onOpenChange={(open) => {
          if (!open) {
            if (
              reviewJobId !== null &&
              reviewJobId === normalizedFocusedJobId
            ) {
              onClearFocusedJob?.();
            }
            setReviewJobId(null);
          }
        }}
        pendingControl={pendingControl}
      />
    </>
  );
};

export const BulkMailScopeNotice = ({
  allMatching,
  folderName,
  hasSearch,
  loadedCount,
  onSelectAllMatching,
  onSelectLoaded,
  unavailableReason,
}: {
  allMatching: boolean;
  folderName: string;
  hasSearch: boolean;
  loadedCount: number;
  onSelectAllMatching: () => void;
  onSelectLoaded: () => void;
  unavailableReason: string | null;
}) => {
  let summary = `All ${formatBulkCount(loadedCount)} loaded conversations are selected.`;
  if (allMatching) {
    summary = hasSearch
      ? `All matching messages in ${folderName} for this search are selected, including mail that isn't loaded.`
      : `All matching messages in ${folderName} are selected, including mail that isn't loaded.`;
  } else if (unavailableReason !== null) {
    summary = `${summary} ${unavailableReason}`;
  }

  return (
    <Surface padding="compact">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <output
          aria-live="polite"
          className="block min-w-0 flex-1 px-1.5 text-body-sm text-muted-fg"
        >
          {summary}
        </output>
        <Button
          className="shrink-0"
          disabled={!allMatching && unavailableReason !== null}
          onClick={allMatching ? onSelectLoaded : onSelectAllMatching}
          size="sm"
          type="button"
          variant="secondary"
        >
          {allMatching ? "Select loaded only" : "Select all matching messages"}
        </Button>
      </div>
    </Surface>
  );
};
