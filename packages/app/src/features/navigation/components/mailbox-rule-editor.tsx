"use client";

import {
  Cancel01Icon,
  Mail01Icon,
  PlusSignIcon,
} from "@hugeicons/core-free-icons";
import { useUnsavedChangesGuard } from "@quieter/app/components/unsaved-changes-guard";
import { AutomationEditor } from "@quieter/app/features/mail-actions/components/automation-editor";
import { mailboxLabelPillToneByColor } from "@quieter/app/features/message-labels/domain/mailbox-label-presentation";
import { MailLayoutRegion } from "@quieter/app/features/motion/mail-layout-region";
import type {
  ManagedRule,
  ManagedRulePreview,
} from "@quieter/app/features/navigation/components/mailbox-organizer-types";
import { toastError } from "@quieter/app/lib/error-toast";
import { getManagedRulesQueryKey } from "@quieter/app/lib/managed-mailbox-organization-query";
import { orpc } from "@quieter/app/lib/orpc";
import { isSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import type { MailboxLabel } from "@quieter/mail/mailbox-organization";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { Checkbox, CheckboxIndicator } from "@quieter/ui/checkbox";
import { Field, FieldLabel } from "@quieter/ui/field";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import { Pill } from "@quieter/ui/pill";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { Surface } from "@quieter/ui/surface";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { Toggle, ToggleGroup } from "@quieter/ui/toggle";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence } from "motion/react";
import { useId, useMemo, useState } from "react";
import type { ReactNode } from "react";

import { demoRules } from "../../../lib/managed-mail/demo-rules";
import {
  changeRuleStepKind,
  createRuleCondition,
  createRuleConditionSet,
  createRuleDefinition,
  createRuleStep,
  findRuleLabel,
  getRuleDraftProblem,
  getRuleStepKind,
  ruleConditionFields,
  ruleConditionTypes,
  ruleMaxSteps,
  ruleMoveDestinations,
  ruleNegatableConditionTypes,
  ruleStatusOptions,
  ruleStepKinds,
  serializeRuleDraft,
} from "./mailbox-rule-draft";
import type {
  RuleCondition,
  RuleConditionSet,
  RuleDraft,
  RuleStep,
  RuleStepKind,
} from "./mailbox-rule-draft";

export const RuleLabelPill = ({ label }: { label: MailboxLabel }) => (
  <Pill
    className="max-w-36 min-w-0 shrink"
    customColor={
      label.color?.startsWith("#") === true ? label.color : undefined
    }
    size="xs"
    title={label.name}
    tone={
      label.color === null
        ? "gray"
        : (mailboxLabelPillToneByColor[label.color] ?? "gray")
    }
  >
    <span className="truncate">{label.name}</span>
  </Pill>
);

const conditionKey = (condition: Pick<RuleCondition, "negated" | "type">) =>
  condition.negated ? `not:${condition.type}` : condition.type;

const conditionFieldItems = [
  ...ruleConditionTypes.map((type) => ({
    label: ruleConditionFields[type].label,
    value: type,
  })),
  ...ruleConditionTypes.flatMap((type) =>
    type === "text"
      ? []
      : [
          {
            label: ruleConditionFields[type].negatedLabel,
            value: conditionKey({ negated: true, type }),
          },
        ]
  ),
];

const changeConditionField = (
  condition: RuleCondition,
  key: string
): RuleCondition => {
  const negated = key.startsWith("not:");
  const type = ruleConditionTypes.find(
    (candidate) => candidate === key.replace(/^not:/u, "")
  );
  if (type === undefined) {
    return condition;
  }
  const keepsValue =
    ruleConditionFields[type].input === "text" &&
    ruleConditionFields[condition.type].input === "text";
  return {
    ...createRuleCondition(type),
    id: condition.id,
    negated,
    value: keepsValue ? condition.value : createRuleCondition(type).value,
  };
};

