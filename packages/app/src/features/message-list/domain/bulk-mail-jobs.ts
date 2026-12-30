import type { MailboxCategory } from "@quieter/app/lib/mail";
import type {
  BulkMailAction,
  BulkMailControl,
  BulkMailJob,
  BulkMailJobStatus,
  BulkMailScope,
} from "@quieter/mail/bulk-jobs";
import type { PillTone } from "@quieter/ui/pill";

export type BulkMailFolder = BulkMailScope["folder"];

const bulkMailFolders: Partial<Record<MailboxCategory, BulkMailFolder>> = {
  done: "done",
  inbox: "inbox",
  sent: "sent",
  spam: "spam",
  trash: "trash",
  unread: "unread",
};

export const getBulkMailFolder = (mailbox: MailboxCategory) =>
  bulkMailFolders[mailbox] ?? null;

export const bulkMailFolderNames: Record<BulkMailFolder, string> = {
  all: "All mail",
  done: "Done",
  inbox: "Inbox",
  sent: "Sent",
  spam: "Spam",
  trash: "Trash",
  unread: "Unread",
};

type ActionCopy = {
  review: boolean;
  imperative: (subject: string, labels: string) => string;
  running: (subject: string, labels: string) => string;
  finished: (subject: string, labels: string) => string;
  stoppedAfter: (subject: string, labels: string) => string;
  preparing: (labels: string) => string;
  shortLabel: (labels: string) => string;
};

const bulkMailActionCopy: Record<BulkMailAction["kind"], ActionCopy> = {
  "add-labels": {
    finished: (subject, labels) => `Added ${labels} to ${subject}`,
    imperative: (subject, labels) => `Add ${labels} to ${subject}`,
    preparing: (labels) => `Finding messages to add ${labels}…`,
    review: false,
    running: (subject, labels) => `Adding ${labels} to ${subject}`,
    shortLabel: (labels) => `Add ${labels}`,
    stoppedAfter: (subject, labels) =>
      `Stopped after adding ${labels} to ${subject}`,
  },
  "delete-permanently": {
    finished: (subject) => `Permanently deleted ${subject}`,
    imperative: (subject) => `Permanently delete ${subject}`,
    preparing: () => "Finding messages to delete permanently…",
    review: true,
    running: (subject) => `Permanently deleting ${subject}`,
    shortLabel: () => "Delete permanently",
    stoppedAfter: (subject) => `Stopped after permanently deleting ${subject}`,
  },
  done: {
    finished: (subject) => `Marked ${subject} Done`,
    imperative: (subject) => `Mark ${subject} Done`,
    preparing: () => "Finding messages to mark Done…",
    review: false,
    running: (subject) => `Marking ${subject} Done`,
    shortLabel: () => "Mark Done",
    stoppedAfter: (subject) => `Stopped after marking ${subject} Done`,
  },
  "mark-important": {
    finished: (subject) => `Marked ${subject} as important`,
    imperative: (subject) => `Mark ${subject} as important`,
    preparing: () => "Finding messages to mark as important…",
    review: false,
    running: (subject) => `Marking ${subject} as important`,
    shortLabel: () => "Mark as important",
    stoppedAfter: (subject) => `Stopped after marking ${subject} as important`,
  },
  "mark-read": {
    finished: (subject) => `Marked ${subject} as Read`,
    imperative: (subject) => `Mark ${subject} as Read`,
    preparing: () => "Finding messages to mark as Read…",
    review: false,
    running: (subject) => `Marking ${subject} as Read`,
    shortLabel: () => "Mark as Read",
    stoppedAfter: (subject) => `Stopped after marking ${subject} as Read`,
  },
  "mark-unread": {
    finished: (subject) => `Marked ${subject} as Unread`,
    imperative: (subject) => `Mark ${subject} as Unread`,
    preparing: () => "Finding messages to mark as Unread…",
    review: false,
    running: (subject) => `Marking ${subject} as Unread`,
    shortLabel: () => "Mark as Unread",
    stoppedAfter: (subject) => `Stopped after marking ${subject} as Unread`,
  },
  "move-spam": {
    finished: (subject) => `Marked ${subject} as Spam`,
    imperative: (subject) => `Mark ${subject} as Spam`,
    preparing: () => "Finding messages to mark as Spam…",
    review: true,
    running: (subject) => `Marking ${subject} as Spam`,
    shortLabel: () => "Mark as Spam",
    stoppedAfter: (subject) => `Stopped after marking ${subject} as Spam`,
  },
  "move-trash": {
    finished: (subject) => `Moved ${subject} to Trash`,
    imperative: (subject) => `Move ${subject} to Trash`,
    preparing: () => "Finding messages to move to Trash…",
    review: true,
    running: (subject) => `Moving ${subject} to Trash`,
    shortLabel: () => "Move to Trash",
    stoppedAfter: (subject) => `Stopped after moving ${subject} to Trash`,
  },
  "remove-labels": {
    finished: (subject, labels) => `Removed ${labels} from ${subject}`,
    imperative: (subject, labels) => `Remove ${labels} from ${subject}`,
    preparing: (labels) => `Finding messages to remove ${labels}…`,
    review: false,
    running: (subject, labels) => `Removing ${labels} from ${subject}`,
    shortLabel: (labels) => `Remove ${labels}`,
    stoppedAfter: (subject, labels) =>
      `Stopped after removing ${labels} from ${subject}`,
  },
  restore: {
    finished: (subject) => `Moved ${subject} to Inbox`,
    imperative: (subject) => `Move ${subject} to Inbox`,
    preparing: () => "Finding messages to move to Inbox…",
    review: false,
    running: (subject) => `Moving ${subject} to Inbox`,
    shortLabel: () => "Move to Inbox",
    stoppedAfter: (subject) => `Stopped after moving ${subject} to Inbox`,
  },
  "return-to-inbox": {
    finished: (subject) => `Returned ${subject} to Inbox`,
    imperative: (subject) => `Return ${subject} to Inbox`,
    preparing: () => "Finding messages to return to Inbox…",
    review: false,
    running: (subject) => `Returning ${subject} to Inbox`,
    shortLabel: () => "Return to Inbox",
    stoppedAfter: (subject) => `Stopped after returning ${subject} to Inbox`,
  },
};

