import type { ManagedRule } from "@quieter/app/features/navigation/components/mailbox-organizer-types";
import {
  getManagedMailboxRuleActions,
  managedMailboxRuleConditionGroupSchema,
  managedMailboxRuleDefinitionSchema,
} from "@quieter/mail/mailbox-organization";
import type {
  MailboxLabel,
  ManagedMailboxRuleAction,
  ManagedMailboxRuleDefinition,
} from "@quieter/mail/mailbox-organization";
import {
  normalizeStructuredMailSearch,
  structuredMailSearchSchema,
} from "@quieter/mail/search";
import type {
  MailSearchFilterType,
  StructuredMailSearch,
} from "@quieter/mail/search";

export type RuleMatchMode = "all" | "any";

export type RuleMoveDestination = "inbox" | "spam" | "trash";

/** `text` holds the free words or advanced search expression of a search. */
export type RuleConditionType = MailSearchFilterType | "text";

export type RuleCondition = {
  id: string;
  negated: boolean;
  type: RuleConditionType;
  value: string;
};

export type RuleConditionSet = {
  conditions: RuleCondition[];
  id: string;
  matchMode: RuleMatchMode;
};

export type RuleStep =
  | {
      addIds: string[];
      id: string;
      kind: "set-labels";
      mode: "add-labels" | "remove-labels";
      removeIds: string[];
    }
  | { id: string; kind: "set-read"; read: boolean }
  | { destination: RuleMoveDestination; id: string; kind: "move" }
  | {
      id: string;
      includeAttachments: boolean;
      kind: "forward";
      recipients: string;
    };

/**
 * Everything a saved rule can express. `main` is the rule's own search and
 * `groups` are its additional condition groups, which must all match too.
 */
export type RuleDraft = {
  enabled: boolean;
  groups: RuleConditionSet[];
  main: RuleConditionSet;
  name: string;
  steps: RuleStep[];
  stopProcessing: boolean;
};

type RuleConditionInput = "label" | "none" | "status" | "text";

type RuleConditionField = {
  input: RuleConditionInput;
  label: string;
  negatedLabel: string;
  placeholder?: string;
  quoted?: boolean;
};

export const ruleConditionFields: Record<
  RuleConditionType,
  RuleConditionField
> = {
  after: {
    input: "text",
    label: "Received after",
    negatedLabel: "Not received after",
    placeholder: "2026/01/31",
  },
  bcc: {
    input: "text",
    label: "Bcc",
    negatedLabel: "Not bcc",
    placeholder: "name@example.com",
  },
  before: {
    input: "text",
    label: "Received before",
    negatedLabel: "Not received before",
    placeholder: "2026/01/31",
  },
  cc: {
    input: "text",
    label: "Cc",
    negatedLabel: "Not cc",
    placeholder: "name@example.com",
  },
  content: {
    input: "text",
    label: "Message contains",
    negatedLabel: "Message excludes",
    placeholder: "Words in the message",
    quoted: true,
  },
  filename: {
    input: "text",
    label: "Attachment named",
    negatedLabel: "No attachment named",
    placeholder: "invoice.pdf",
    quoted: true,
  },
  from: {
    input: "text",
    label: "From",
    negatedLabel: "Not from",
    placeholder: "name@example.com",
  },
  has: {
    input: "none",
    label: "Has attachment",
    negatedLabel: "No attachment",
  },
  header: {
    input: "text",
    label: "Header contains",
    negatedLabel: "Header excludes",
    placeholder: "List-Id: news",
    quoted: true,
  },
  is: { input: "status", label: "Status is", negatedLabel: "Status is not" },
  label: { input: "label", label: "Has label", negatedLabel: "Without label" },
  newer_than: {
    input: "text",
    label: "Newer than",
    negatedLabel: "Not newer than",
    placeholder: "7d, 2m, or 1y",
  },
  older_than: {
    input: "text",
    label: "Older than",
    negatedLabel: "Not older than",
    placeholder: "7d, 2m, or 1y",
  },
  subject: {
    input: "text",
    label: "Subject contains",
    negatedLabel: "Subject excludes",
    placeholder: "invoice",
    quoted: true,
  },
  text: {
    input: "text",
    label: "Text contains",
    negatedLabel: "Text contains",
    placeholder: "Words to match",
    quoted: true,
  },
  to: {
    input: "text",
    label: "To",
    negatedLabel: "Not to",
    placeholder: "name@example.com",
  },
};

