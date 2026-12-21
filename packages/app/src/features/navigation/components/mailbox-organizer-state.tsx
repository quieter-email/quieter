"use client";

import type {
  ManagedRule,
  PendingRowAction,
} from "@quieter/app/features/navigation/components/mailbox-organizer-types";
import { toastError } from "@quieter/app/lib/error-toast";
import { labelsQueryOptions } from "@quieter/app/lib/mail/labels-query";
import {
  getManagedRulesQueryKey,
  managedRulesQueryOptions,
} from "@quieter/app/lib/managed-mailbox-organization-query";
import { orpc } from "@quieter/app/lib/orpc";
import { isManagedSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { demoRules } from "../../../lib/managed-mail/demo-rules";

const errorBoundary = "mailbox-organizer";

export const useMailboxOrganizerState = ({
  canManage,
  mailboxId,
}: {
  canManage: boolean;
  mailboxId: string;
}) => {
  const queryClient = useQueryClient();
  const demo = isManagedSandboxMailboxId(mailboxId);
  const rulesKey = getManagedRulesQueryKey(mailboxId);
  const rulesQuery = useQuery(managedRulesQueryOptions(mailboxId));
  const labelsQuery = useQuery(labelsQueryOptions(mailboxId));
  const backfillOptions = orpc.mail.listManagedRuleBackfills.queryOptions({
    input: { mailboxId },
  });
  const backfillQuery = useQuery({
    ...backfillOptions,
    enabled: canManage && !demo,
    refetchInterval: (query) =>
      query.state.data?.jobs.some(
        (job) => job.status === "pending" || job.status === "running"
      ) === true
        ? 1000
        : false,
  });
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
  const setRuleEnabledMutation = useMutation(
    orpc.mail.setManagedRuleEnabled.mutationOptions(
      demo ? { mutationFn: demoRules.setEnabled } : {}
    )
  );
  const cancelBackfillMutation = useMutation(
    orpc.mail.cancelManagedRuleBackfill.mutationOptions()
  );
  const [pendingRowActions, setPendingRowActions] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const [pendingReorderRuleId, setPendingReorderRuleId] = useState<
    string | null
  >(null);

  const invalidateRules = async () => {
    await queryClient.invalidateQueries({ queryKey: rulesKey });
  };
  const invalidateBackfills = async () => {
    await queryClient.invalidateQueries({ queryKey: backfillOptions.queryKey });
  };

  const runRowAction = async (
    ruleId: string,
    action: PendingRowAction,
    operation: () => Promise<unknown>
  ) => {
    const key = `${ruleId}:${action}`;
    setPendingRowActions((current) => new Set(current).add(key));
    try {
      await operation();
    } finally {
      setPendingRowActions((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }
  };

  /**
   * Enabling a rule is reversible, so the switch moves at once and the
   * previous state is restored if the write fails.
   */
  const setRuleEnabled = async (rule: ManagedRule, enabled: boolean) => {
    await queryClient.cancelQueries({ queryKey: rulesKey });
    const setEnabledInCache = (
      next: (entry: ManagedRule) => ManagedRule | undefined
    ) => {
      queryClient.setQueryData<ManagedRule[]>(rulesKey, (current) =>
        current?.map((entry) =>
          entry.id === rule.id ? (next(entry) ?? entry) : entry
        )
      );
    };
    setEnabledInCache((entry) => ({ ...entry, enabled }));
    try {
      await runRowAction(
        rule.id,
        "update",
        async () =>
          await setRuleEnabledMutation.mutateAsync({
            enabled,
            expectedRevision: rule.revision,
            mailboxId,
            ruleId: rule.id,
          })
      );
    } catch (error) {
      setEnabledInCache((entry) =>
        entry.revision === rule.revision ? rule : undefined
      );
      toastError(error, {
        boundary: errorBoundary,
        fallback: "Could not update rule.",
      });
    } finally {
      await invalidateRules();
    }
  };

  const moveRule = async (index: number, offset: -1 | 1) => {
    const rules = rulesQuery.data ?? [];
    const rule = rules[index];
    const target = rules[index + offset];
    if (rule === undefined || target === undefined) {
      return;
    }
    const ruleIds = rules.map((candidate) => candidate.id);
    ruleIds[index] = target.id;
    ruleIds[index + offset] = rule.id;
    setPendingReorderRuleId(rule.id);
    try {
      await reorderRulesMutation.mutateAsync({ mailboxId, ruleIds });
      await invalidateRules();
    } catch (error) {
      toastError(error, {
        boundary: errorBoundary,
        fallback: "Could not reorder rules.",
      });
    } finally {
      setPendingReorderRuleId(null);
    }
  };

  const deleteRule = async (rule: ManagedRule) => {
    try {
      await runRowAction(
        rule.id,
        "delete",
        async () =>
          await deleteRuleMutation.mutateAsync({
            expectedRevision: rule.revision,
            mailboxId,
            ruleId: rule.id,
          })
      );
      await Promise.all([invalidateRules(), invalidateBackfills()]);
      return true;
    } catch (error) {
      toastError(error, {
        boundary: errorBoundary,
        fallback: "Could not delete rule.",
      });
      return false;
    }
  };

  const cancelBackfill = async (backfillId: string) => {
    try {
      await cancelBackfillMutation.mutateAsync({ backfillId, mailboxId });
      await invalidateBackfills();
    } catch (error) {
      toastError(error, {
        boundary: errorBoundary,
        fallback: "Could not cancel the run on existing mail.",
      });
    }
  };

  return {
    backfillQuery,
    canManage,
    cancelBackfill,
    cancelBackfillPending: cancelBackfillMutation.isPending,
    deleteRule,
    demo,
    invalidateBackfills,
    invalidateRules,
    isRowActionPending: (ruleId: string, action: PendingRowAction) =>
      pendingRowActions.has(`${ruleId}:${action}`),
    labels: labelsQuery.data ?? [],
    mailboxId,
    moveRule,
    pendingReorderRuleId,
    rulesQuery,
    setRuleEnabled,
  };
};

export type MailboxOrganizerState = ReturnType<typeof useMailboxOrganizerState>;
