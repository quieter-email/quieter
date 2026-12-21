import type { RouterOutputs } from "@quieter/orpc";

export type MailActionList = RouterOutputs["mailAgent"]["list"];
export type MailAction = MailActionList["actions"][number];
export type MailActionTrigger = MailAction["trigger"];

/** Why AI actions cannot run in this inbox right now, if they cannot. */
export type ActionGate =
  | { kind: "balance"; message: string }
  | { kind: "plan"; message: string }
  | { kind: "unavailable"; message: string };

export const getActionGate = (list: MailActionList): ActionGate | null => {
  const { availability } = list;
  if (availability.allowed) {
    return null;
  }
  const message =
    availability.message ?? "AI actions are unavailable in this inbox.";
  switch (availability.reason) {
    case "plan_ineligible": {
      return { kind: "plan", message };
    }
    case "credits_exhausted": {
      return {
        kind: "balance",
        message:
          "Your team has used its AI balance. AI actions resume when more is available.",
      };
    }
    case "environment_disabled": {
      return {
        kind: "unavailable",
        message:
          "AI actions are turned off here. You can try the editor, but you can’t save or run actions.",
      };
    }
    case "billing_usage_unavailable":
    case "missing_organization": {
      return { kind: "unavailable", message };
    }
    default: {
      return { kind: "unavailable", message };
    }
  }
};

/**
 * Drafts and actions that work without asking need an inbox only the reader
 * can access and reply from; anywhere else actions can only summarize.
 */
export const summaryOnlyReason = (list: MailActionList) => {
  if (list.shared) {
    return "Drafts and actions that work without asking need an inbox only you can access.";
  }
  return list.canSaveDraft
    ? null
    : "Saving reply drafts and actions that work without asking need permission to reply in this inbox.";
};

/** Why this saved action cannot be turned on in this inbox, if it cannot. */
export const getActionBlock = (action: MailAction, list: MailActionList) => {
  const summaryOnly = summaryOnlyReason(list);
  if ((action.mode === "draft" || action.mode === "automate") && summaryOnly) {
    return summaryOnly;
  }
  if (action.kind === "reviewed" && !action.hasActiveRevision) {
    return "Review this action before turning it on.";
  }
  return null;
};

export const describeTrigger = (trigger: MailActionTrigger) => {
  switch (trigger.kind) {
    case "manual": {
      return "When you run it on a conversation";
    }
    case "mail_received": {
      return "When new mail arrives";
    }
    case "scheduled": {
      const { schedule } = trigger;
      return schedule.cadence === "daily"
        ? `Daily at ${schedule.localTime}, ${schedule.timeZone}`
        : `Every ${schedule.dayOfWeek} at ${schedule.localTime}, ${schedule.timeZone}`;
    }
    case "future_event": {
      return "On an event";
    }
    default: {
      const exhaustive: never = trigger;
      return exhaustive;
    }
  }
};

/** What one run does, stated only as far as the saved mode proves it. */
export const describeEffect = (
  mode: MailAction["mode"] | null,
  list: MailActionList
) => {
  switch (mode) {
    case "summarize": {
      return "Shows a summary or the details you asked for at the top of each matching email.";
    }
    case "draft": {
      return "Saves a reply in Drafts for each match. You decide whether to send it.";
    }
    case "automate": {
      return "Does what your instruction asks without asking again, such as sending mail or updating a connected app.";
    }
    case "reviewed": {
      return "Uses only the permissions you approved in its review.";
    }
    case null: {
      const summaryOnly = summaryOnlyReason(list);
      return summaryOnly
        ? `Shows a summary or the details you ask for at the top of each matching email. ${summaryOnly}`
        : "Follows your instructions automatically. This can include sending mail or updating connected apps without asking again.";
    }
    default: {
      const exhaustive: never = mode;
      return exhaustive;
    }
  }
};