export const ruleConditionTypes = [
  "from",
  "to",
  "cc",
  "bcc",
  "subject",
  "content",
  "text",
  "has",
  "filename",
  "label",
  "is",
  "header",
  "after",
  "before",
  "newer_than",
  "older_than",
] as const satisfies readonly RuleConditionType[];

export const ruleNegatableConditionTypes = [
  "from",
  "to",
  "cc",
  "bcc",
  "subject",
  "content",
  "has",
  "filename",
  "label",
  "is",
  "header",
] as const satisfies readonly MailSearchFilterType[];

export const ruleStatusOptions = [
  ["unread", "Unread"],
  ["read", "Read"],
  ["inbox", "In Inbox"],
  ["inbound", "Incoming"],
  ["outbound", "Outgoing"],
  ["sent", "Sent"],
  ["spam", "In Spam"],
  ["trash", "In Trash"],
] as const;

export const ruleMoveDestinations = [
  ["inbox", "Inbox"],
  ["spam", "Spam"],
  ["trash", "Trash"],
] as const satisfies readonly (readonly [RuleMoveDestination, string])[];

export type RuleStepKind =
  | "add-labels"
  | "forward"
  | "move"
  | "remove-labels"
  | "set-read";

export const ruleStepKinds = [
  ["add-labels", "Apply label"],
  ["remove-labels", "Remove label"],
  ["set-read", "Mark as"],
  ["move", "Move to"],
  ["forward", "Forward to"],
] as const satisfies readonly (readonly [RuleStepKind, string])[];

export const ruleMaxSteps = 19;

const createId = () => crypto.randomUUID();

export const createRuleCondition = (
  type: RuleConditionType = "from"
): RuleCondition => ({
  id: createId(),
  negated: false,
  type,
  value: type === "has" ? "attachment" : "",
});

export const createRuleConditionSet = (): RuleConditionSet => ({
  conditions: [createRuleCondition()],
  id: createId(),
  matchMode: "all",
});

export const createRuleStep = (): RuleStep => ({
  addIds: [],
  id: createId(),
  kind: "set-labels",
  mode: "add-labels",
  removeIds: [],
});

export const createRuleDraft = (): RuleDraft => ({
  enabled: true,
  groups: [],
  main: createRuleConditionSet(),
  name: "",
  steps: [createRuleStep()],
  stopProcessing: false,
});

const conditionsFromSearch = (search: StructuredMailSearch) => [
  ...search.filters.map((filter) => ({
    id: createId(),
    negated: filter.negated === true,
    type: filter.type,
    value: filter.value,
  })),
  ...(search.text.trim().length > 0
    ? [
        {
          id: createId(),
          negated: false,
          type: "text" as const,
          value: search.text,
        },
      ]
    : []),
];

const searchFromConditions = (conditions: readonly RuleCondition[]) =>
  normalizeStructuredMailSearch({
    filters: conditions.flatMap(({ negated, type, value }) =>
      type === "text"
        ? []
        : [
            {
              ...(negated ? { negated: true } : {}),
              type,
              value: type === "has" ? "attachment" : value,
            },
          ]
    ),
    text:
      conditions.find((condition) => condition.type === "text")?.value ?? "",
  });

const stepFromAction = (
  action: Exclude<ManagedMailboxRuleAction, { kind: "stop-processing" }>
): RuleStep => {
  const id = createId();
  if (action.kind === "forward") {
    return { ...action, id, recipients: action.recipients.join(", ") };
  }
  if (action.kind === "set-labels") {
    return {
      ...action,
      id,
      mode:
        action.addIds.length === 0 && action.removeIds.length > 0
          ? "remove-labels"
          : "add-labels",
    };
  }
  return { ...action, id };
};