const RemoveRowButton = ({
  disabled,
  label,
  onClick,
}: {
  disabled?: boolean;
  label: string;
  onClick: () => void;
}) => (
  <IconButtonTooltip label={label}>
    <Button
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      size="icon-sm"
      type="button"
      variant="ghost"
    >
      <Icon aria-hidden icon={Cancel01Icon} />
    </Button>
  </IconButtonTooltip>
);

const AddRowButton = ({
  children,
  disabled,
  onClick,
}: {
  children: ReactNode;
  disabled?: boolean;
  onClick: () => void;
}) => (
  <Button
    disabled={disabled}
    onClick={onClick}
    size="sm"
    type="button"
    variant="ghost"
  >
    <Icon aria-hidden icon={PlusSignIcon} />
    {children}
  </Button>
);

const LabelSelect = ({
  label,
  labels,
  onChange,
  value,
}: {
  label: string;
  labels: readonly MailboxLabel[];
  onChange: (value: string[]) => void;
  value: string[];
}) => {
  const userLabels = labels.filter((candidate) => candidate.type === "user");
  const missing = value.filter(
    (id) => !userLabels.some((candidate) => candidate.id === id)
  );
  return (
    <Select
      items={[
        ...userLabels.map((candidate) => ({
          label: candidate.name,
          value: candidate.id,
        })),
        ...missing.map((id) => ({ label: "Deleted label", value: id })),
      ]}
      multiple
      onValueChange={onChange}
      value={value}
    >
      <SelectTrigger aria-label={label} className="min-w-0 flex-1">
        <SelectValue>
          {(selected: string[]) =>
            selected.length === 0 ? (
              <Text as="span" size="sm" tone="muted">
                {userLabels.length === 0 ? "No labels yet" : "Choose labels"}
              </Text>
            ) : (
              <span className="flex min-w-0 items-center gap-1 overflow-hidden">
                {selected.map((id) => {
                  const match = findRuleLabel(labels, id);
                  return match ? (
                    <RuleLabelPill key={id} label={match} />
                  ) : (
                    <Pill key={id} size="xs" tone="destructive">
                      Deleted label
                    </Pill>
                  );
                })}
              </span>
            )
          }
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {userLabels.map((candidate) => (
          <SelectItem key={candidate.id} value={candidate.id}>
            {candidate.name}
          </SelectItem>
        ))}
        {missing.map((id) => (
          <SelectItem key={id} value={id}>
            Deleted label
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};

const ConditionValue = ({
  condition,
  labels,
  onChange,
}: {
  condition: RuleCondition;
  labels: readonly MailboxLabel[];
  onChange: (value: string) => void;
}) => {
  const field = ruleConditionFields[condition.type];
  const ariaLabel = `${condition.negated ? field.negatedLabel : field.label} value`;
  if (field.input === "none") {
    return <div className="min-w-0 flex-1" />;
  }
  if (field.input === "status" || field.input === "label") {
    const options: { label: string; value: string }[] =
      field.input === "status"
        ? ruleStatusOptions.map(([value, label]) => ({ label, value }))
        : labels.flatMap((label) =>
            label.type === "user"
              ? [{ label: label.name, value: label.id }]
              : []
          );
    if (
      condition.value.length > 0 &&
      !options.some((option) => option.value === condition.value)
    ) {
      options.push({
        label:
          field.input === "label"
            ? (findRuleLabel(labels, condition.value)?.name ?? condition.value)
            : condition.value,
        value: condition.value,
      });
    }
    return (
      <Select
        items={options}
        onValueChange={(next) => {
          if (next !== null) {
            onChange(next);
          }
        }}
        value={condition.value.length > 0 ? condition.value : null}
      >
        <SelectTrigger aria-label={ariaLabel} className="min-w-0 flex-1">
          <SelectValue placeholder="Choose" />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  return (
    <Input
      aria-label={ariaLabel}
      className="min-w-0 flex-1"
      onChange={(event) => {
        onChange(event.target.value);
      }}
      placeholder={field.placeholder}
      value={condition.value}
    />
  );
};

const ConditionRow = ({
  canRemove,
  condition,
  labels,
  onChange,
  onRemove,
  textTaken,
}: {
  canRemove: boolean;
  condition: RuleCondition;
  labels: readonly MailboxLabel[];
  onChange: (condition: RuleCondition) => void;
  onRemove: () => void;
  textTaken: boolean;
}) => (
  <div className="flex flex-wrap items-center gap-2 pb-2">
    <Select
      items={conditionFieldItems}
      onValueChange={(key) => {
        if (key !== null) {
          onChange(changeConditionField(condition, key));
        }
      }}
      value={conditionKey(condition)}
    >
      <SelectTrigger aria-label="Condition" className="sm:w-48">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {ruleConditionTypes.map((type) => (
          <SelectItem
            disabled={type === "text" && textTaken}
            key={type}
            value={type}
          >
            {ruleConditionFields[type].label}
          </SelectItem>
        ))}
        <SelectSeparator />
        <SelectGroup>
          <SelectGroupLabel>Exclude</SelectGroupLabel>
          {ruleConditionTypes.flatMap((type) =>
            type !== "text" &&
            (ruleNegatableConditionTypes.some(
              (negatable) => negatable === type
            ) ||
              conditionKey(condition) === `not:${type}`)
              ? [
                  <SelectItem key={type} value={`not:${type}`}>
                    {ruleConditionFields[type].negatedLabel}
                  </SelectItem>,
                ]
              : []
          )}
        </SelectGroup>
      </SelectContent>
    </Select>
    <div className="flex min-w-0 flex-1 basis-56 items-center gap-2">
      <ConditionValue
        condition={condition}
        labels={labels}
        onChange={(value) => {
          onChange({ ...condition, value });
        }}
      />
      <RemoveRowButton
        disabled={!canRemove}
        label="Remove condition"
        onClick={onRemove}
      />
    </div>
  </div>
);

const MatchModeToggle = ({
  onChange,
  set,
}: {
  onChange: (set: RuleConditionSet) => void;
  set: RuleConditionSet;
}) =>
  set.conditions.length > 1 ? (
    <ToggleGroup aria-label="Match" value={[set.matchMode]}>
      {(["all", "any"] as const).map((mode) => (
        <Toggle
          key={mode}
          onClick={() => {
            onChange({ ...set, matchMode: mode });
          }}
          type="button"
          value={mode}
        >
          {mode === "all" ? "Match all" : "Match any"}
        </Toggle>
      ))}
    </ToggleGroup>
  ) : null;

const ConditionRows = ({
  labels,
  onChange,
  set,
}: {
  labels: readonly MailboxLabel[];
  onChange: (set: RuleConditionSet) => void;
  set: RuleConditionSet;
}) => (
  <AnimatePresence initial={false}>
    {set.conditions.map((condition) => (
      <MailLayoutRegion key={condition.id}>
        <ConditionRow
          canRemove={set.conditions.length > 1}
          condition={condition}
          labels={labels}
          onChange={(next) => {
            onChange({
              ...set,
              conditions: set.conditions.map((candidate) =>
                candidate.id === next.id ? next : candidate
              ),
            });
          }}
          onRemove={() => {
            onChange({
              ...set,
              conditions: set.conditions.filter(
                (candidate) => candidate.id !== condition.id
              ),
            });
          }}
          textTaken={set.conditions.some(
            (candidate) =>
              candidate.type === "text" && candidate.id !== condition.id
          )}
        />
      </MailLayoutRegion>
    ))}
  </AnimatePresence>
);

const addCondition = (set: RuleConditionSet): RuleConditionSet => ({
  ...set,
  conditions: [...set.conditions, createRuleCondition()],
});

const ConditionsSection = ({
  draft,
  labels,
  onChange,
}: {
  draft: RuleDraft;
  labels: readonly MailboxLabel[];
  onChange: (draft: RuleDraft) => void;
}) => {
  const updateGroup = (next: RuleConditionSet) => {
    onChange({
      ...draft,
      groups: draft.groups.map((candidate) =>
        candidate.id === next.id ? next : candidate
      ),
    });
  };
  return (
    <section className="space-y-2">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
        <Text as="h3" size="sm" weight="medium">
          When
        </Text>
        <MatchModeToggle
          onChange={(main) => {
            onChange({ ...draft, main });
          }}
          set={draft.main}
        />
      </div>
      <div>
        <ConditionRows
          labels={labels}
          onChange={(main) => {
            onChange({ ...draft, main });
          }}
          set={draft.main}
        />
        <div className="flex flex-wrap gap-1">
          <AddRowButton
            onClick={() => {
              onChange({ ...draft, main: addCondition(draft.main) });
            }}
          >
            Add condition
          </AddRowButton>
          <AddRowButton
            onClick={() => {
              onChange({
                ...draft,
                groups: [...draft.groups, createRuleConditionSet()],
              });
            }}
          >
            Add group
          </AddRowButton>
        </div>
        <AnimatePresence initial={false}>
          {draft.groups.map((group, index) => (
            <MailLayoutRegion key={group.id}>
              <div className="pt-2">
                <Surface padding="snug" variant="section">
                  <div className="mb-2 flex min-h-8 flex-wrap items-center gap-2">
                    <Text as="p" className="me-auto" size="sm" tone="muted">
                      {index === 0 ? "And also" : "And"}
                    </Text>
                    <MatchModeToggle onChange={updateGroup} set={group} />
                    <RemoveRowButton
                      label="Remove group"
                      onClick={() => {
                        onChange({
                          ...draft,
                          groups: draft.groups.filter(
                            (candidate) => candidate.id !== group.id
                          ),
                        });
                      }}
                    />
                  </div>
                  <ConditionRows
                    labels={labels}
                    onChange={updateGroup}
                    set={group}
                  />
                  <AddRowButton
                    onClick={() => {
                      updateGroup(addCondition(group));
                    }}
                  >
                    Add condition
                  </AddRowButton>
                </Surface>
              </div>
            </MailLayoutRegion>
          ))}
        </AnimatePresence>
      </div>
    </section>
  );
};

const StepValue = ({
  labels,
  onChange,
  step,
}: {
  labels: readonly MailboxLabel[];
  onChange: (step: RuleStep) => void;
  step: RuleStep;
}) => {
  if (step.kind === "set-labels") {
    return getRuleStepKind(step) === "remove-labels" ? (
      <LabelSelect
        label="Labels to remove"
        labels={labels}
        onChange={(removeIds) => {
          onChange({ ...step, removeIds });
        }}
        value={step.removeIds}
      />
    ) : (
      <LabelSelect
        label="Labels to apply"
        labels={labels}
        onChange={(addIds) => {
          onChange({ ...step, addIds });
        }}
        value={step.addIds}
      />
    );
  }
  if (step.kind === "set-read") {
    return (
      <Select
        items={[
          { label: "Read", value: "read" },
          { label: "Unread", value: "unread" },
        ]}
        onValueChange={(value) => {
          onChange({ ...step, read: value === "read" });
        }}
        value={step.read ? "read" : "unread"}
      >
        <SelectTrigger aria-label="Read state" className="min-w-0 flex-1">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="read">Read</SelectItem>
          <SelectItem value="unread">Unread</SelectItem>
        </SelectContent>
      </Select>
    );
  }
  if (step.kind === "move") {
    return (
      <Select
        items={ruleMoveDestinations.map(([value, label]) => ({ label, value }))}
        onValueChange={(value) => {
          const destination = ruleMoveDestinations.find(
            ([candidate]) => candidate === value
          )?.[0];
          if (destination !== undefined) {
            onChange({ ...step, destination });
          }
        }}
        value={step.destination}
      >
        <SelectTrigger aria-label="Destination" className="min-w-0 flex-1">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {ruleMoveDestinations.map(([value, label]) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  return (
    <Input
      aria-label="Forward recipients"
      className="min-w-0 flex-1"
      onChange={(event) => {
        onChange({ ...step, recipients: event.target.value });
      }}
      placeholder="name@example.com, another@example.com"
      value={step.recipients}
    />
  );
};

const StepDetails = ({
  labels,
  onChange,
  step,
}: {
  labels: readonly MailboxLabel[];
  onChange: (step: RuleStep) => void;
  step: RuleStep;
}) => {
  const checkboxId = useId();
  if (
    step.kind === "set-labels" &&
    step.mode === "add-labels" &&
    step.removeIds.length > 0
  ) {
    return (
      <div className="flex w-full min-w-0 items-center gap-2 sm:ps-38">
        <Text as="span" className="shrink-0" size="sm" tone="muted">
          And remove
        </Text>
        <LabelSelect
          label="Labels to remove"
          labels={labels}
          onChange={(removeIds) => {
            onChange({ ...step, removeIds });
          }}
          value={step.removeIds}
        />
        <div className="size-7 shrink-0" />
      </div>
    );
  }
  if (step.kind === "forward") {
    return (
      <label
        className="flex w-full items-center gap-2 text-body-sm sm:ps-38"
        htmlFor={checkboxId}
      >
        <Checkbox
          checked={step.includeAttachments}
          id={checkboxId}
          onCheckedChange={(includeAttachments) => {
            onChange({ ...step, includeAttachments });
          }}
        >
          <CheckboxIndicator />
        </Checkbox>
        Include attachments
      </label>
    );
  }
  return null;
};

const StepsSection = ({
  draft,
  labels,
  onChange,
}: {
  draft: RuleDraft;
  labels: readonly MailboxLabel[];
  onChange: (draft: RuleDraft) => void;
}) => {
  const stopId = useId();
  const updateStep = (next: RuleStep) => {
    onChange({
      ...draft,
      steps: draft.steps.map((candidate) =>
        candidate.id === next.id ? next : candidate
      ),
    });
  };
  return (
    <section className="space-y-2">
      <Text
        as="h3"
        className="flex min-h-8 items-center"
        size="sm"
        weight="medium"
      >
        Then
      </Text>
      <div>
        <AnimatePresence initial={false}>
          {draft.steps.map((step) => (
            <MailLayoutRegion key={step.id}>
              <div className="flex flex-wrap items-center gap-2 pb-2">
                <Select
                  items={ruleStepKinds.map(([value, label]) => ({
                    label,
                    value,
                  }))}
                  onValueChange={(kind: RuleStepKind | null) => {
                    if (kind !== null) {
                      updateStep(changeRuleStepKind(step, kind));
                    }
                  }}
                  value={getRuleStepKind(step)}
                >
                  <SelectTrigger aria-label="Step" className="sm:w-36">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ruleStepKinds.map(([value, label]) => (
                      <SelectItem
                        disabled={
                          (value === "set-read" || value === "move") &&
                          draft.steps.some(
                            (other) =>
                              other.id !== step.id && other.kind === value
                          )
                        }
                        key={value}
                        value={value}
                      >
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <div className="flex min-w-0 flex-1 basis-56 items-center gap-2">
                  <StepValue
                    labels={labels}
                    onChange={updateStep}
                    step={step}
                  />
                  <RemoveRowButton
                    disabled={draft.steps.length === 1 && !draft.stopProcessing}
                    label="Remove step"
                    onClick={() => {
                      onChange({
                        ...draft,
                        steps: draft.steps.filter(
                          (candidate) => candidate.id !== step.id
                        ),
                      });
                    }}
                  />
                </div>
                <StepDetails
                  labels={labels}
                  onChange={updateStep}
                  step={step}
                />
              </div>
            </MailLayoutRegion>
          ))}
        </AnimatePresence>
        <AddRowButton
          disabled={draft.steps.length >= ruleMaxSteps}
          onClick={() => {
            onChange({ ...draft, steps: [...draft.steps, createRuleStep()] });
          }}
        >
          Add step
        </AddRowButton>
      </div>
      <label
        className="flex items-center gap-2 pt-4 text-body-sm"
        htmlFor={stopId}
      >
        <Checkbox
          checked={draft.stopProcessing}
          id={stopId}
          onCheckedChange={(stopProcessing) => {
            onChange({ ...draft, stopProcessing });
          }}
        >
          <CheckboxIndicator />
        </Checkbox>
        Stop later rules when this one matches
      </label>
    </section>
  );
};

const RulePreviewPanel = ({
  current,
  draft,
  labels,
  onPreview,
  pending,
  result,
}: {
  current: boolean;
  draft: RuleDraft;
  labels: readonly MailboxLabel[];
  onPreview: () => void;
  pending: boolean;
  result: ManagedRulePreview | null;
}) => {
  const appliedLabels = draft.steps
    .flatMap((step) => (step.kind === "set-labels" ? step.addIds : []))
    .flatMap((id) => findRuleLabel(labels, id) ?? [])
    .slice(0, 2);
  let title = "Preview matching mail";
  let description = "See which existing messages this rule matches.";
  if (result !== null && current) {
    title = `${result.count} matching ${result.count === 1 ? "message" : "messages"} in ${result.threadCount} ${result.threadCount === 1 ? "conversation" : "conversations"}`;
    description = `${"syncedOnly" in result && result.syncedOnly ? "Only synced mail was checked." : "Preview only."} No messages have changed.${result.estimatedForwardCount > 0 ? ` Up to ${result.estimatedForwardCount} would be forwarded.` : ""}`;
  } else if (result !== null) {
    description = "The rule changed. Refresh to see what it matches now.";
  }
  return (
    <Surface variant="section">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-56">
          <Text as="p" weight="medium">
            {title}
          </Text>
          <Text as="p" className="mt-0.5" size="sm" tone="muted">
            {description}
          </Text>
        </div>
        <Button
          disabled={pending}
          onClick={onPreview}
          pending={pending}
          pendingLabel="Previewing…"
          size="sm"
          type="button"
          variant="secondary"
        >
          {result === null ? "Preview" : "Refresh preview"}
        </Button>
      </div>
      <AnimatePresence initial={false}>
        {result !== null && current && result.samples.length > 0 ? (
          <MailLayoutRegion>
            <ul className="space-y-1 pt-3">
              {result.samples.map((sample) => (
                <li className="flex min-h-8 items-center gap-3" key={sample.id}>
                  <Icon aria-hidden icon={Mail01Icon} size={16} tone="muted" />
                  <Text as="span" className="min-w-0 flex-1" size="sm" truncate>
                    {sample.subject || "(No subject)"}
                  </Text>
                  <Text
                    as="span"
                    className="hidden max-w-48 sm:block"
                    size="sm"
                    tone="muted"
                    truncate
                  >
                    {sample.from}
                  </Text>
                  {appliedLabels.map((label) => (
                    <RuleLabelPill key={label.id} label={label} />
                  ))}
                </li>
              ))}
            </ul>
          </MailLayoutRegion>
        ) : null}
      </AnimatePresence>
    </Surface>
  );
};

export const MailboxRuleEditor = ({
  initialDraft,
  labels,
  mailboxId,
  onClosed,
  rule,
}: {
  initialDraft: RuleDraft;
  labels: readonly MailboxLabel[];
  mailboxId: string;
  onClosed: () => void;
  rule: ManagedRule | null;
}) => {
  const queryClient = useQueryClient();
  const demo = isSandboxMailboxId(mailboxId);
  const [open, setOpen] = useState(true);
  const [saved, setSaved] = useState(false);
  const [draft, setDraft] = useState(initialDraft);
  const baseline = useMemo(
    () => serializeRuleDraft(initialDraft),
    [initialDraft]
  );
  const [showProblem, setShowProblem] = useState(false);
  const [preview, setPreview] = useState<{
    key: string;
    result: ManagedRulePreview;
  } | null>(null);
  const createMutation = useMutation(
    orpc.mail.createManagedRule.mutationOptions(
      demo ? { mutationFn: demoRules.create } : {}
    )
  );
  const updateMutation = useMutation(
    orpc.mail.updateManagedRule.mutationOptions(
      demo ? { mutationFn: demoRules.update } : {}
    )
  );
  const previewMutation = useMutation(
    orpc.mail.previewManagedRule.mutationOptions(
      demo
        ? {
            mutationFn: async (input) => await demoRules.preview(input, labels),
          }
        : {}
    )
  );
  const draftKey = serializeRuleDraft(draft);
  const { dialog, discardThen } = useUnsavedChangesGuard({
    dirty: !saved && draftKey !== baseline,
  });
  const problem = getRuleDraftProblem(draft);
  const savePending = createMutation.isPending || updateMutation.isPending;

  const requestClose = () => {
    void discardThen(() => {
      setOpen(false);
    });
  };

  const runPreview = async () => {
    if (problem !== null) {
      setShowProblem(true);
      return;
    }
    try {
      const result = await previewMutation.mutateAsync({
        definition: createRuleDefinition(draft),
        mailboxId,
      });
      setPreview({ key: draftKey, result });
    } catch (error) {
      toastError(error, {
        boundary: "mailbox-organizer",
        fallback: "Could not preview rule.",
      });
    }
  };

  const save = async () => {
    if (problem !== null) {
      setShowProblem(true);
      return;
    }
    const definition = createRuleDefinition(draft);
    try {
      await (rule === null
        ? createMutation.mutateAsync({ definition, mailboxId })
        : updateMutation.mutateAsync({
            definition,
            expectedRevision: rule.revision,
            mailboxId,
            ruleId: rule.id,
          }));
      setSaved(true);
      if (!rule) {
        toast.success(`Created “${definition.name}”.`);
      }
      setOpen(false);
      await queryClient.invalidateQueries({
        queryKey: getManagedRulesQueryKey(mailboxId),
      });
    } catch (error) {
      toastError(error, {
        boundary: "mailbox-organizer",
        fallback: "Could not save rule.",
      });
    }
  };

  let description = "This rule runs for the whole mailbox on new mail.";
  if (demo) {
    description = "Rules are saved in this browser and won’t run on demo mail.";
  } else if (rule && !rule.enabled) {
    description = [
      rule.disabledReason,
      "This rule stays paused after you save.",
    ]
      .filter(Boolean)
      .join(" ");
  } else if (rule !== null) {
    description =
      "This rule runs for the whole mailbox. Saving changes only affects new mail.";
  }

  return (
    <AutomationEditor
      open={open}
      onClosed={onClosed}
      pending={savePending}
      onRequestClose={requestClose}
      title={rule === null ? "New mailbox rule" : "Edit mailbox rule"}
      description={description}
    >
      {dialog}
      <Field>
        <FieldLabel>Rule name</FieldLabel>
        <Input
          aria-label="Rule name"
          onChange={(event) => {
            setDraft({ ...draft, name: event.target.value });
          }}
          placeholder="Print invoices"
          value={draft.name}
        />
      </Field>
      <ConditionsSection draft={draft} labels={labels} onChange={setDraft} />
      <StepsSection draft={draft} labels={labels} onChange={setDraft} />
      <RulePreviewPanel
        current={preview?.key === draftKey}
        draft={draft}
        labels={labels}
        onPreview={() => void runPreview()}
        pending={previewMutation.isPending}
        result={preview?.result ?? null}
      />
      <div>
        <AnimatePresence initial={false}>
          {showProblem && problem !== null ? (
            <MailLayoutRegion>
              <div className="pb-3">
                <Text as="p" role="alert" size="sm" tone="destructive">
                  {problem}
                </Text>
              </div>
            </MailLayoutRegion>
          ) : null}
        </AnimatePresence>
        <ActionFooter>
          <Button
            disabled={savePending}
            onClick={requestClose}
            type="button"
            variant="secondary"
          >
            Cancel
          </Button>
          <Button
            onClick={() => void save()}
            pending={savePending}
            pendingLabel="Saving…"
            type="button"
          >
            {rule === null ? "Create rule" : "Save changes"}
          </Button>
        </ActionFooter>
      </div>
    </AutomationEditor>
  );
};