export const bulkMailActionNeedsReview = (action: BulkMailAction) =>
  bulkMailActionCopy[action.kind].review;

export type BulkMailJobOperation = Exclude<
  BulkMailControl["operation"],
  "start"
>;

type StatusModel = {
  active: boolean;
  badgeLabel: string;
  badgeTone: PillTone;
  controls: readonly BulkMailJobOperation[];
  polling: boolean;
};

const bulkMailJobStatuses: Record<BulkMailJobStatus, StatusModel> = {
  completed: {
    active: false,
    badgeLabel: "Finished",
    badgeTone: "success",
    controls: [],
    polling: false,
  },
  failed: {
    active: false,
    badgeLabel: "Failed",
    badgeTone: "destructive",
    controls: [],
    polling: false,
  },
  paused: {
    active: true,
    badgeLabel: "Paused",
    badgeTone: "yellow",
    controls: ["resume", "stop"],
    polling: false,
  },
  preparing: {
    active: true,
    badgeLabel: "Counting",
    badgeTone: "blue",
    controls: ["stop"],
    polling: true,
  },
  queued: {
    active: true,
    badgeLabel: "Queued",
    badgeTone: "blue",
    controls: ["pause", "stop"],
    polling: true,
  },
  ready: {
    active: true,
    badgeLabel: "Review ready",
    badgeTone: "blue",
    controls: ["stop"],
    polling: false,
  },
  running: {
    active: true,
    badgeLabel: "Running",
    badgeTone: "blue",
    controls: ["pause", "stop"],
    polling: true,
  },
  stopped: {
    active: false,
    badgeLabel: "Stopped",
    badgeTone: "neutral",
    controls: [],
    polling: false,
  },
  stopping: {
    active: true,
    badgeLabel: "Stopping",
    badgeTone: "neutral",
    controls: [],
    polling: true,
  },
};

export const isBulkMailJobActive = (status: BulkMailJobStatus) =>
  bulkMailJobStatuses[status].active;

export const isBulkMailJobPolling = (
  job: Pick<BulkMailJob, "inFlight" | "status">
) =>
  bulkMailJobStatuses[job.status].polling ||
  (job.status === "paused" && job.inFlight);

export const getBulkMailJobControls = (status: BulkMailJobStatus) =>
  bulkMailJobStatuses[status].controls;

const countFormat = new Intl.NumberFormat();

export const formatBulkCount = (count: number) => countFormat.format(count);

export const formatMessageCount = (count: number) =>
  `${countFormat.format(count)} ${count === 1 ? "message" : "messages"}`;

const getLabelNames = (
  action: BulkMailAction,
  labelNames: ReadonlyMap<string, string>
) => {
  if (action.kind !== "add-labels" && action.kind !== "remove-labels") {
    return "";
  }
  const names = action.labelIds.map((id) => labelNames.get(id));
  if (names.some((name) => name === undefined)) {
    return action.labelIds.length === 1
      ? "a label"
      : `${action.labelIds.length} labels`;
  }
  return new Intl.ListFormat(undefined, { type: "conjunction" }).format(
    names.filter((name) => name !== undefined)
  );
};

