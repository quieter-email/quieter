"use client";

import type {
  PendingRowAction,
  MailboxOrganizerProps,
  RuleActionKind,
  RuleMatchMode,
  RuleMoveDestination,
} from "@quieter/app/features/navigation/components/mailbox-organizer-types";
import { useManagedMailboxRuleActions } from "@quieter/app/features/navigation/components/mailbox-rule-actions";
import { labelsQueryOptions } from "@quieter/app/lib/mail/labels-query";
import {
  getManagedRulesQueryKey,
  managedRulesQueryOptions,
} from "@quieter/app/lib/managed-mailbox-organization-query";
import { orpc } from "@quieter/app/lib/orpc";
import { isManagedSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import type {
  ManagedMailboxRuleAction,
  ManagedMailboxRuleConditionGroup,
} from "@quieter/mail/mailbox-organization";
import type { RouterOutputs } from "@quieter/orpc";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { demoRules } from "../../../lib/managed-mail/demo-rules";

const getPendingRowActionKey = (id: string, action: PendingRowAction) =>
  `${id}:${action}`;

export const useMailboxOrganizerState = ({
  canManage,
  mailboxId,
  searchQuery,
}: MailboxOrganizerProps) => {
  const queryClient = useQueryClient();
  const [ruleName, setRuleName] = useState("");
  const [ruleQueryDraft, setRuleQueryDraft] = useState(searchQuery);
  const [ruleMatchMode, setRuleMatchMode] = useState<RuleMatchMode>("all");
  const ruleConditionGroupsRef = useRef<
    ManagedMailboxRuleConditionGroup[] | null
  >(null);
  const ruleActionsRef = useRef<ManagedMailboxRuleAction[]>([]);
  const ruleEnabledRef = useRef(true);
  const ruleRevisionRef = useRef("");
  const [ruleActionKind, setRuleActionKind] =
    useState<RuleActionKind>("set-labels");
  const [ruleReadState, setRuleReadState] = useState(true);
  const [ruleMoveDestination, setRuleMoveDestination] =
    useState<RuleMoveDestination>("inbox");
  const [ruleForwardRecipients, setRuleForwardRecipients] = useState("");
  const [ruleForwardIncludesAttachments, setRuleForwardIncludesAttachments] =
    useState(false);
  const [ruleStopsProcessing, setRuleStopsProcessing] = useState(false);
  const [editingRule, setEditingRule] = useState<
    RouterOutputs["mail"]["listManagedRules"][number] | null
  >(null);
  const editingRuleId = editingRule?.id ?? null;
  const [selectedRuleLabelIds, setSelectedRuleLabelIds] = useState<string[]>(
    []
  );
  const selectedRuleLabelIdSet = new Set(selectedRuleLabelIds);
  const [savedPreview, setSavedPreview] = useState<{
    draft: string;
    result: RouterOutputs["mail"]["previewManagedRule"];
  } | null>(null);
  const [pendingRowActions, setPendingRowActions] = useState<
    Record<string, true>
  >({});
  const [pendingReorderRuleId, setPendingReorderRuleId] = useState<
    string | null
  >(null);
  const {
    data: rulesData,
    isError: rulesError,
    isPending: rulesPending,
  } = useQuery(managedRulesQueryOptions(mailboxId, canManage));
  const { data: labelsData } = useQuery(
    labelsQueryOptions(mailboxId, canManage)
  );
  const backfillOptions = orpc.mail.listManagedRuleBackfills.queryOptions({
    input: { mailboxId },
  });
  const backfillQuery = useQuery({
    ...backfillOptions,
    enabled: canManage && !isManagedSandboxMailboxId(mailboxId),
    refetchInterval: (query) =>
      query.state.data?.jobs.some(
        (job) => job.status === "pending" || job.status === "running"
      ) === true
        ? 1000
        : false,
  });
  const invalidateBackfills = async () => {
    await queryClient.invalidateQueries({ queryKey: backfillOptions.queryKey });
  };

  const invalidateRules = async () => {
    await queryClient.invalidateQueries({
      queryKey: getManagedRulesQueryKey(mailboxId),
    });
  };
  const demo = isManagedSandboxMailboxId(mailboxId);
  const createRuleMutation = useMutation(
    orpc.mail.createManagedRule.mutationOptions(
      demo ? { mutationFn: demoRules.create } : {}
    )
  );
  const deleteRuleMutation = useMutation(
    orpc.mail.deleteManagedRule.mutationOptions(
      demo ? { mutationFn: demoRules.delete } : {}
    )
  );
  const reorderRulesMutation = useMutation(
    orpc.mail.reorderManagedRules.mutationOptions(
      demo ? { mutationFn: demoRules.reorder } : {}
    )
  );
  const updateRuleMutation = useMutation(
    orpc.mail.updateManagedRule.mutationOptions(
      demo ? { mutationFn: demoRules.update } : {}
    )
  );
  const setRuleEnabledMutation = useMutation(
    orpc.mail.setManagedRuleEnabled.mutationOptions(
      demo ? { mutationFn: demoRules.setEnabled } : {}
    )
  );
  const previewRuleMutation = useMutation(
    orpc.mail.previewManagedRule.mutationOptions(
      demo ? { mutationFn: demoRules.preview } : {}
    )
  );
  const backfillMutation = useMutation(
    orpc.mail.startManagedRuleBackfill.mutationOptions()
  );
  const cancelBackfillMutation = useMutation(
    orpc.mail.cancelManagedRuleBackfill.mutationOptions()
  );

  const isRowActionPending = (id: string, action: PendingRowAction) =>
    pendingRowActions[getPendingRowActionKey(id, action)];

  const runRowAction = async <T,>(
    id: string,
    action: PendingRowAction,
    operation: () => Promise<T>
  ) => {
    const key = getPendingRowActionKey(id, action);
    setPendingRowActions((current) => ({ ...current, [key]: true }));
    return await operation().finally(() => {
      setPendingRowActions((current) => {
        if (!current[key]) {
          return current;
        }
        const next = { ...current };
        Reflect.deleteProperty(next, key);
        return next;
      });
    });
  };

  const runReorder = async <T,>(rowId: string, operation: () => Promise<T>) => {
    setPendingReorderRuleId(rowId);
    return await operation().finally(() => {
      setPendingReorderRuleId((current) =>
        current === rowId ? null : current
      );
    });
  };

  const editingRuleUpdatePending =
    editingRuleId !== null && isRowActionPending(editingRuleId, "update");

  return {
    backfillMutation,
    backfillQuery,
    cancelBackfillMutation,
    createRuleMutation,
    deleteRuleMutation,
    editingRule,
    editingRuleId,
    editingRuleUpdatePending,
    invalidateBackfills,
    invalidateRules,
    isRowActionPending,
    labelsData,
    pendingReorderRuleId,
    previewRuleMutation,
    reorderRulesMutation,
    ruleActionKind,
    ruleActionsRef,
    ruleConditionGroupsRef,
    ruleEnabledRef,
    ruleForwardIncludesAttachments,
    ruleForwardRecipients,
    ruleMatchMode,
    ruleMoveDestination,
    ruleName,
    ruleQuery: ruleQueryDraft,
    ruleReadState,
    ruleRevisionRef,
    ruleStopsProcessing,
    rulesData,
    rulesError,
    rulesPending,
    runReorder,
    runRowAction,
    savedPreview,
    selectedRuleLabelIdSet,
    selectedRuleLabelIds,
    setEditingRule,
    setRuleActionKind,
    setRuleEnabledMutation,
    setRuleForwardIncludesAttachments,
    setRuleForwardRecipients,
    setRuleMatchMode,
    setRuleMoveDestination,
    setRuleName,
    setRuleQueryDraft,
    setRuleReadState,
    setRuleStopsProcessing,
    setSavedPreview,
    setSelectedRuleLabelIds,
    updateRuleMutation,
  };
};

export const useMailboxOrganizerController = (props: MailboxOrganizerProps) => {
  const state = useMailboxOrganizerState(props);
  const ruleActions = useManagedMailboxRuleActions({
    mailboxId: props.mailboxId,
    state,
  });

  return { ...state, ...ruleActions };
};
