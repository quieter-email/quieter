import { ORPCError } from "@orpc/client";
import { filterDemoMail } from "@quieter/app/lib/demo-mail/queries";
import { MAILBOX_LABELS } from "@quieter/app/lib/mail";
import { DEMO_MANAGED_MAILBOX_ID } from "@quieter/app/lib/sandbox-mailbox";
import {
  getManagedMailboxRuleActions,
  managedMailboxRuleDefinitionSchema,
} from "@quieter/mail/mailbox-organization";
import { getMessageSortTimestamp } from "@quieter/mail/messages";
import type { RouterInputs, RouterOutputs } from "@quieter/orpc";

type Input = RouterInputs["mail"];
type Rule = RouterOutputs["mail"]["listManagedRules"][number];

const definitionFor = (input: Input["createManagedRule"]) => {
  const result = managedMailboxRuleDefinitionSchema.safeParse(input.definition);
  if (!result.success) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Check the rule name, filters and actions.",
    });
  }
  return {
    ...result.data,
    actions: getManagedMailboxRuleActions(result.data),
    conditionGroups: result.data.conditionGroups ?? [],
  };
};

const currentRule = (rules: Rule[], input: Input["deleteManagedRule"]) => {
  const rule = rules.find(({ id }) => id === input.ruleId);
  if (!rule || input.expectedRevision !== rule.revision) {
    throw new ORPCError("CONFLICT", {
      message: "This rule changed. Reopen it before trying again.",
    });
  }
  return rule;
};

const save = async (
  input: Input["createManagedRule"] | Input["updateManagedRule"]
) => {
  const { readManagedDemoState, writeManagedDemoState } =
    await import("./demo-managed-mail");
  const state = readManagedDemoState();
  const rules = state.rules ?? [];
  const previous = "ruleId" in input ? currentRule(rules, input) : null;
  const definition = definitionFor(input);
  const normalizedName = definition.name.toLowerCase();
  if (
    rules.some(
      (rule) =>
        rule.normalizedName === normalizedName && rule.id !== previous?.id
    )
  ) {
    throw new ORPCError("CONFLICT", {
      message: "A rule with this name already exists.",
    });
  }
  const now = new Date();
  const rule: Rule = {
    ...definition,
    createdAt: previous?.createdAt ?? now,
    createdByUserId: null,
    disabledReason: null,
    id: previous?.id ?? crypto.randomUUID(),
    mailboxId: DEMO_MANAGED_MAILBOX_ID,
    normalizedName,
    priority: previous?.priority ?? rules.length,
    revision: crypto.randomUUID(),
    updatedAt: now,
    updatedByUserId: null,
  };
  writeManagedDemoState({
    ...state,
    rules: previous
      ? rules.map((entry) => (entry.id === rule.id ? rule : entry))
      : [...rules, rule],
  });
  return rule;
};

export const demoRules = {
  create: save,
  delete: async (input: Input["deleteManagedRule"]) => {
    const { readManagedDemoState, writeManagedDemoState } =
      await import("./demo-managed-mail");
    const state = readManagedDemoState();
    const rules = state.rules ?? [];
    const { id } = currentRule(rules, input);
    writeManagedDemoState({
      ...state,
      rules: rules.filter((entry) => entry.id !== id),
    });
    return { id };
  },
  preview: async (input: Input["previewManagedRule"]) => {
    const definition = definitionFor(input);
    const { readManagedDemoState } = await import("./demo-managed-mail");
    const { messages, labels } = readManagedDemoState();
    const matches = filterDemoMail(messages, {
      conditions: [definition, ...definition.conditionGroups],
      labels,
    }).filter(
      (message) =>
        message.direction !== "outbound" &&
        !message.draftId &&
        message.labelIds?.some(
          (label) =>
            label === MAILBOX_LABELS.sent || label === MAILBOX_LABELS.drafts
        ) !== true
    );
    const { actions } = definition;
    return {
      actions,
      count: matches.length,
      estimatedEffectCount:
        matches.length *
        actions.filter((action) => action.kind !== "stop-processing").length,
      estimatedForwardCount:
        matches.length *
        actions.filter((action) => action.kind === "forward").length,
      samples: matches
        .toSorted(
          (a, b) => getMessageSortTimestamp(b) - getMessageSortTimestamp(a)
        )
        .slice(0, 5)
        .map((message) => ({
          date: new Date(getMessageSortTimestamp(message)),
          from: message.from ?? "",
          id: message.id,
          subject: message.subject ?? "",
          threadId: message.threadId,
        })),
      threadCount: new Set(matches.map((message) => message.threadId)).size,
    };
  },
  reorder: async ({ ruleIds }: Input["reorderManagedRules"]) => {
    const { readManagedDemoState, writeManagedDemoState } =
      await import("./demo-managed-mail");
    const state = readManagedDemoState();
    const rules = state.rules ?? [];
    if (
      rules.length !== ruleIds.length ||
      rules.some((rule) => !ruleIds.includes(rule.id))
    ) {
      throw new ORPCError("CONFLICT", {
        message: "The rules changed. Reload before reordering.",
      });
    }
    for (const rule of rules) {
      rule.priority = ruleIds.indexOf(rule.id);
    }
    rules.sort((a, b) => a.priority - b.priority);
    writeManagedDemoState(state);
    return { ruleIds };
  },
  setEnabled: async (input: Input["setManagedRuleEnabled"]) => {
    const { readManagedDemoState, writeManagedDemoState } =
      await import("./demo-managed-mail");
    const state = readManagedDemoState();
    const rules = state.rules ?? [];
    const rule = currentRule(rules, input);
    rule.enabled = input.enabled;
    rule.updatedAt = new Date();
    rule.revision = crypto.randomUUID();
    writeManagedDemoState(state);
    return rule;
  },
  update: save,
};
