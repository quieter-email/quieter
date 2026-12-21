import { ORPCError } from "@orpc/server";
import type { managedMailRule } from "@quieter/database/schema";
import {
  getManagedMailboxRuleActions,
  managedMailboxRuleDefinitionSchema,
  managedMailboxRuleActionSchema,
} from "@quieter/mail/mailbox-organization";
import type { ManagedMailboxRuleDefinition } from "@quieter/mail/mailbox-organization";
import { z } from "zod";

import { hashRequest } from "../../request-hash";

export const managedRuleSnapshotSchema =
  managedMailboxRuleDefinitionSchema.extend({
    actions: managedMailboxRuleActionSchema.array().max(20),
    approvedMatchCount: z.number().int().nonnegative().optional(),
    id: z.string(),
    ownerUserId: z.string().nullable(),
    revision: z.string(),
    scopeCutoff: z.iso.datetime().optional(),
  });

export type ManagedRuleSnapshot = z.infer<typeof managedRuleSnapshotSchema>;

export const getManagedRuleEffectRevision = (
  definition: Pick<
    ManagedMailboxRuleDefinition,
    "actions" | "conditionGroups" | "labelIds" | "matchMode" | "search"
  >
) =>
  hashRequest({
    actions: getManagedMailboxRuleActions(definition),
    conditionGroups: definition.conditionGroups ?? [],
    matchMode: definition.matchMode,
    search: definition.search,
  });

export const snapshotManagedRule = (
  rule: typeof managedMailRule.$inferSelect
): ManagedRuleSnapshot => {
  const definition = managedMailboxRuleDefinitionSchema.parse({
    ...rule,
    actions: getManagedMailboxRuleActions(rule),
    conditionGroups: rule.conditionGroups ?? [],
  });
  const ownerUserId = rule.updatedByUserId ?? rule.createdByUserId;
  return managedRuleSnapshotSchema.parse({
    ...definition,
    id: rule.id,
    ownerUserId,
    revision: getManagedRuleEffectRevision(definition),
  });
};

export const getManagedRuleEditRevision = (
  rule: typeof managedMailRule.$inferSelect
) => {
  const snapshot = snapshotManagedRule(rule);
  return hashRequest({
    enabled: rule.enabled,
    name: rule.name,
    ownerUserId: snapshot.ownerUserId,
    revision: snapshot.revision,
  });
};

export const getManagedRuleSetRevision = (
  rules: readonly { id: string; priority: number; revision: string }[]
) => {
  const ordered = rules.map(({ id, priority, revision }) => ({
    id,
    priority,
    revision,
  }));
  return hashRequest(ordered);
};

export const orderManagedRules = <Rule extends { id: string }>(
  rules: readonly Rule[],
  ruleIds: readonly string[]
) => {
  const remaining = new Map(rules.map((rule) => [rule.id, rule]));
  const ordered: Rule[] = [];
  for (const id of ruleIds) {
    const rule = remaining.get(id);
    if (rule) {
      remaining.delete(id);
      ordered.push(rule);
    }
  }
  if (remaining.size !== 0 || ordered.length !== ruleIds.length) {
    throw new ORPCError("CONFLICT", {
      message:
        "Include every rule exactly once. Refresh the rule list and try again.",
    });
  }
  return ordered;
};
