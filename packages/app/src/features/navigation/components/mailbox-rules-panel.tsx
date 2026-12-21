"use client";

import { useSortable } from "@dnd-kit/react/sortable";
import {
  ArrowRight01Icon,
  Clock01Icon,
  Delete02Icon,
  Edit02Icon,
  MoreHorizontalIcon,
} from "@hugeicons/core-free-icons";
import { AutomationRow } from "@quieter/app/features/mail-actions/components/automation-group";
import type { MailboxOrganizerState } from "@quieter/app/features/navigation/components/mailbox-organizer-state";
import type {
  ManagedRule,
  ManagedRuleBackfills,
} from "@quieter/app/features/navigation/components/mailbox-organizer-types";
import {
  RuleBackfillDialog,
  RuleDeleteDialog,
  RuleHistoryDialog,
} from "@quieter/app/features/navigation/components/mailbox-rule-actions";
import { verticalSortOptions } from "@quieter/app/lib/reorder";
import { Button } from "@quieter/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@quieter/ui/dropdown-menu";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Pill, PillButton } from "@quieter/ui/pill";
import { ReorderHandle } from "@quieter/ui/reorder-handle";
import { sortableRowClassName } from "@quieter/ui/reorder-motion";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { Text } from "@quieter/ui/text";
import { useIsPresent } from "motion/react";
import { useState } from "react";

import {
  describeRuleConditions,
  describeRuleStep,
  findRuleLabel,
} from "./mailbox-rule-draft";
import type { RuleDraft } from "./mailbox-rule-draft";
import { RuleLabelPill } from "./mailbox-rule-editor";

type RowDialog =
  | { kind: "apply"; retryBackfillId?: string }
  | { kind: "delete"; rule: ManagedRule }
  | { kind: "history" }
  | null;

const RuleEffect = ({
  draft,
  state,
}: {
  draft: RuleDraft | null;
  state: MailboxOrganizerState;
}) => {
  const [first, ...rest] = draft?.steps ?? [];
  const more =
    rest.length > 0 ? (
      <Text as="span" className="shrink-0" size="sm" tone="muted">
        +{rest.length}
      </Text>
    ) : null;
  if (first === undefined) {
    return (
      <Text size="sm" tone="muted" truncate>
        {draft?.stopProcessing === true ? "Stop later rules" : "No steps"}
      </Text>
    );
  }
  if (first.kind === "set-labels" && first.removeIds.length === 0) {
    const shown = first.addIds.slice(0, 2);
    return (
      <span className="flex min-w-0 items-center gap-1.5">
        {shown.map((id) => {
          const label = findRuleLabel(state.labels, id);
          return label ? (
            <RuleLabelPill key={id} label={label} />
          ) : (
            <Pill
              className="min-w-0 shrink"
              key={id}
              size="xs"
              tone="destructive"
            >
              <span className="truncate">Deleted label</span>
            </Pill>
          );
        })}
        {first.addIds.length > shown.length ? (
          <Text as="span" size="sm" tone="muted">
            +{first.addIds.length - shown.length}
          </Text>
        ) : null}
        {more}
      </span>
    );
  }
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Text as="span" size="sm" tone="muted" truncate>
        {describeRuleStep(first, state.labels)}
      </Text>
      {more}
    </span>
  );
};

