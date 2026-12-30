import { mailFeatures } from "@quieter/app/env";
import { isSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import { getZonedDateTimeFields } from "@quieter/calendar/time";
import type { MessageListItem } from "@quieter/mail/messages";
import { isMailSnoozeLiveStatus } from "@quieter/mail/snooze";
import type {
  MailSnoozeApplyInput,
  MailSnoozeResult,
  MailSnoozeState,
  MailSnoozeTargetResult,
} from "@quieter/mail/snooze";

const snoozeStatusLabels: Record<MailSnoozeState["status"], string> = {
  active: "Returns",
  cancelled: "Return canceled, was due",
  failed: "Snooze needs attention",
  preparing: "Preparing return",
  returned: "Returned, was due",
  returning: "Returning",
  superseded: "Return stopped, was due",
  suspended: "Return paused",
  uncertain: "Return needs attention",
};

export const getMailSnoozeStatusText = (snooze: MailSnoozeState) => {
  const label =
    snooze.status === "active" && isSandboxMailboxId(snooze.mailboxId)
      ? "Preview return"
      : snoozeStatusLabels[snooze.status];
  const time = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: snooze.timeZone,
  }).format(new Date(snooze.returnAt));
  return `${label} ${time} (${snooze.timeZone})${snooze.message ? `, ${snooze.message}` : ""}`;
};

const snoozeRowLabels: Partial<Record<MailSnoozeState["status"], string>> = {
  failed: "Failed",
  preparing: "Preparing",
  returning: "Returning",
  suspended: "Paused",
  uncertain: "Unconfirmed",
};

export const getMailSnoozeRowLabel = (snooze: MailSnoozeState) => {
  const label = snoozeRowLabels[snooze.status];
  if (label !== undefined) {
    return label;
  }
  const { timeZone } = snooze;
  const today = getZonedDateTimeFields({
    instant: new Date().toISOString(),
    timeZone,
  }).date;
  const returnDay = getZonedDateTimeFields({
    instant: snooze.returnAt,
    timeZone,
  }).date;
  const dateFormat: Intl.DateTimeFormatOptions = {
    day: "numeric",
    month: "short",
    year: returnDay.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric",
  };
  return new Intl.DateTimeFormat(undefined, {
    ...(returnDay === today ? { timeStyle: "short" } : dateFormat),
    timeZone,
  }).format(new Date(snooze.returnAt));
};

export type MailSnoozeAction = "reschedule" | "snooze";

// The server snoozes again after a failed hide and reschedules only settled schedules.
export const getMailSnoozeAction = (
  snooze: MailSnoozeState | undefined,
  messages: readonly MessageListItem[]
): MailSnoozeAction | null => {
  if (!mailFeatures.deferredDelivery) {
    return null;
  }
  if (snooze?.status === "active" || snooze?.status === "suspended") {
    return "reschedule";
  }
  if (
    snooze !== undefined &&
    snooze.status !== "failed" &&
    isMailSnoozeLiveStatus(snooze.status)
  ) {
    return null;
  }
  return messages.some(
    (message) =>
      (message.threadInboxIncomingMessageIds?.length ?? 0) > 0 ||
      (message.labelIds?.includes("INBOX") === true &&
        !message.labelIds.some((id) =>
          ["SENT", "DRAFT", "SPAM", "TRASH"].includes(id)
        ))
  )
    ? "snooze"
    : null;
};

export type MailSnoozeAttempt = {
  pending: Map<string, () => Promise<void>>;
  reopen: boolean;
};

export const resumeMailSnoozeAttempt = async (attempt: MailSnoozeAttempt) => {
  const results = await Promise.allSettled(
    Array.from(attempt.pending.values(), async (resume) => {
      await resume();
    })
  );
  const failure = results.find((result) => result.status === "rejected");
  if (failure?.status === "rejected") {
    throw failure.reason;
  }
};

export type PendingMailSnoozeRequest = {
  openThreadIds: ReadonlySet<string>;
  requestId: string;
  targets: MailSnoozeApplyInput["targets"];
};

export const settleMailSnoozeRequest = (
  request: PendingMailSnoozeRequest,
  result: MailSnoozeResult
) => {
  const unconfirmedThreadIds = new Set<string>();
  const appliedThreadIds: string[] = [];
  const refreshThreadIds: string[] = [];
  const byThread = new Map(
    result.targets.map((target) => [target.threadId, target])
  );
  let failure: MailSnoozeTargetResult | undefined;
  for (const threadId of request.openThreadIds) {
    const target = byThread.get(threadId);
    if (target === undefined) {
      unconfirmedThreadIds.add(threadId);
      continue;
    }
    if (target.status === "applied") {
      appliedThreadIds.push(threadId);
      continue;
    }
    failure ??= target;
    const uncertain =
      target.confirmation === undefined
        ? target.operationId !== undefined && target.snooze?.status !== "failed"
        : target.confirmation === "uncertain";
    if (uncertain) {
      unconfirmedThreadIds.add(threadId);
    } else {
      refreshThreadIds.push(threadId);
    }
  }
  return {
    appliedThreadIds,
    failure,
    pending:
      unconfirmedThreadIds.size === 0
        ? undefined
        : { ...request, openThreadIds: unconfirmedThreadIds },
    refreshThreadIds,
  };
};