export const describeBulkMailAction = (
  action: BulkMailAction,
  labelNames: ReadonlyMap<string, string>
) => {
  const copy = bulkMailActionCopy[action.kind];
  const labels = getLabelNames(action, labelNames);
  return {
    finished: (subject: string) => copy.finished(subject, labels),
    imperative: (subject: string) => copy.imperative(subject, labels),
    preparing: () => copy.preparing(labels),
    running: (subject: string) => copy.running(subject, labels),
    shortLabel: copy.shortLabel(labels),
    stoppedAfter: (subject: string) => copy.stoppedAfter(subject, labels),
  };
};

const formatOutcomeIssues = (job: BulkMailJob) =>
  [
    job.skipped > 0 ? `${countFormat.format(job.skipped)} skipped` : null,
    job.failed > 0 ? `${countFormat.format(job.failed)} failed` : null,
    job.uncertain > 0
      ? `${countFormat.format(job.uncertain)} still confirming`
      : null,
  ]
    .filter((issue) => issue !== null)
    .join(", ");

const getCoarseProgressBucket = (processed: number, matched: number) => {
  if (matched <= 0 || processed <= 0) {
    return null;
  }
  const percent = Math.floor((processed / matched) * 4) * 25;
  return percent > 0 ? Math.min(percent, 100) : null;
};

export type BulkMailJobSummary = {
  announcement: string;
  badgeLabel: string;
  badgeTone: PillTone;
  detail: string;
  hasSealedTotal: boolean;
  title: string;
};

