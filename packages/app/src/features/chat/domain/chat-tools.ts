import type {
  CalendarWriteReview,
  ConnectorWriteReview,
  LinearToolReview,
  MailMutationReview,
  QuieterActionReview,
} from "@quieter/ai/chat-tools";
import type { UIMessage } from "ai";

export type ChatToolPart = Extract<
  UIMessage["parts"][number],
  { toolCallId: string }
>;

export const isChatToolPart = (
  part: UIMessage["parts"][number]
): part is ChatToolPart =>
  typeof part.type === "string" &&
  part.type.startsWith("tool-") &&
  part.type !== "tool-memory" &&
  part.type !== "tool-read_personal_context" &&
  part.type !== "tool-suggest_replies" &&
  "toolCallId" in part;

export const getToolName = (partType: string) =>
  partType.startsWith("tool-") ? partType.slice("tool-".length) : partType;

export type ChatToolApproval = {
  actionReview?: QuieterActionReview;
  calendarReview?: CalendarWriteReview;
  connectorReview?: ConnectorWriteReview;
  linearReview?: LinearToolReview;
  mailReview?: MailMutationReview;
  approve: () => void;
  deny: () => void;
  id: string;
  toolCallId: string;
  toolName: string;
};

export const humanizeToolName = (name: string) =>
  name
    .replace(/^linear[-_:]?/u, "")
    .replaceAll("_", " ")
    .replaceAll("-", " ")
    .replace(/^./u, (character) => character.toUpperCase());

const actionEffects: Record<
  QuieterActionReview["effect"],
  { confirm: string; consequence: string; destructive: boolean; title: string }
> = {
  automation: {
    confirm: "Apply",
    consequence: "Review how this action will handle mail.",
    destructive: false,
    title: "Apply this automation change?",
  },
  bulk_delete: {
    confirm: "Remove all",
    consequence: "Review which items will be removed.",
    destructive: true,
    title: "Delete these items?",
  },
  delete: {
    confirm: "Remove",
    consequence: "Review what will be removed.",
    destructive: true,
    title: "Delete this?",
  },
  send: {
    confirm: "Confirm",
    consequence: "Review the recipients, message, and delivery details.",
    destructive: false,
    title: "Send this?",
  },
  write: {
    confirm: "Confirm",
    consequence: "Check the details before continuing.",
    destructive: false,
    title: "Confirm this change?",
  },
};

export const getActionEffect = (review: QuieterActionReview) => {
  switch (review.action) {
    case "mail.createGmailSenderRule": {
      return {
        confirm: "Create rule",
        consequence:
          "Only new mail from this address will move. You can remove the rule in Automations.",
        destructive: false,
        title: "Move future mail from this sender?",
      };
    }
    case "mail.deleteGmailSenderRule": {
      return {
        confirm: "Remove rule",
        consequence: "Messages already moved will stay where they are.",
        destructive: false,
        title: "Stop moving mail from this sender?",
      };
    }
    case "agentInboxes.revoke": {
      return {
        confirm: "Revoke",
        consequence:
          "This permanently stops the agent’s access. Check whether its inboxes will also retire.",
        destructive: true,
        title: "Revoke this agent key?",
      };
    }
    case "agentInboxes.retire": {
      return {
        confirm: "Retire",
        consequence:
          "New mail and agent access stop permanently. Existing mail stays available to people with access.",
        destructive: true,
        title: "Retire this inbox?",
      };
    }
    case "agentInboxes.provision": {
      return {
        ...actionEffects.write,
        confirm: "Create",
        title: "Create a receive-only agent key?",
      };
    }
    case "agentInboxes.create": {
      return {
        ...actionEffects.write,
        confirm: "Create",
        title: "Create this agent inbox?",
      };
    }
    case "agentInboxes.update": {
      return { ...actionEffects.write, title: "Change this inbox’s lifetime?" };
    }
    case "agentInboxes.setSending": {
      return {
        ...actionEffects.write,
        title: "Change this agent’s sending permission?",
      };
    }
    default: {
      return actionEffects[review.effect];
    }
  }
};