/** Returns null when the stored conditions no longer parse. */
export const createRuleDraftFromRule = (
  rule: ManagedRule
): RuleDraft | null => {
  const search = structuredMailSearchSchema.safeParse(rule.search);
  const groups = managedMailboxRuleConditionGroupSchema
    .array()
    .safeParse(rule.conditionGroups ?? []);
  if (!search.success || !groups.success) {
    return null;
  }
  const actions = getManagedMailboxRuleActions({
    actions: rule.actions,
    labelIds: rule.labelIds,
  });
  return {
    enabled: rule.enabled,
    groups: groups.data.map((group) => ({
      conditions: conditionsFromSearch(group.search),
      id: createId(),
      matchMode: group.matchMode,
    })),
    main: {
      conditions: conditionsFromSearch(search.data),
      id: createId(),
      matchMode: rule.matchMode,
    },
    name: rule.name,
    steps: actions.flatMap((action) =>
      action.kind === "stop-processing" ? [] : [stepFromAction(action)]
    ),
    stopProcessing: actions.some((action) => action.kind === "stop-processing"),
  };
};

export const splitRuleRecipients = (recipients: string) =>
  recipients
    .split(/[,;\n]/u)
    .map((recipient) => recipient.trim())
    .filter((recipient) => recipient.length > 0);

export const createRuleDefinition = (
  draft: RuleDraft
): ManagedMailboxRuleDefinition => {
  const actions: ManagedMailboxRuleAction[] = draft.steps.map((step) => {
    if (step.kind === "forward") {
      return {
        includeAttachments: step.includeAttachments,
        kind: "forward",
        recipients: splitRuleRecipients(step.recipients),
      };
    }
    if (step.kind === "set-labels") {
      return {
        addIds: step.addIds,
        kind: step.kind,
        removeIds: step.removeIds,
      };
    }
    const { id: _id, ...action } = step;
    return action;
  });
  if (draft.stopProcessing) {
    actions.push({ kind: "stop-processing" });
  }
  return {
    actions,
    conditionGroups: draft.groups.map((group) => ({
      matchMode: group.matchMode,
      search: searchFromConditions(group.conditions),
    })),
    enabled: draft.enabled,
    labelIds: [
      ...new Set(
        actions.flatMap((action) =>
          action.kind === "set-labels" ? action.addIds : []
        )
      ),
    ],
    matchMode: draft.main.matchMode,
    name: draft.name.trim(),
    search: searchFromConditions(draft.main.conditions),
  };
};

/** A stable draft fingerprint for unsaved-change and stale-preview checks. */
export const serializeRuleDraft = (draft: RuleDraft) =>
  JSON.stringify(draft, (key, value: unknown) =>
    key === "id" ? undefined : value
  );

export const getRuleDraftProblem = (draft: RuleDraft) => {
  if (draft.name.trim().length === 0) {
    return "Name this rule.";
  }
  if (draft.main.conditions.length === 0 && draft.groups.length === 0) {
    return "Add a condition.";
  }
  if (draft.groups.some((group) => group.conditions.length === 0)) {
    return "Add a condition to each group, or remove the group.";
  }
  if (
    [draft.main, ...draft.groups].some((set) =>
      set.conditions.some((condition) => condition.value.trim().length === 0)
    )
  ) {
    return "Fill in every condition.";
  }
  if (draft.steps.length === 0 && !draft.stopProcessing) {
    return "Add a step.";
  }
  if (
    draft.steps.some(
      (step) =>
        step.kind === "set-labels" &&
        step.addIds.length === 0 &&
        step.removeIds.length === 0
    )
  ) {
    return "Choose a label for every label step.";
  }
  const parsed = managedMailboxRuleDefinitionSchema.safeParse(
    createRuleDefinition(draft)
  );
  if (parsed.success) {
    return null;
  }
  return parsed.error.issues.some((issue) => issue.path.includes("recipients"))
    ? "Forward to one to five valid email addresses."
    : "Check this rule and try again.";
};