export const ManagedRuleRow = ({
  backfills,
  draft,
  index,
  onEdit,
  rule,
  canReorder,
  state,
}: {
  backfills: ManagedRuleBackfills | undefined;
  draft: RuleDraft | null;
  index: number;
  onEdit: () => void;
  rule: ManagedRule;
  canReorder: boolean;
  state: MailboxOrganizerState;
}) => {
  const [dialog, setDialog] = useState<RowDialog>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const { canManage, demo, labels, pendingOrder } = state;
  const present = useIsPresent();
  const { ref, handleRef } = useSortable({
    ...verticalSortOptions,
    data: { name: rule.name },
    disabled: !canReorder || !present || pendingOrder !== undefined,
    id: rule.id,
    index,
  });
  const jobs = (backfills?.jobs ?? []).filter((job) => job.ruleId === rule.id);
  const failures = (backfills?.ruleFailures ?? []).filter(
    (failure) => failure.ruleId === rule.id
  );
  const running = jobs.some(
    (job) => job.status === "pending" || job.status === "running"
  );
  const needsAttention =
    rule.disabledReason !== null ||
    failures.length > 0 ||
    jobs[0]?.status === "failed";
  const openDialog = (next: NonNullable<RowDialog>) => {
    setDialog(next);
    setDialogOpen(true);
  };
  const dialogProps = {
    onOpenChange: (open: boolean) => {
      setDialogOpen(open);
    },
    onOpenChangeComplete: (open: boolean) => {
      if (!open) {
        setDialog(null);
      }
    },
    open: dialogOpen,
    rule,
    state,
  };

  let status = null;
  if (needsAttention && canManage && !demo) {
    status = (
      <PillButton
        onClick={() => {
          openDialog({ kind: "history" });
        }}
        size="xs"
        tone="destructive"
      >
        Needs attention
      </PillButton>
    );
  } else if (rule.disabledReason !== null) {
    status = (
      <Pill size="xs" title={rule.disabledReason} tone="destructive">
        Needs attention
      </Pill>
    );
  } else if (running) {
    status = (
      <Text
        as="span"
        className="shrink-0"
        size="caption"
        title="Applying to existing mail"
        tone="muted"
      >
        Applying…
      </Text>
    );
  }

  return (
    <div ref={canReorder ? ref : undefined} className={sortableRowClassName}>
      <AutomationRow
        condition={
          draft === null
            ? "Conditions can’t be shown"
            : describeRuleConditions(draft, labels)
        }
        controls={
          <>
            <Switch
              aria-label={`${rule.enabled ? "Pause" : "Turn on"} ${rule.name}`}
              checked={rule.enabled}
              disabled={
                !canManage ||
                rule.disabledReason !== null ||
                state.isRowActionPending(rule.id, "update")
              }
              onCheckedChange={(enabled) => {
                void state.setRuleEnabled(rule, enabled);
              }}
              size="sm"
            >
              <SwitchThumb />
            </Switch>
            {canManage ? (
              <DropdownMenu>
                <IconButtonTooltip label="More">
                  <DropdownMenuTrigger
                    aria-label={`More for ${rule.name}`}
                    render={
                      <Button
                        focusRing="inset"
                        size="icon-sm"
                        type="button"
                        variant="ghost"
                      />
                    }
                  >
                    <Icon aria-hidden icon={MoreHorizontalIcon} />
                  </DropdownMenuTrigger>
                </IconButtonTooltip>
                <DropdownMenuContent align="end" size="compact">
                  <DropdownMenuItem disabled={draft === null} onSelect={onEdit}>
                    <Icon aria-hidden icon={Edit02Icon} />
                    Edit
                  </DropdownMenuItem>
                  {demo ? null : (
                    <>
                      <DropdownMenuItem
                        disabled={!rule.enabled}
                        onSelect={() => {
                          openDialog({ kind: "apply" });
                        }}
                      >
                        <Icon aria-hidden icon={ArrowRight01Icon} />
                        Apply to existing mail
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => {
                          openDialog({ kind: "history" });
                        }}
                      >
                        <Icon aria-hidden icon={Clock01Icon} />
                        History
                      </DropdownMenuItem>
                    </>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => {
                      openDialog({ kind: "delete", rule });
                    }}
                    tone="destructive"
                  >
                    <Icon aria-hidden icon={Delete02Icon} />
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </>
        }
        effect={
          <div className="flex items-center gap-2.5">
            <div className="min-w-0 flex-1">
              <RuleEffect draft={draft} state={state} />
            </div>
            {status}
          </div>
        }
        leading={
          canReorder ? (
            <ReorderHandle
              disabled={pendingOrder !== undefined}
              label={`Reorder ${rule.name}`}
              ref={handleRef}
            />
          ) : (
            <Text as="span" size="sm" tone="muted">
              {index + 1}
            </Text>
          )
        }
        name={rule.name}
        onEdit={canManage && draft !== null ? onEdit : undefined}
      />
      {dialog?.kind === "apply" ? (
        <RuleBackfillDialog
          {...dialogProps}
          retryBackfillId={dialog.retryBackfillId}
        />
      ) : null}
      {dialog?.kind === "history" ? (
        <RuleHistoryDialog
          {...dialogProps}
          failures={failures}
          jobs={jobs}
          onResume={(retryBackfillId) => {
            openDialog({ kind: "apply", retryBackfillId });
          }}
        />
      ) : null}
      {dialog?.kind === "delete" ? (
        <RuleDeleteDialog
          {...dialogProps}
          changed={rule.revision !== dialog.rule.revision}
          rule={dialog.rule}
        />
      ) : null}
    </div>
  );
};
