"use client";

import {
  ArrowDown01Icon,
  ArrowRight01Icon,
  ArrowUp01Icon,
  Delete01Icon,
  Edit01Icon,
  Tag01Icon,
} from "@hugeicons/core-free-icons";
import { MailLayoutRegion } from "@quieter/app/features/motion/mail-layout-region";
import type {
  RuleActionKind,
  MailboxOrganizerContentProps,
} from "@quieter/app/features/navigation/components/mailbox-organizer-types";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import { isManagedSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import {
  getManagedMailboxRuleActions,
  managedMailboxRuleConditionGroupSchema,
} from "@quieter/mail/mailbox-organization";
import type {
  ManagedMailboxRuleAction,
  ManagedMailboxRuleConditionGroup,
} from "@quieter/mail/mailbox-organization";
import {
  serializeStructuredSearchState,
  structuredMailSearchSchema,
} from "@quieter/mail/search";
import type { RouterOutputs } from "@quieter/orpc";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { Checkbox, CheckboxIndicator } from "@quieter/ui/checkbox";
import {
  Dialog,
  DialogBody,
  DialogCloseButton,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@quieter/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@quieter/ui/field";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import { reorderLayoutTransition } from "@quieter/ui/reorder-motion";
import {
  SettingsCard,
  SettingsSectionLayout,
  settingsSurfaceVariants,
} from "@quieter/ui/settings-layout";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { Toggle, ToggleGroup } from "@quieter/ui/toggle";
import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, domMax, LazyMotion, m } from "motion/react";
import { useState } from "react";

const getPrimaryRuleAction = (actions: readonly ManagedMailboxRuleAction[]) =>
  actions.find((action) => action.kind !== "stop-processing") ?? actions[0];

const getRuleActionLabel = (actions: readonly ManagedMailboxRuleAction[]) => {
  const action = getPrimaryRuleAction(actions);
  if (action === undefined) {
    return "No action";
  }
  if (action.kind === "set-labels") {
    return "Apply labels";
  }
  if (action.kind === "set-read") {
    return action.read ? "Mark read" : "Mark unread";
  }
  if (action.kind === "move") {
    return action.destination === "inbox"
      ? "Move to Inbox"
      : `Move to ${action.destination[0]?.toUpperCase()}${action.destination.slice(1)}`;
  }
  if (action.kind === "forward") {
    return `Forward to ${action.recipients.join(", ")} ${action.includeAttachments ? "with attachments" : "without attachments"}`;
  }
  return "Stop processing";
};

const getRuleConditionGroups = (conditionGroups: unknown) => {
  const parsed = managedMailboxRuleConditionGroupSchema
    .array()
    .safeParse(conditionGroups);
  return parsed.success ? parsed.data : undefined;
};

const hasInvalidRuleConditionGroups = (
  storedConditionGroups: unknown,
  conditionGroups: ManagedMailboxRuleConditionGroup[] | undefined
) =>
  storedConditionGroups !== null &&
  storedConditionGroups !== undefined &&
  conditionGroups === undefined;

type RuleInputValidityParams = {
  actionKind: RuleActionKind;
  forwardRecipients: string;
  name: string;
  query: string;
  selectedLabelIds: string[];
  hasLabelRemovals: boolean;
};

const hasValidRuleInput = ({
  actionKind,
  forwardRecipients,
  hasLabelRemovals,
  name,
  query,
  selectedLabelIds,
}: RuleInputValidityParams) => {
  if (name.trim().length === 0 || query.trim().length === 0) {
    return false;
  }
  if (
    actionKind === "set-labels" &&
    selectedLabelIds.length === 0 &&
    !hasLabelRemovals
  ) {
    return false;
  }
  if (actionKind === "forward" && forwardRecipients.trim().length === 0) {
    return false;
  }
  return true;
};

const ManagedRuleActionEditor = (props: MailboxOrganizerContentProps) => {
  const {
    ruleActionKind,
    ruleForwardIncludesAttachments,
    ruleForwardRecipients,
    ruleMoveDestination,
    ruleReadState,
    ruleStopsProcessing,
    setRuleActionKind,
    setRuleForwardIncludesAttachments,
    setRuleForwardRecipients,
    setRuleMoveDestination,
    setRuleReadState,
    setRuleStopsProcessing,
  } = props;

  return (
    <div>
      <div className="space-y-2">
        <Text size="sm" weight="medium">
          Then
        </Text>
        <ToggleGroup
          aria-label="Rule action"
          className="grid grid-cols-2 sm:grid-cols-4"
          variant="plain"
          value={[ruleActionKind]}
        >
          {(
            [
              ["set-labels", "Apply labels"],
              ["set-read", "Read state"],
              ["move", "Move"],
              ["forward", "Forward"],
            ] as const
          ).map(([kind, label]) => (
            <Toggle
              key={kind}
              onClick={() => {
                setRuleActionKind(kind);
              }}
              type="button"
              value={kind}
            >
              {label}
            </Toggle>
          ))}
        </ToggleGroup>
        {ruleActionKind === "set-read" ? (
          <ToggleGroup
            aria-label="Read state"
            className="grid grid-cols-2"
            variant="plain"
            value={[String(ruleReadState)]}
          >
            {[true, false].map((read) => (
              <Toggle
                key={String(read)}
                onClick={() => {
                  setRuleReadState(read);
                }}
                type="button"
                value={String(read)}
              >
                {read ? "Mark read" : "Mark unread"}
              </Toggle>
            ))}
          </ToggleGroup>
        ) : null}
        {ruleActionKind === "move" ? (
          <ToggleGroup
            aria-label="Move destination"
            className="grid grid-cols-2"
            variant="plain"
            value={[ruleMoveDestination]}
          >
            {(["inbox", "spam", "trash"] as const).map((destination) => (
              <Toggle
                key={destination}
                onClick={() => {
                  setRuleMoveDestination(destination);
                }}
                type="button"
                value={destination}
              >
                {destination === "inbox"
                  ? "Move to Inbox"
                  : `Move to ${destination[0]?.toUpperCase()}${destination.slice(1)}`}
              </Toggle>
            ))}
          </ToggleGroup>
        ) : null}
        {ruleActionKind === "forward" ? (
          <div className="space-y-2">
            <Input
              aria-label="Forward recipients"
              onChange={(event) => {
                setRuleForwardRecipients(event.target.value);
              }}
              placeholder="Forward to email addresses"
              size="sm"
              value={ruleForwardRecipients}
            />
            <label
              className="flex items-center gap-2 text-body"
              htmlFor="rule-forward-includes-attachments"
            >
              <Checkbox
                checked={ruleForwardIncludesAttachments}
                id="rule-forward-includes-attachments"
                onCheckedChange={setRuleForwardIncludesAttachments}
              >
                <CheckboxIndicator />
              </Checkbox>
              Include attachments
            </label>
          </div>
        ) : null}
        <label
          className="flex items-center gap-2 text-body"
          htmlFor="rule-stop-processing"
        >
          <Checkbox
            checked={ruleStopsProcessing}
            id="rule-stop-processing"
            onCheckedChange={setRuleStopsProcessing}
          >
            <CheckboxIndicator />
          </Checkbox>
          Stop evaluating later rules after this match
        </label>
      </div>
    </div>
  );
};

const ManagedRuleLabelsEditor = (props: MailboxOrganizerContentProps) => {
  const {
    labelsData,
    ruleActionKind,
    selectedRuleLabelIdSet,
    setSelectedRuleLabelIds,
  } = props;

  return ruleActionKind === "set-labels" ? (
    <div>
      <div className="space-y-2">
        <Text size="sm" weight="medium">
          Apply these labels
        </Text>
        {labelsData !== undefined &&
          !labelsData.some((label) => label.type === "user") && (
            <Text size="sm" tone="muted">
              Create a label in Labels to use this action.
            </Text>
          )}
        {(labelsData ?? []).flatMap((label) =>
          label.type === "user"
            ? [
                <label
                  className="flex items-center gap-2 text-body"
                  htmlFor={`rule-label-${label.id}`}
                  key={label.id}
                >
                  <Checkbox
                    checked={selectedRuleLabelIdSet.has(label.id)}
                    id={`rule-label-${label.id}`}
                    onCheckedChange={(checked) => {
                      setSelectedRuleLabelIds((current) =>
                        checked
                          ? [...current, label.id]
                          : current.filter((labelId) => labelId !== label.id)
                      );
                    }}
                  >
                    <CheckboxIndicator />
                  </Checkbox>
                  <Icon aria-hidden size={14} tone="muted" icon={Tag01Icon} />
                  {label.name}
                </label>,
              ]
            : []
        )}
      </div>
    </div>
  ) : null;
};

const RulePreviewSummary = ({
  preview,
}: {
  preview: RouterOutputs["mail"]["previewManagedRule"];
}) => (
  <div className="space-y-2">
    <Text as="p" tone="muted">
      {preview.count} matching {preview.count === 1 ? "message" : "messages"} in{" "}
      {preview.threadCount}{" "}
      {preview.threadCount === 1 ? "conversation" : "conversations"}. Up to{" "}
      {preview.estimatedEffectCount} changes
      {preview.estimatedForwardCount > 0
        ? `, including up to ${preview.estimatedForwardCount} forwards`
        : ""}
      .
    </Text>
    {preview.samples.length > 0 && (
      <ul className="space-y-1">
        {preview.samples.map((sample) => (
          <li key={sample.id}>
            <Text as="p" size="sm" tone="muted">
              {sample.subject || "(No subject)"} from {sample.from}
            </Text>
          </li>
        ))}
      </ul>
    )}
  </div>
);

const ManagedRulePreviewActions = (props: MailboxOrganizerContentProps) => {
  const {
    createRuleMutation,
    editingRule,
    editingRuleId,
    editingRuleUpdatePending,
    preview,
    previewRule,
    previewRuleMutation,
    ruleActionKind,
    ruleForwardRecipients,
    ruleName,
    ruleQuery,
    saveRule,
    selectedRuleLabelIds,
  } = props;
  const validRuleInput = hasValidRuleInput({
    actionKind: ruleActionKind,
    forwardRecipients: ruleForwardRecipients,
    hasLabelRemovals:
      editingRule?.actions.some(
        (action) => action.kind === "set-labels" && action.removeIds.length > 0
      ) ?? false,
    name: ruleName,
    query: ruleQuery,
    selectedLabelIds: selectedRuleLabelIds,
  });

  return (
    <>
      <AnimatePresence initial={false}>
        {preview && (
          <MailLayoutRegion>
            <RulePreviewSummary preview={preview} />
          </MailLayoutRegion>
        )}
      </AnimatePresence>
      <ActionFooter>
        <Button
          disabled={
            (!props.dirty && !editingRule) ||
            createRuleMutation.isPending ||
            editingRuleUpdatePending
          }
          onClick={() => {
            void props.discardThen(props.resetRule);
          }}
          size="sm"
          type="button"
          variant="secondary"
        >
          Cancel
        </Button>
        <Button
          disabled={!validRuleInput || previewRuleMutation.isPending}
          onClick={() => void previewRule()}
          pending={previewRuleMutation.isPending}
          pendingLabel="Previewing…"
          size="sm"
          type="button"
          variant="secondary"
        >
          Preview
        </Button>
        <Button
          disabled={
            !validRuleInput ||
            createRuleMutation.isPending ||
            editingRuleUpdatePending
          }
          onClick={() => void saveRule()}
          pending={createRuleMutation.isPending || editingRuleUpdatePending}
          pendingLabel={
            editingRuleId !== null && editingRuleId !== ""
              ? "Updating…"
              : "Saving…"
          }
          size="sm"
          type="button"
        >
          {editingRuleId !== null && editingRuleId !== ""
            ? "Update rule"
            : "Save rule"}
        </Button>
      </ActionFooter>
    </>
  );
};

const ManagedRuleBuilder = (props: MailboxOrganizerContentProps) => {
  const {
    editingRule,
    editingRuleId,
    ruleMatchMode,
    ruleName,
    ruleQuery,
    setRuleMatchMode,
    setRuleName,
    setRuleQueryDraft,
  } = props;

  return (
    <SettingsSectionLayout
      title={editingRuleId ? "Edit rule" : "New rule"}
      description="Use the same filters as mail search to choose what this rule matches."
    >
      <SettingsCard>
        <div className={settingsSurfaceVariants({ variant: "body" })}>
          <Field>
            <FieldLabel>Rule name</FieldLabel>
            <Input
              aria-label="Rule name"
              onChange={(event) => {
                setRuleName(event.target.value);
              }}
              placeholder="Rule name"
              size="sm"
              value={ruleName}
            />
          </Field>
          <Field>
            <FieldLabel>When mail matches</FieldLabel>
            <Input
              aria-label="Rule search"
              onChange={(event) => {
                setRuleQueryDraft(event.target.value);
              }}
              placeholder="from:vendor@example.com subject:invoice"
              size="sm"
              value={ruleQuery}
            />
            <FieldDescription>
              For example, from:vendor@example.com subject:invoice
            </FieldDescription>
          </Field>
          <ToggleGroup
            aria-label="Rule match"
            className="grid grid-cols-2"
            variant="subtle"
            value={[ruleMatchMode]}
          >
            {(["all", "any"] as const).map((mode) => (
              <Toggle
                key={mode}
                onClick={() => {
                  setRuleMatchMode(mode);
                }}
                type="button"
                value={mode}
              >
                Match {mode}
              </Toggle>
            ))}
          </ToggleGroup>
          <ManagedRuleActionEditor {...props} />
          <ManagedRuleLabelsEditor {...props} />
          {editingRule &&
            (editingRule.actions.length > 1 ||
              editingRule.conditionGroups.length > 0 ||
              editingRule.actions.some(
                (action) =>
                  action.kind === "set-labels" && action.removeIds.length > 0
              )) && (
              <div className="space-y-1">
                <Text as="p" size="sm" weight="medium">
                  Saved actions and additional conditions
                </Text>
                {editingRule.actions.map((action, index) => (
                  <Text
                    as="p"
                    size="sm"
                    tone="muted"
                    // oxlint-disable-next-line react/no-array-index-key -- Saved effects may repeat and their order is significant.
                    key={`${JSON.stringify(action)}:${index}`}
                  >
                    {getRuleActionLabel([action])}
                    {action.kind === "set-labels" && action.removeIds.length > 0
                      ? `. Removes ${action.removeIds.map((id) => props.labelsData?.find((label) => label.id === id)?.name ?? id).join(", ")}`
                      : ""}
                  </Text>
                ))}
                {getRuleConditionGroups(editingRule.conditionGroups)?.map(
                  (group, index) => (
                    <Text
                      as="p"
                      size="sm"
                      tone="muted"
                      // oxlint-disable-next-line react/no-array-index-key -- Saved groups may contain identical filters.
                      key={`${JSON.stringify(group)}:${index}`}
                    >
                      Match {group.matchMode} of{" "}
                      {serializeStructuredSearchState(group.search)}
                    </Text>
                  )
                )}
              </div>
            )}
          <ManagedRulePreviewActions {...props} />
        </div>
      </SettingsCard>
    </SettingsSectionLayout>
  );
};

type ManagedRule = RouterOutputs["mail"]["listManagedRules"][number];

type ManagedRuleRowProps = MailboxOrganizerContentProps & {
  index: number;
  rule: ManagedRule;
  rules: ManagedRule[];
};

const ManagedRuleBackfillApproval = ({
  mailboxId,
  ruleId,
  ruleName,
  enabled,
  retryBackfillId,
  backfillMutation,
  invalidateBackfills,
}: MailboxOrganizerContentProps & {
  ruleId: string;
  ruleName: string;
  enabled: boolean;
  retryBackfillId?: string;
}) => {
  const [open, setOpen] = useState(false);
  const preview = useQuery({
    ...orpc.mail.previewManagedRuleBackfill.queryOptions({
      input: { mailboxId, retryBackfillId, ruleId },
    }),
    enabled: open,
    refetchOnWindowFocus: false,
    staleTime: 0,
  });
  const result = preview.data;
  const apply = async () => {
    if (!result) {
      return;
    }
    try {
      await backfillMutation.mutateAsync({
        cutoff: result.cutoff,
        expectedCount: result.count,
        expectedRevision: result.revision,
        mailboxId,
        retryBackfillId,
        ruleId,
      });
      setOpen(false);
      await invalidateBackfills();
    } catch (error) {
      toastError(error, { boundary: "mailbox-organizer" });
      await preview.refetch();
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {retryBackfillId ? (
        <DialogTrigger
          render={<Button disabled={!enabled} size="sm" variant="secondary" />}
        >
          Resume
        </DialogTrigger>
      ) : (
        <IconButtonTooltip label={`Apply ${ruleName} to existing mail`}>
          <DialogTrigger
            render={
              <Button
                aria-label={`Apply ${ruleName} to existing mail`}
                disabled={!enabled}
                size="icon-sm"
                type="button"
                variant="ghost"
              />
            }
          >
            <Icon aria-hidden icon={ArrowRight01Icon} />
          </DialogTrigger>
        </IconButtonTooltip>
      )}
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {retryBackfillId
              ? "Resume historical run"
              : "Apply rule to existing mail"}
          </DialogTitle>
          <DialogDescription>
            {result?.definition.name ?? ruleName}. Review the estimated scope
            before continuing.
          </DialogDescription>
        </DialogHeader>
        <DialogBody spacing="3">
          {preview.isFetching && (
            <Text as="p" tone="muted">
              Checking existing mail…
            </Text>
          )}
          {preview.isError && (
            <Text as="p" tone="muted">
              Could not preview this rule.
            </Text>
          )}
          {result && !preview.isFetching && !preview.isError && (
            <>
              <RulePreviewSummary preview={result} />
              <ul className="space-y-1">
                {result.actions.map((action, index) => (
                  // oxlint-disable-next-line react/no-array-index-key -- The approval lists each occurrence of a repeated effect.
                  <li key={`${JSON.stringify(action)}:${index}`}>
                    <Text as="p">{getRuleActionLabel([action])}</Text>
                  </li>
                ))}
              </ul>
              <Text as="p" size="sm" tone="muted">
                Cancelling stops future processing. Changes already made and
                messages already being processed may still take effect.
              </Text>
            </>
          )}
        </DialogBody>
        <DialogFooter>
          <DialogCloseButton disabled={backfillMutation.isPending}>
            Cancel
          </DialogCloseButton>
          <Button
            disabled={
              !result ||
              preview.isFetching ||
              preview.isError ||
              (result.count === 0 && retryBackfillId === undefined)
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
            {retryBackfillId ? "Resume run" : "Apply to existing mail"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

const ManagedRuleRow = (props: ManagedRuleRowProps) => {
  const {
    deleteRuleMutation,
    isRowActionPending,
    mailboxId,
    pendingReorderRuleId,
    reorderRulesMutation,
    ruleConditionGroupsRef,
    ruleEnabledRef,
    ruleActionsRef,
    runOptimisticRuleUpdate,
    runRuleReorder,
    runRuleRowAction,
    setEditingRule,
    setSavedPreview,
    setRuleActionKind,
    setRuleForwardIncludesAttachments,
    setRuleForwardRecipients,
    setRuleMatchMode,
    setRuleMoveDestination,
    setRuleName,
    setRuleQueryDraft,
    setRuleReadState,
    setRuleStopsProcessing,
    setSelectedRuleLabelIds,
    setRuleEnabledMutation,
    ruleRevisionRef,
    index,
    rule,
    rules,
  } = props;
  const [deleteOpen, setDeleteOpen] = useState(false);

  return (
    <m.div
      className={settingsSurfaceVariants({ variant: "insetStackedRow" })}
      key={rule.id}
      layout="position"
      transition={reorderLayoutTransition}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <Icon aria-hidden tone="muted" icon={Tag01Icon} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-body">{rule.name}</p>
          <p className="text-caption text-muted-fg">
            {rule.enabled ? "Enabled" : "Disabled"} /{" "}
            {getRuleActionLabel(
              getManagedMailboxRuleActions({
                actions: rule.actions,
                labelIds: rule.labelIds,
              })
            )}
          </p>
          {rule.disabledReason ? (
            <p className="text-caption text-muted-fg">{rule.disabledReason}</p>
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1">
        <Switch
          aria-label={`${rule.enabled ? "Disable" : "Enable"} ${rule.name}`}
          checked={rule.enabled}
          disabled={
            rule.disabledReason !== null ||
            props.editingRuleId === rule.id ||
            isRowActionPending(rule.id, "update")
          }
          className="shrink-0"
          size="sm"
          onCheckedChange={(enabled) => {
            void runOptimisticRuleUpdate(
              rule.id,
              enabled,
              async () =>
                await setRuleEnabledMutation.mutateAsync({
                  enabled,
                  expectedRevision: rule.revision,
                  mailboxId,
                  ruleId: rule.id,
                })
            );
          }}
        >
          <SwitchThumb />
        </Switch>
        <IconButtonTooltip label={`Edit ${rule.name}`}>
          <Button
            aria-label={`Edit ${rule.name}`}
            disabled={props.editingRuleId === rule.id}
            onClick={() => {
              void props.discardThen(() => {
                const conditionGroups = getRuleConditionGroups(
                  rule.conditionGroups
                );
                if (
                  hasInvalidRuleConditionGroups(
                    rule.conditionGroups,
                    conditionGroups
                  )
                ) {
                  toast.error("This rule has invalid condition groups.");
                  return;
                }
                setEditingRule(rule);
                ruleRevisionRef.current = rule.revision;
                setRuleName(rule.name);
                setRuleQueryDraft(
                  serializeStructuredSearchState(
                    structuredMailSearchSchema.parse(rule.search)
                  )
                );
                setRuleMatchMode(rule.matchMode);
                ruleConditionGroupsRef.current = conditionGroups ?? null;
                const actions = getManagedMailboxRuleActions({
                  actions: rule.actions,
                  labelIds: rule.labelIds,
                });
                const action = getPrimaryRuleAction(actions);
                ruleActionsRef.current = actions;
                ruleEnabledRef.current = rule.enabled;
                setSelectedRuleLabelIds(
                  action?.kind === "set-labels" ? action.addIds : []
                );
                setRuleForwardIncludesAttachments(false);
                if (action?.kind === "set-read") {
                  setRuleActionKind("set-read");
                  setRuleReadState(action.read);
                } else if (action?.kind === "move") {
                  setRuleActionKind("move");
                  setRuleMoveDestination(action.destination);
                } else if (action?.kind === "forward") {
                  setRuleActionKind("forward");
                  setRuleForwardRecipients(action.recipients.join(", "));
                  setRuleForwardIncludesAttachments(action.includeAttachments);
                } else {
                  setRuleActionKind("set-labels");
                }
                setRuleStopsProcessing(
                  actions.some(
                    (candidate) => candidate.kind === "stop-processing"
                  )
                );
                setSavedPreview(null);
              });
            }}
            size="icon-sm"
            type="button"
            variant="ghost"
          >
            <Icon aria-hidden icon={Edit01Icon} />
          </Button>
        </IconButtonTooltip>
        <IconButtonTooltip label={`Move ${rule.name} up`}>
          <Button
            aria-label={`Move ${rule.name} up`}
            disabled={index === 0 || pendingReorderRuleId !== null}
            pending={pendingReorderRuleId === rule.id}
            onClick={() => {
              const ruleIds = rules.map((candidate) => candidate.id);
              [ruleIds[index - 1], ruleIds[index]] = [
                ruleIds[index],
                ruleIds[index - 1],
              ];
              void runRuleReorder(
                rule.id,
                async () =>
                  await reorderRulesMutation.mutateAsync({
                    mailboxId,
                    ruleIds,
                  }),
                "Could not reorder rules."
              );
            }}
            size="icon-sm"
            type="button"
            variant="ghost"
          >
            <Icon aria-hidden icon={ArrowUp01Icon} />
          </Button>
        </IconButtonTooltip>
        <IconButtonTooltip label={`Move ${rule.name} down`}>
          <Button
            aria-label={`Move ${rule.name} down`}
            disabled={
              index === rules.length - 1 || pendingReorderRuleId !== null
            }
            pending={pendingReorderRuleId === rule.id}
            onClick={() => {
              const ruleIds = rules.map((candidate) => candidate.id);
              [ruleIds[index], ruleIds[index + 1]] = [
                ruleIds[index + 1],
                ruleIds[index],
              ];
              void runRuleReorder(
                rule.id,
                async () =>
                  await reorderRulesMutation.mutateAsync({
                    mailboxId,
                    ruleIds,
                  }),
                "Could not reorder rules."
              );
            }}
            size="icon-sm"
            type="button"
            variant="ghost"
          >
            <Icon aria-hidden icon={ArrowDown01Icon} />
          </Button>
        </IconButtonTooltip>
        {!isManagedSandboxMailboxId(mailboxId) && (
          <ManagedRuleBackfillApproval
            {...props}
            ruleId={rule.id}
            ruleName={rule.name}
            enabled={rule.enabled}
          />
        )}
        <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
          <IconButtonTooltip label={`Delete ${rule.name}`}>
            <DialogTrigger
              render={
                <Button
                  aria-label={`Delete ${rule.name}`}
                  disabled={props.editingRuleId === rule.id}
                  size="icon-sm"
                  type="button"
                  variant="destructive"
                />
              }
            >
              <Icon aria-hidden icon={Delete01Icon} />
            </DialogTrigger>
          </IconButtonTooltip>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete {rule.name}?</DialogTitle>
              <DialogDescription>
                This removes the rule and its run history. Changes already made
                will stay in place.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogCloseButton
                disabled={isRowActionPending(rule.id, "delete")}
              >
                Cancel
              </DialogCloseButton>
              <Button
                onClick={() =>
                  void runRuleRowAction(
                    rule.id,
                    "delete",
                    async () =>
                      await deleteRuleMutation.mutateAsync({
                        expectedRevision: rule.revision,
                        mailboxId,
                        ruleId: rule.id,
                      }),
                    "Could not delete rule.",
                    () => {
                      setDeleteOpen(false);
                      void props.invalidateBackfills();
                    }
                  )
                }
                pending={isRowActionPending(rule.id, "delete")}
                type="button"
                variant="destructive"
              >
                Delete rule
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </m.div>
  );
};

const ManagedRulesList = (props: MailboxOrganizerContentProps) => {
  const { invalidateRules, rulesData, rulesError, rulesPending } = props;

  if (rulesPending) {
    return (
      <Text size="sm" tone="muted">
        Loading rules…
      </Text>
    );
  }

  if (rulesError && rulesData === undefined) {
    return (
      <div className="space-y-3">
        <Text size="sm" tone="muted">
          Could not load rules.
        </Text>
        <Button
          onClick={() => void invalidateRules()}
          size="sm"
          type="button"
          variant="secondary"
        >
          Try again
        </Button>
      </div>
    );
  }

  if (rulesData?.length === 0) {
    return (
      <Text size="sm" tone="muted">
        No rules yet.
      </Text>
    );
  }

  return (
    <LazyMotion features={domMax}>
      <SettingsCard>
        {(rulesData ?? []).map((rule, index, rules) => (
          <ManagedRuleRow
            {...props}
            index={index}
            key={rule.id}
            rule={rule}
            rules={rules}
          />
        ))}
      </SettingsCard>
    </LazyMotion>
  );
};

const ManagedRuleBackfill = (props: MailboxOrganizerContentProps) => {
  const { backfillQuery, cancelBackfill, cancelBackfillMutation } = props;
  const { data } = backfillQuery;
  if (!data && !backfillQuery.isError) {
    return null;
  }

  return (
    <SettingsSectionLayout
      title="Rule history"
      description="Cancelling a run stops future messages. Changes already made or in progress may still take effect."
    >
      {backfillQuery.isError && (
        <Button
          onClick={() => void backfillQuery.refetch()}
          size="sm"
          variant="secondary"
        >
          Retry loading history
        </Button>
      )}
      {data?.jobs.length === 0 && data.ruleFailures.length === 0 && (
        <Text as="p" tone="muted">
          No historical runs or rule failures yet.
        </Text>
      )}
      {data?.jobs.map((job) => {
        const rule = props.rulesData?.find(
          (candidate) => candidate.id === job.ruleId
        );
        return (
          <div
            className={settingsSurfaceVariants({ variant: "insetStackedRow" })}
            key={job.id}
          >
            <div className="min-w-0 flex-1">
              <Text as="p" weight="medium">
                {job.ruleName}
              </Text>
              <Text as="p" size="sm" tone="muted">
                <span className="capitalize">{job.status}</span>.{" "}
                {job.processedCount} processed, {job.matchedCount} matched.
              </Text>
              {job.lastError && (
                <Text as="p" size="sm" tone="muted">
                  {job.lastError}
                </Text>
              )}
            </div>
            {(job.status === "pending" || job.status === "running") && (
              <Button
                disabled={cancelBackfillMutation.isPending}
                onClick={() => void cancelBackfill(job.id)}
                size="sm"
                type="button"
                variant="secondary"
              >
                Cancel
              </Button>
            )}
            {job.status === "failed" && rule && (
              <ManagedRuleBackfillApproval
                {...props}
                enabled={rule.enabled}
                retryBackfillId={job.id}
                ruleId={rule.id}
                ruleName={rule.name}
              />
            )}
          </div>
        );
      })}
      {data?.ruleFailures.map((failure) => (
        <div
          className={settingsSurfaceVariants({ variant: "insetStackedRow" })}
          key={failure.id}
        >
          <div>
            <Text as="p" weight="medium">
              {failure.ruleName} needs attention
            </Text>
            <Text as="p" size="sm" tone="muted">
              {failure.error}
            </Text>
          </div>
        </div>
      ))}
    </SettingsSectionLayout>
  );
};

export const ManagedMailboxRulesPanel = (
  props: MailboxOrganizerContentProps
) => {
  const { canManage } = props;

  return (
    <div className="space-y-6">
      {canManage ? (
        <>
          <SettingsSectionLayout
            title="Automatic rules"
            description={
              isManagedSandboxMailboxId(props.mailboxId)
                ? "Preview matches and save rules in this browser. Rules won’t run on demo mail."
                : "Rules run from top to bottom. Turn a rule off to pause it."
            }
          >
            <ManagedRulesList {...props} />
          </SettingsSectionLayout>
          <ManagedRuleBackfill {...props} />
          <ManagedRuleBuilder {...props} />
        </>
      ) : (
        <p className="text-body text-muted-fg">
          Mailbox managers configure automatic rules.
        </p>
      )}
    </div>
  );
};