const fieldLimit = 16;
const valueLimit = 600;
const previewFieldOrder = [
  "from",
  "recipients",
  "to",
  "cc",
  "bcc",
  "replyTo",
  "subject",
  "body",
  "bodyText",
  "text",
  "attachments",
  "inlineImages",
  "message",
  "draft",
  "targets",
];

// Previews echo user content. Remove bidi overrides and control characters so
// a value cannot reorder or hide other parts of the review.
const safeText = (value: string) =>
  value.replaceAll(/\p{Bidi_Control}/gu, "").replaceAll(/[^\P{Cc}\t\n]/gu, "");

const sentenceCase = (words: string[]) =>
  words
    .join(" ")
    .toLowerCase()
    .replace(/^./u, (character) => character.toUpperCase());

const keyWords = (key: string) =>
  key
    .replaceAll(/(?<=[a-z\d])(?=[A-Z])/gu, " ")
    .split(/[\s_.-]+/u)
    .filter(Boolean);

const collectFields = (
  value: unknown,
  path: string[],
  summary: { fields: [string, string][]; truncated: boolean }
) => {
  const { fields } = summary;
  if (fields.length >= fieldLimit) {
    summary.truncated = true;
    return;
  }
  const label = safeText(path.length > 0 ? sentenceCase(path) : "Details");
  if (typeof value === "string") {
    summary.truncated ||= value.length > valueLimit;
    fields.push([
      label,
      safeText(
        value.length > valueLimit ? `${value.slice(0, valueLimit)}…` : value
      ) || "Empty",
    ]);
  } else if (typeof value === "boolean") {
    fields.push([label, value ? "Yes" : "No"]);
  } else if (typeof value === "number") {
    fields.push([label, String(value)]);
  } else if (value === null) {
    fields.push([label, "None"]);
  } else if (Array.isArray(value)) {
    if (
      value.every(
        (item) => typeof item === "string" || typeof item === "number"
      )
    ) {
      const joined = value.join(", ");
      summary.truncated ||= joined.length > valueLimit;
      fields.push([
        label,
        safeText(
          joined.length > valueLimit
            ? `${joined.slice(0, valueLimit)}…`
            : joined
        ) || "None",
      ]);
      return;
    }
    for (const [index, item] of value.entries()) {
      collectFields(item, [...path, String(index + 1)], summary);
    }
  } else if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).toSorted(([left], [right]) => {
      const leftOrder = previewFieldOrder.indexOf(left);
      const rightOrder = previewFieldOrder.indexOf(right);
      return (
        (leftOrder === -1 ? previewFieldOrder.length : leftOrder) -
        (rightOrder === -1 ? previewFieldOrder.length : rightOrder)
      );
    });
    for (const [key, item] of entries) {
      collectFields(item, [...path, ...keyWords(key)], summary);
    }
  }
};

export const presentActionPreview = (preview: unknown) => {
  const fields: [string, string][] = [];
  const summary = { fields, truncated: false };
  collectFields(preview, [], summary);
  return {
    ...summary,
    json: safeText(JSON.stringify(preview, null, 2) ?? ""),
  };
};

const areaLabels: Record<string, string> = {
  accountPreferences: "Account preferences",
  ai: "Assistant",
  billing: "Billing",
  calendar: "Calendar",
  chat: "Chats",
  connectors: "Connected accounts",
  correspondentHistory: "Contacts",
  mail: "Mail",
  mailAgent: "Mail assistant",
  mailDomains: "Mail domains",
  mailSnippets: "Snippets",
  onboarding: "Setup",
  operations: "Activity",
  organization: "Team",
  organizationMailUsage: "Team mail usage",
  reminders: "Reminders",
  scheduledSends: "Scheduled email",
  search: "Search",
  team: "Team",
  transactional: "Transactional email",
};

export const describeActionName = (action: string) => {
  const [area = "", ...rest] = action.startsWith("transactional_")
    ? action.split("_")
    : action.split(".");
  const words = rest.flatMap(keyWords);
  const areaLabel = areaLabels[area] ?? sentenceCase(keyWords(area));
  return safeText(
    words.length === 0
      ? areaLabel
      : `${areaLabel}, ${sentenceCase(words).toLowerCase()}`
  );
};
