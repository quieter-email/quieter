"use client";

import {
  Alert02Icon,
  Cancel01Icon,
  TaskDaily01Icon,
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
import {
  Drawer,
  DrawerBody,
  DrawerCloseButton,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@quieter/ui/drawer";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { entranceMotionVariants } from "@quieter/ui/motion";
import { Pill } from "@quieter/ui/pill";
import {
  Progress,
  ProgressIndicator,
  ProgressTrack,
} from "@quieter/ui/progress";
import { Surface } from "@quieter/ui/surface";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { useEffect, useEffectEvent, useRef, useSyncExternalStore } from "react";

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
  onReview,
  pendingControl,
}: {
  canReview: boolean;
  control: BulkMailJobs["control"];
  job: BulkMailJob;
  onReview: () => void;
  pendingControl: BulkMailJobs["pendingControl"];
}) => {
  const isJobPending = pendingControl?.jobId === job.id;
  const operations = getBulkMailJobControls(job.status);

  if (!canReview && operations.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-wrap justify-end gap-1.5 tray-controls">
      {operations.map((operation) => (
        <Button
          chrome="toolbar"
          disabled={isJobPending}
          key={operation}
          onClick={() => {
            control.mutate({ jobId: job.id, operation });
          }}
          pending={isJobPending && pendingControl?.operation === operation}
          size="sm"
          type="button"
          variant="secondary"
        >
          {operation === "stop" && job.status === "ready"
            ? "Discard"
            : controlLabels[operation]}
        </Button>
      ))}
      {canReview && (
        <Button
          chrome="toolbar"
          disabled={isJobPending}
          onClick={onReview}
          size="sm"
          type="button"
        >
          Review
        </Button>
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

const progressStatuses: ReadonlySet<BulkMailJob["status"]> = new Set([
  "paused",
  "queued",
  "running",
  "stopping",
]);

const getProgressPercent = (job: BulkMailJob) =>
  job.matched > 0
    ? Math.min(99, Math.round((job.processed / job.matched) * 100))
    : 0;

const BulkMailProgressRing = ({ percent }: { percent: number }) => (
  <svg aria-hidden className="-rotate-90" fill="none" viewBox="0 0 16 16">
    <circle
      className="opacity-25"
      cx="8"
      cy="8"
      r="6"
      stroke="currentColor"
      strokeWidth="2"
    />
    <circle
      className="transition-all duration-200 ease-out motion-reduce:transition-none"
      cx="8"
      cy="8"
      pathLength={100}
      r="6"
      stroke="currentColor"
      strokeDasharray={`${percent} 100`}
      strokeLinecap="round"
      strokeWidth="2"
    />
  </svg>
);

export const BulkMailActivityButton = ({
  jobs,
  labelNames,
  onOpen,
}: Pick<BulkMailJobs, "jobs" | "labelNames"> & { onOpen: () => void }) => {
  const progressJob =
    jobs.find((job) => job.status === "running" && job.matched > 0) ??
    jobs.find((job) => progressStatuses.has(job.status) && job.matched > 0);
  const attentionJob = jobs.find(
    (job) =>
      job.status === "preparing" || (job.status === "ready" && job.matched > 0)
  );
  const statusJob = progressJob ?? attentionJob;

  let status: string | null = null;
  if (progressJob !== undefined) {
    status =
      progressJob.status === "running"
        ? `${getProgressPercent(progressJob)}%`
        : progressJob.status;
  } else if (attentionJob?.status === "ready") {
    status = "ready to review";
  } else if (attentionJob !== undefined) {
    status = "counting";
  }
  const label = status === null ? "Bulk activity" : `Bulk activity, ${status}`;

  return (
    <div
      className={cn("flex self-stretch", entranceMotionVariants())}
      data-slot="bulk-activity-trigger"
    >
      <IconButtonTooltip label={label}>
        <Button
          aria-label={label}
          chrome="toolbar"
          onClick={onOpen}
          size="icon"
          type="button"
          variant="secondary"
        >
          <span
            className={cn("relative flex", {
              "text-muted-fg": progressJob?.status === "paused",
            })}
          >
            {progressJob === undefined ? (
              <Icon aria-hidden icon={TaskDaily01Icon} />
            ) : (
              <BulkMailProgressRing percent={getProgressPercent(progressJob)} />
            )}
            {attentionJob !== undefined && (
              <span
                aria-hidden
                className="absolute -end-1 -top-0.5 size-1.5 rounded-full bg-primary"
              />
            )}
          </span>
        </Button>
      </IconButtonTooltip>
      <output aria-live="polite" className="sr-only">
        {statusJob === undefined
          ? ""
          : describeBulkMailJob(statusJob, labelNames).announcement}
      </output>
    </div>
  );
};

const narrowViewportQuery = "(max-width: 639.98px)";

const subscribeToNarrowViewport = (onChange: () => void) => {
  const query = window.matchMedia(narrowViewportQuery);
  query.addEventListener("change", onChange);
  return () => {
    query.removeEventListener("change", onChange);
  };
};

const BulkMailActivityOverview = ({
  control,
  focusedJobId,
  jobs,
  labelNames,
  mailboxLabel,
  onOpenChange,
  onReview,
  open,
  pendingControl,
  reviewOpen,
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
  reviewOpen: boolean;
}) => {
  const { timeFormat } = useDateTimePreferences();
  const isNarrow = useSyncExternalStore(
    subscribeToNarrowViewport,
    () => window.matchMedia(narrowViewportQuery).matches,
    () => false
  );
  const listRef = useRef<HTMLUListElement>(null);
  const orderedJobs = [
    ...jobs.filter((job) => isBulkMailJobActive(job.status)),
    ...jobs.filter((job) => !isBulkMailJobActive(job.status)),
  ];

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

  const title = "Bulk activity";
  const description =
    mailboxLabel === null
      ? "Recent and active bulk actions for this mailbox."
      : `Recent and active bulk actions for ${mailboxLabel}.`;
  const content =
    orderedJobs.length === 0 ? (
      <Text size="sm" tone="muted">
        No bulk actions yet.
      </Text>
    ) : (
      <ul className="space-y-2" ref={listRef}>
        {orderedJobs.map((job) => {
          const isFocused = focusedJobId === job.id;
          const summary = describeBulkMailJob(job, labelNames);
          const canReview = job.status === "ready" && job.matched > 0;
          const showProgress =
            summary.hasSealedTotal &&
            job.matched > 0 &&
            progressStatuses.has(job.status);
          const query = job.scope.query.trim();
          let matchedCounter: string | null = null;
          if (summary.hasSealedTotal) {
            matchedCounter = `${formatBulkCount(job.matched)} matched`;
          } else if (job.status === "preparing" && job.matched > 0) {
            matchedCounter = `${formatBulkCount(job.matched)} found so far`;
          }
          const counters = [
            matchedCounter,
            job.changed > 0 ? `${formatBulkCount(job.changed)} changed` : null,
            job.skipped > 0 ? `${formatBulkCount(job.skipped)} skipped` : null,
            job.failed > 0 ? `${formatBulkCount(job.failed)} failed` : null,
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
                    <div className="flex min-w-0 items-start justify-between gap-2">
                      <Text size="sm" weight="normal">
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
                    <BulkMailJobControls
                      canReview={canReview}
                      control={control}
                      job={job}
                      onReview={() => {
                        onReview(job.id);
                      }}
                      pendingControl={pendingControl}
                    />
                  </div>
                </Surface>
              </div>
            </li>
          );
        })}
      </ul>
    );

  if (isNarrow) {
    return (
      <Drawer onOpenChange={onOpenChange} open={open}>
        <DrawerContent
          onCloseAutoFocus={(event) => {
            if (reviewOpen) {
              event.preventDefault();
            }
          }}
        >
          <DrawerHeader>
            <DrawerTitle>{title}</DrawerTitle>
            <DrawerDescription>{description}</DrawerDescription>
          </DrawerHeader>
          <DrawerBody spacing="3">{content}</DrawerBody>
          <DrawerFooter>
            <DrawerCloseButton variant="default">Close</DrawerCloseButton>
          </DrawerFooter>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogBody className="max-h-[60dvh] overflow-y-auto" spacing="3">
          {content}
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
  reviewJobId,
  setReviewJobId,
}: Pick<
  BulkMailJobs,
  | "control"
  | "focusedJobStatus"
  | "jobs"
  | "labelNames"
  | "pendingControl"
  | "reviewJobId"
  | "setReviewJobId"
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

  const reviewJob =
    jobs.find((job) => job.id === reviewJobId && job.status === "ready") ??
    null;

  return (
    <>
      {focusedJobStatus === "error" && (
        <section aria-label="Bulk activity">
          <Surface padding="compact">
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
          </Surface>
        </section>
      )}
      <BulkMailActivityOverview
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
        reviewOpen={reviewJob !== null}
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