export const describeBulkMailJob = (
  job: BulkMailJob,
  labelNames: ReadonlyMap<string, string>
): BulkMailJobSummary => {
  const copy = describeBulkMailAction(job.action, labelNames);
  const statusMeta = bulkMailJobStatuses[job.status];
  const matched = formatMessageCount(job.matched);
  const progress = `${countFormat.format(job.processed)} of ${countFormat.format(job.matched)}`;
  const issues = formatOutcomeIssues(job);
  const retryDetail = job.error === null ? "" : ` ${job.error}`;

  switch (job.status) {
    case "preparing": {
      const detail =
        job.matched === 0
          ? `Nothing changes until counting finishes.`
          : `${countFormat.format(job.matched)} found so far. Nothing changes until counting finishes.`;
      return {
        announcement: job.error ?? "Finding matching messages",
        badgeLabel: statusMeta.badgeLabel,
        badgeTone: statusMeta.badgeTone,
        detail: `${detail}${retryDetail}`,
        hasSealedTotal: false,
        title: copy.preparing(),
      };
    }
    case "ready": {
      if (job.matched === 0) {
        return {
          announcement: "No matching messages",
          badgeLabel: "No matches",
          badgeTone: "neutral",
          detail: "Nothing to change.",
          hasSealedTotal: true,
          title: "No matching messages",
        };
      }
      return {
        announcement: `Ready to review ${matched}`,
        badgeLabel: statusMeta.badgeLabel,
        badgeTone: statusMeta.badgeTone,
        detail: "Review the count before anything changes.",
        hasSealedTotal: true,
        title: copy.imperative(matched),
      };
    }
    case "queued": {
      const detail =
        job.processed > 0 ? `Resuming after ${progress}.` : `Starting soon.`;
      return {
        announcement: job.error ?? `${copy.shortLabel} queued`,
        badgeLabel: statusMeta.badgeLabel,
        badgeTone: statusMeta.badgeTone,
        detail: `${detail}${retryDetail}`,
        hasSealedTotal: job.matched > 0,
        title: job.matched > 0 ? copy.running(matched) : copy.shortLabel,
      };
    }
    case "running": {
      const bucket = getCoarseProgressBucket(job.processed, job.matched);
      const base =
        issues === ""
          ? `${progress} processed.`
          : `${progress} processed, ${issues}.`;
      return {
        announcement:
          job.error ??
          (bucket === null
            ? `${copy.shortLabel} running`
            : `${copy.shortLabel} ${bucket}% complete`),
        badgeLabel:
          job.matched > 0 && job.processed > 0
            ? `${Math.min(99, Math.round((job.processed / job.matched) * 100))}%`
            : statusMeta.badgeLabel,
        badgeTone: statusMeta.badgeTone,
        detail: `${base}${retryDetail}`,
        hasSealedTotal: job.matched > 0,
        title: job.matched > 0 ? copy.running(matched) : copy.shortLabel,
      };
    }
    case "paused": {
      const detail =
        issues === ""
          ? `Paused after ${progress}.`
          : `Paused after ${progress}, ${issues}.`;
      return {
        announcement: `${copy.shortLabel} paused`,
        badgeLabel: statusMeta.badgeLabel,
        badgeTone: statusMeta.badgeTone,
        detail,
        hasSealedTotal: job.matched > 0,
        title: job.matched > 0 ? copy.running(matched) : copy.shortLabel,
      };
    }
    case "stopping": {
      if (job.processed === 0) {
        return {
          announcement: `Stopping ${copy.shortLabel}`,
          badgeLabel: statusMeta.badgeLabel,
          badgeTone: statusMeta.badgeTone,
          detail: "Changes already sent can still finish.",
          hasSealedTotal: false,
          title: `Stopping ${copy.shortLabel}…`,
        };
      }
      return {
        announcement: `Stopping ${copy.shortLabel}`,
        badgeLabel: statusMeta.badgeLabel,
        badgeTone: statusMeta.badgeTone,
        detail: `Changes already sent can still finish. ${progress} processed.`,
        hasSealedTotal: job.matched > 0,
        title: copy.running(matched),
      };
    }
    case "completed": {
      if (job.matched === 0) {
        if (job.scope.selection === "conversations") {
          return {
            announcement: "No messages changed",
            badgeLabel: statusMeta.badgeLabel,
            badgeTone: "neutral",
            detail:
              "No eligible messages were found in the selected conversations.",
            hasSealedTotal: true,
            title: "No messages changed",
          };
        }
        return {
          announcement: "No matching messages",
          badgeLabel: "No matches",
          badgeTone: "neutral",
          detail: "Nothing matched this search.",
          hasSealedTotal: true,
          title: "No matching messages",
        };
      }
      const hasWarnings = job.failed > 0 || job.uncertain > 0;
      if (job.changed === 0) {
        return {
          announcement: "Finished with no messages changed",
          badgeLabel: hasWarnings ? "Needs attention" : statusMeta.badgeLabel,
          badgeTone: hasWarnings ? "yellow" : "neutral",
          detail:
            issues === ""
              ? `${matched} already up to date.`
              : `Finished. ${issues}.`,
          hasSealedTotal: true,
          title: "No messages changed",
        };
      }
      const title = copy.finished(formatMessageCount(job.changed));
      return {
        announcement: title,
        badgeLabel: statusMeta.badgeLabel,
        badgeTone: hasWarnings ? "yellow" : statusMeta.badgeTone,
        detail: issues === "" ? "Finished." : `Finished. ${issues}.`,
        hasSealedTotal: true,
        title,
      };
    }
    case "stopped": {
      if (job.processed === 0) {
        return {
          announcement: `Stopped ${copy.shortLabel}`,
          badgeLabel: statusMeta.badgeLabel,
          badgeTone: statusMeta.badgeTone,
          detail: "No messages were changed.",
          hasSealedTotal: false,
          title: `Stopped ${copy.shortLabel}`,
        };
      }
      const remaining = Math.max(0, job.matched - job.processed);
      const title =
        job.changed > 0
          ? copy.stoppedAfter(formatMessageCount(job.changed))
          : `Stopped ${copy.shortLabel}`;
      const detail =
        issues === ""
          ? `${formatMessageCount(remaining)} left unchanged.`
          : `${formatMessageCount(remaining)} left unchanged. ${issues}.`;
      return {
        announcement: title,
        badgeLabel: statusMeta.badgeLabel,
        badgeTone: statusMeta.badgeTone,
        detail,
        hasSealedTotal: job.matched > 0,
        title,
      };
    }
    case "failed": {
      const errorMessage =
        job.error?.trim() || "Could not finish. Try again later.";
      if (job.processed === 0) {
        return {
          announcement: `${copy.shortLabel} failed`,
          badgeLabel: statusMeta.badgeLabel,
          badgeTone: statusMeta.badgeTone,
          detail: errorMessage,
          hasSealedTotal: false,
          title: `${copy.shortLabel} could not finish`,
        };
      }
      const detail =
        issues === ""
          ? `${errorMessage} ${progress} processed.`
          : `${errorMessage} ${progress} processed, ${issues}.`;
      return {
        announcement: `${copy.shortLabel} failed`,
        badgeLabel: statusMeta.badgeLabel,
        badgeTone: statusMeta.badgeTone,
        detail,
        hasSealedTotal: job.matched > 0,
        title: copy.running(matched),
      };
    }
    default: {
      const unhandled: never = job.status;
      return unhandled;
    }
  }
};