export const getRuleStepKind = (step: RuleStep): RuleStepKind => {
  if (step.kind === "set-labels") {
    return step.mode;
  }
  return step.kind;
};

export const changeRuleStepKind = (
  step: RuleStep,
  kind: RuleStepKind
): RuleStep => {
  const labelIds =
    step.kind === "set-labels" ? [...step.addIds, ...step.removeIds] : [];
  if (kind === "add-labels") {
    return {
      addIds: labelIds,
      id: step.id,
      kind: "set-labels",
      mode: kind,
      removeIds: [],
    };
  }
  if (kind === "remove-labels") {
    return {
      addIds: [],
      id: step.id,
      kind: "set-labels",
      mode: kind,
      removeIds: labelIds,
    };
  }
  if (kind === "set-read") {
    return { id: step.id, kind, read: true };
  }
  if (kind === "move") {
    return { destination: "inbox", id: step.id, kind };
  }
  return { id: step.id, includeAttachments: false, kind, recipients: "" };
};

export const findRuleLabel = (labels: readonly MailboxLabel[], value: string) =>
  labels.find((label) => label.id === value) ??
  labels.find(
    (label) => label.name.toLocaleLowerCase() === value.toLocaleLowerCase()
  );

export const describeRuleCondition = (
  condition: RuleCondition,
  labels: readonly MailboxLabel[]
) => {
  const field = ruleConditionFields[condition.type];
  const label = condition.negated ? field.negatedLabel : field.label;
  if (field.input === "none") {
    return label;
  }
  let { value } = condition;
  if (field.input === "status") {
    value =
      ruleStatusOptions.find(([status]) => status === value)?.[1] ?? value;
  } else if (field.input === "label") {
    value = findRuleLabel(labels, value)?.name ?? value;
  }
  return `${label} ${field.quoted === true ? `“${value}”` : value}`;
};

export const describeRuleConditions = (
  draft: RuleDraft,
  labels: readonly MailboxLabel[]
) => {
  const first = draft.main.conditions[0] ?? draft.groups[0]?.conditions[0];
  if (first === undefined) {
    return "No conditions";
  }
  const more =
    draft.main.conditions.length -
    1 +
    draft.groups.reduce((count, group) => count + group.conditions.length, 0);
  const summary = describeRuleCondition(first, labels);
  return more > 0 ? `${summary} +${more} more` : summary;
};

const labelNames = (labels: readonly MailboxLabel[], ids: readonly string[]) =>
  ids
    .map((id) => findRuleLabel(labels, id)?.name ?? "Deleted label")
    .join(", ");

export const describeRuleStep = (
  step: RuleStep,
  labels: readonly MailboxLabel[]
) => {
  if (step.kind === "set-labels") {
    if (step.addIds.length === 0) {
      return `Remove ${labelNames(labels, step.removeIds)}`;
    }
    return step.removeIds.length === 0
      ? `Apply ${labelNames(labels, step.addIds)}`
      : `Apply ${labelNames(labels, step.addIds)}, remove ${labelNames(labels, step.removeIds)}`;
  }
  if (step.kind === "set-read") {
    return step.read ? "Mark read" : "Mark unread";
  }
  if (step.kind === "move") {
    return `Move to ${ruleMoveDestinations.find(([destination]) => destination === step.destination)?.[1] ?? step.destination}`;
  }
  return `Forward to ${splitRuleRecipients(step.recipients).join(", ")}${step.includeAttachments ? " with attachments" : ""}`;
};

export const describeRuleActions = (
  actions: readonly ManagedMailboxRuleAction[],
  labels: readonly MailboxLabel[]
) =>
  actions.map((action) =>
    action.kind === "stop-processing"
      ? "Stop later rules"
      : describeRuleStep(stepFromAction(action), labels)
  );
