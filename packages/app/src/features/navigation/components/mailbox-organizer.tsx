"use client";

import { DragDropProvider } from "@dnd-kit/react";
import { isSortable } from "@dnd-kit/react/sortable";
import { PlusSignIcon } from "@hugeicons/core-free-icons";
import { AutomationGroup } from "@quieter/app/features/mail-actions/components/automation-group";
import { useMailboxOrganizerState } from "@quieter/app/features/navigation/components/mailbox-organizer-state";
import type {
  MailboxOrganizerProps,
  ManagedRule,
} from "@quieter/app/features/navigation/components/mailbox-organizer-types";
import { ManagedRuleRow } from "@quieter/app/features/navigation/components/mailbox-rules-panel";
import { moveItem, sortableReorderPlugins } from "@quieter/app/lib/reorder";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { useMemo, useState } from "react";

import {
  createRuleDraft,
  createRuleDraftFromRule,
  describeRuleStep,
  describeRuleCondition,
} from "./mailbox-rule-draft";
import type { RuleDraft } from "./mailbox-rule-draft";
import { MailboxRuleEditor } from "./mailbox-rule-editor";

export const MailboxOrganizer = ({
  canManage,
  filters,
  mailboxId,
}: MailboxOrganizerProps) => {
  const state = useMailboxOrganizerState({ canManage, mailboxId });
  const { labels, pendingOrder, rulesQuery } = state;
  const rules = useMemo(() => {
    const current = rulesQuery.data ?? [];
    const positions = new Map(pendingOrder?.map((id, index) => [id, index]));
    const ordered = pendingOrder
      ? current.toSorted(
          (a, b) =>
            (positions.get(a.id) ?? current.length) -
            (positions.get(b.id) ?? current.length)
        )
      : current;
    return ordered.map((rule) => {
      const draft = createRuleDraftFromRule(rule);
      const searchText =
        draft === null
          ? rule.name
          : [
              rule.name,
              ...[draft.main, ...draft.groups].flatMap((group) =>
                group.conditions.map((condition) =>
                  describeRuleCondition(condition, labels)
                )
              ),
              ...draft.steps.map((step) => describeRuleStep(step, labels)),
              draft.stopProcessing ? "Stop later rules" : "",
            ].join(" ");
      return { draft, rule, searchText };
    });
  }, [rulesQuery.data, labels, pendingOrder]);
  const [editor, setEditor] = useState<{
    initialDraft: RuleDraft;
    key: string;
    rule: ManagedRule | null;
  } | null>(null);

  const editRule = (rule: ManagedRule, initialDraft: RuleDraft | null) => {
    if (initialDraft === null) {
      toast.error("This rule has conditions that can’t be edited.");
      return;
    }
    setEditor({ initialDraft, key: `${rule.id}:${rule.revision}`, rule });
  };

  let empty = (
    <Text className="my-2" size="sm" tone="muted">
      {canManage
        ? "No rules yet. Add one to sort new mail automatically."
        : "No rules yet."}
    </Text>
  );
  if (rulesQuery.isPending) {
    empty = (
      <Text className="my-2" size="sm" tone="muted">
        Loading rules…
      </Text>
    );
  } else if (rulesQuery.isError) {
    empty = (
      <div className="flex flex-wrap items-center gap-3 py-2">
        <Text size="sm" tone="muted">
          Could not load rules.
        </Text>
        <Button
          onClick={() => void state.invalidateRules()}
          size="sm"
          type="button"
          variant="secondary"
        >
          Try again
        </Button>
      </div>
    );
  }

  let description = "Rules run in order for the whole mailbox without AI.";
  if (state.demo) {
    description =
      "Rules run in order. They’re saved in this browser and won’t run on demo mail.";
  } else if (!canManage) {
    description =
      "Rules run in order for the whole mailbox. Mailbox managers can change them.";
  }

  const canReorder =
    canManage &&
    rules.length > 1 &&
    filters.query.trim() === "" &&
    filters.status === "all";
  return (
    <>
      <DragDropProvider
        plugins={sortableReorderPlugins}
        onDragEnd={({ canceled, operation }) => {
          const { source } = operation;
          if (canceled || !canReorder || pendingOrder || !isSortable(source)) {
            return;
          }
          const { initialIndex, index } = source;
          if (
            initialIndex === index ||
            rules[initialIndex]?.rule.id !== source.id ||
            index < 0 ||
            index >= rules.length
          ) {
            return;
          }
          const ids = rules.map(({ rule }) => rule.id);
          state.reorderRules({
            mailboxId,
            ruleIds: moveItem(ids, initialIndex, index),
          });
        }}
      >
        <AutomationGroup
          action={
            canManage ? (
              <Button
                onClick={() => {
                  setEditor({
                    initialDraft: createRuleDraft(),
                    key: crypto.randomUUID(),
                    rule: null,
                  });
                }}
                size="sm"
                type="button"
                variant="secondary"
              >
                <Icon aria-hidden icon={PlusSignIcon} />
                New rule
              </Button>
            ) : undefined
          }
          description={description}
          empty={empty}
          filters={filters}
          getSearchText={({ searchText }) => searchText}
          isEnabled={({ rule }) => rule.enabled}
          items={rules}
          noun="rules"
          title="Mailbox rules"
        >
          {({ rule, draft }, index) => (
            <ManagedRuleRow
              backfills={state.backfillQuery.data}
              draft={draft}
              index={index}
              key={rule.id}
              onEdit={() => {
                editRule(rule, draft);
              }}
              rule={rule}
              canReorder={canReorder}
              state={state}
            />
          )}
        </AutomationGroup>
      </DragDropProvider>
      {editor === null ? null : (
        <MailboxRuleEditor
          initialDraft={editor.initialDraft}
          key={editor.key}
          labels={labels}
          mailboxId={mailboxId}
          onClosed={() => {
            setEditor(null);
          }}
          rule={editor.rule}
        />
      )}
    </>
  );
};
