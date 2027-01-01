"use client";

import type { MailboxOrganizerState } from "@quieter/app/features/navigation/components/mailbox-organizer-state";
import type {
  ManagedRule,
  ManagedRuleBackfills,
} from "@quieter/app/features/navigation/components/mailbox-organizer-types";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import {
  AlertDialog,
  AlertDialogCloseButton,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@quieter/ui/alert-dialog";
import { Button } from "@quieter/ui/button";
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
import { settingsSurfaceVariants } from "@quieter/ui/settings-layout";
import { Text } from "@quieter/ui/text";
import { useMutation, useQuery } from "@tanstack/react-query";

import { describeRuleActions } from "./mailbox-rule-draft";

export type RuleJob = ManagedRuleBackfills["jobs"][number];
export type RuleFailure = ManagedRuleBackfills["ruleFailures"][number];

export type RowDialogProps = {
  onOpenChange: (open: boolean) => void;
  onOpenChangeComplete: (open: boolean) => void;
  open: boolean;
  rule: ManagedRule;
  state: MailboxOrganizerState;
};

const jobStatusLabels: Record<string, string> = {
  cancelled: "Cancelled",
  completed: "Completed",
  failed: "Failed",
  pending: "Waiting to start",
  running: "Running",
};

export const RuleBackfillDialog = ({
  onOpenChange,
  onOpenChangeComplete,
  open,
  retryBackfillId,
  rule,
  state,
}: RowDialogProps & { retryBackfillId?: string }) => {
  const { labels, mailboxId } = state;
  const preview = useQuery({
    ...orpc.mail.previewManagedRuleBackfill.queryOptions({
      input: { mailboxId, retryBackfillId, ruleId: rule.id },
    }),
    enabled: open,
    refetchOnWindowFocus: false,
    staleTime: 0,
  });
  const backfillMutation = useMutation(
    orpc.mail.startManagedRuleBackfill.mutationOptions()
  );
  const result = preview.data;
  const ready = result !== undefined && !preview.isFetching && !preview.isError;
  const apply = async () => {
    if (result === undefined) {
      return;
    }
    try {
      await backfillMutation.mutateAsync({
        cutoff: result.cutoff,
        expectedCount: result.count,
        expectedRevision: result.revision,
        mailboxId,
        retryBackfillId,
        ruleId: rule.id,
      });
      onOpenChange(false);
      await state.invalidateBackfills();
    } catch (error) {
      toastError(error, { boundary: "mailbox-organizer" });
      await preview.refetch();
    }
  };

  return (
    <Dialog
      onOpenChange={onOpenChange}
      onOpenChangeComplete={onOpenChangeComplete}
      open={open}
    >
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col">
        <DialogHeader>
          <DialogTitle>
            {retryBackfillId === undefined
              ? "Apply rule to existing mail"
              : "Resume run on existing mail"}
          </DialogTitle>
          <DialogDescription>
            {result?.definition.name ?? rule.name}. Review the estimated scope
            before continuing.
          </DialogDescription>
        </DialogHeader>
        <DialogBody
          className="h-52 min-h-0 overflow-y-auto wrap-anywhere"
          spacing="3"
        >
          {result === undefined && !preview.isError ? (
            <Text aria-live="polite" tone="muted">
              Checking existing mail…
            </Text>
          ) : null}
          {preview.isError ? (
            <Button
              onClick={() => void preview.refetch()}
              pending={preview.isFetching}
              size="sm"
              type="button"
              variant="secondary"
            >
              Retry checking existing mail
            </Button>
          ) : null}
          {result !== undefined && !preview.isError ? (
            <>
              <Text tone="muted">
                {"syncedOnly" in result && result.syncedOnly
                  ? "Only synced mail is included. "
                  : ""}
                {result.count} matching{" "}
                {result.count === 1 ? "message" : "messages"} in{" "}
                {result.threadCount}{" "}
                {result.threadCount === 1 ? "conversation" : "conversations"}.
                Up to {result.estimatedEffectCount} changes
                {result.estimatedForwardCount > 0
                  ? `, including up to ${result.estimatedForwardCount} forwards`
                  : ""}
                .
              </Text>
              <ul className="space-y-1">
                {describeRuleActions(result.actions, labels).map(
                  (description, index) => (
                    // oxlint-disable-next-line react/no-array-index-key -- Steps may repeat and their order is significant.
                    <li key={`${description}:${index}`}>
                      <Text>{description}</Text>
                    </li>
                  )
                )}
              </ul>
              <Text size="sm" tone="muted">
                Cancelling stops future processing. Changes already made and
                messages already being processed may still take effect.
              </Text>
            </>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <DialogCloseButton disabled={backfillMutation.isPending}>
            Cancel
          </DialogCloseButton>
          <Button
            disabled={
              !ready || (result.count === 0 && retryBackfillId === undefined)
            }
            onClick={() => void apply()}
            pending={backfillMutation.isPending}
            type="button"
            variant={
              result?.actions.some(
                (action) =>
                  action.kind === "move" && action.destination === "trash"
              ) === true
                ? "destructive"
                : "default"
            }
          >
            {retryBackfillId === undefined
              ? "Apply to existing mail"
              : "Resume run"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export const RuleHistoryDialog = ({
  failures,
  jobs,
  onOpenChange,
  onOpenChangeComplete,
  onResume,
  open,
  rule,
  state,
}: RowDialogProps & {
  failures: readonly RuleFailure[];
  jobs: readonly RuleJob[];
  onResume: (backfillId: string) => void;
}) => (
  <Dialog
    onOpenChange={onOpenChange}
    onOpenChangeComplete={onOpenChangeComplete}
    open={open}
  >
    <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col">
      <DialogHeader>
        <DialogTitle>{rule.name} history</DialogTitle>
        <DialogDescription>
          Runs on existing mail and recent failures. Cancelling a run stops
          future messages, but changes already made may stay.
        </DialogDescription>
      </DialogHeader>
      <DialogBody
        className="h-44 min-h-0 overflow-y-auto wrap-anywhere"
        spacing="3"
      >
        {state.backfillQuery.isError ? (
          <Button
            onClick={() => void state.backfillQuery.refetch()}
            size="sm"
            type="button"
            variant="secondary"
          >
            Retry loading history
          </Button>
        ) : null}
        {rule.disabledReason === null ? null : (
          <div
            className={settingsSurfaceVariants({ variant: "insetStackedRow" })}
          >
            <div className="min-w-0 flex-1">
              <Text weight="medium">Rule paused</Text>
              <Text size="sm" tone="muted">
                {rule.disabledReason}
              </Text>
            </div>
          </div>
        )}
        {jobs.map((job) => (
          <div
            className={settingsSurfaceVariants({ variant: "insetStackedRow" })}
            key={job.id}
          >
            <div className="min-w-0 flex-1">
              <Text weight="medium">
                {jobStatusLabels[job.status] ?? job.status}
              </Text>
              <Text size="sm" tone="muted">
                {job.processedCount} processed, {job.matchedCount} matched.
              </Text>
              {job.lastError === null ? null : (
                <Text size="sm" tone="muted">
                  {job.lastError}
                </Text>
              )}
            </div>
            {job.status === "pending" || job.status === "running" ? (
              <Button
                disabled={state.cancelBackfillPending}
                onClick={() => void state.cancelBackfill(job.id)}
                size="sm"
                type="button"
                variant="secondary"
              >
                Cancel run
              </Button>
            ) : null}
            {job.status === "failed" ? (
              <Button
                disabled={!rule.enabled}
                onClick={() => {
                  onResume(job.id);
                }}
                size="sm"
                type="button"
                variant="secondary"
              >
                Resume
              </Button>
            ) : null}
          </div>
        ))}
        {failures.map((failure) => (
          <div
            className={settingsSurfaceVariants({ variant: "insetStackedRow" })}
            key={failure.id}
          >
            <div className="min-w-0 flex-1">
              <Text weight="medium">Needs attention</Text>
              <Text size="sm" tone="muted">
                {failure.error}
              </Text>
            </div>
          </div>
        ))}
        {jobs.length === 0 &&
        failures.length === 0 &&
        rule.disabledReason === null &&
        !state.backfillQuery.isError ? (
          <Text
            className="flex h-full items-center justify-center text-center"
            aria-live="polite"
            tone="muted"
          >
            {state.backfillQuery.isPending
              ? "Loading history…"
              : "No runs on existing mail or failures yet."}
          </Text>
        ) : null}
      </DialogBody>
      <DialogFooter>
        <DialogCloseButton variant="default">Done</DialogCloseButton>
      </DialogFooter>
    </DialogContent>
  </Dialog>
);

export const RuleDeleteDialog = ({
  changed,
  onOpenChange,
  onOpenChangeComplete,
  open,
  rule,
  state,
}: RowDialogProps & { changed: boolean }) => {
  const pending = state.isRowActionPending(rule.id, "delete");
  const remove = async () => {
    if (await state.deleteRule(rule)) {
      onOpenChange(false);
    }
  };
  return (
    <AlertDialog
      onOpenChange={onOpenChange}
      onOpenChangeComplete={onOpenChangeComplete}
      open={open}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {rule.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            This removes the rule and its run history. Changes already made will
            stay in place.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {changed && (
          <Text role="alert" size="sm" tone="destructive">
            This rule changed. Cancel and check it before deleting.
          </Text>
        )}
        <AlertDialogFooter>
          <AlertDialogCloseButton disabled={pending}>
            Cancel
          </AlertDialogCloseButton>
          <Button
            disabled={changed}
            onClick={() => void remove()}
            pending={pending}
            type="button"
            variant="destructive"
          >
            Delete rule
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};
