import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type { DatabaseExecutor } from "@quieter/database/client";
import {
  gmailLabel,
  gmailRuleRun,
  mailbox,
  managedMailMessage,
  managedMailRule,
  managedMailRuleBackfill,
  managedMailRuleRun,
} from "@quieter/database/schema";
import {
  getManagedMailboxRuleActions,
  managedMailboxRuleDefinitionSchema,
} from "@quieter/mail/mailbox-organization";
import type {
  ManagedMailboxRuleAction,
  ManagedMailboxRuleDefinition,
} from "@quieter/mail/mailbox-organization";
import {
  and,
  asc,
  count,
  countDistinct,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  lte,
  or,
  sql,
} from "drizzle-orm";

import { getRuleMailbox } from "../../mailbox/access";
import {
  resolveManagedSearchLabels,
  resolveRuleLabels,
} from "../labels/references";
import { assertManagedLabelsBelongToMailbox } from "../labels/repository";
import { throwMailboxOrganizationNameConflict } from "../organization/name-conflict";
import { normalizeManagedOrganizationName } from "../organization/normalize-name";
import { createManagedSearchCondition } from "../search/compiler";
import { assertManagedRuleSearch } from "../search/normalization";
import {
  orderManagedRules,
  getManagedRuleSetRevision,
  getManagedRuleEditRevision,
  getManagedRuleEffectRevision,
  managedRuleSnapshotSchema,
  snapshotManagedRule,
} from "./snapshot";

const assertRuleActions = (definition: {
  actions?: unknown;
  labelIds: readonly string[];
}) => {
  const actions = getManagedMailboxRuleActions(definition);
  if (actions.length === 0) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Add at least one rule action.",
    });
  }

  const seenKinds = new Set<string>();
  for (const [index, action] of actions.entries()) {
    if (action.kind === "stop-processing" && index !== actions.length - 1) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Stop processing must be the last action.",
      });
    }
    if (action.kind === "move" || action.kind === "set-read") {
      if (seenKinds.has(action.kind)) {
        throw new ORPCError("BAD_REQUEST", {
          message: `A rule can contain only one ${action.kind === "move" ? "mailbox move" : "read-state"} action.`,
        });
      }
      seenKinds.add(action.kind);
    }
  }
  return actions;
};

const getRuleLabelIds = (
  actions: readonly ManagedMailboxRuleAction[],
  legacy: string[]
) => [
  ...new Set([
    ...legacy,
    ...actions.flatMap((action) =>
      action.kind === "set-labels" ? action.addIds : []
    ),
  ]),
];

const assertRuleDefinition = async (
  mailboxId: string,
  account: Awaited<ReturnType<typeof getRuleMailbox>>,
  definition: ManagedMailboxRuleDefinition,
  database: DatabaseExecutor = db
) => {
  const parsed = managedMailboxRuleDefinitionSchema.parse(definition);
  for (const search of [
    parsed.search,
    ...(parsed.conditionGroups ?? []).map((group) => group.search),
  ]) {
    createManagedSearchCondition(mailboxId, search, { fullText: false });
  }
  const actions = assertRuleActions(parsed);
  const forwardedRecipients = actions.flatMap((action) =>
    action.kind === "forward" ? action.recipients : []
  );
  if (
    forwardedRecipients.some(
      (recipient) =>
        recipient.toLowerCase() === account.emailAddress.toLowerCase()
    )
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: "A rule cannot forward messages back to the same mailbox.",
    });
  }
  const labelIds = getRuleLabelIds(actions, parsed.labelIds);
  const referencedIds = [
    ...labelIds,
    ...actions.flatMap((action) =>
      action.kind === "set-labels" ? action.removeIds : []
    ),
  ];
  if (account.provider === "gmail") {
    const labels = await database
      .select({ id: gmailLabel.labelId, name: gmailLabel.name })
      .from(gmailLabel)
      .where(eq(gmailLabel.mailboxId, mailboxId))
      .for("share");
    const ids = new Set(labels.map((label) => label.id));
    if (referencedIds.some((id) => !ids.has(id))) {
      throw new ORPCError("BAD_REQUEST", {
        message: "One or more labels are unavailable.",
      });
    }
    const catalog = labels.map(({ id, name }) => ({
      id,
      normalizedName: normalizeManagedOrganizationName(name),
    }));
    const resolve = (search: ManagedMailboxRuleDefinition["search"]) =>
      resolveRuleLabels(assertManagedRuleSearch(search), catalog);
    return {
      ...parsed,
      actions,
      conditionGroups: (parsed.conditionGroups ?? []).map((group) => ({
        ...group,
        search: resolve(group.search),
      })),
      labelIds,
      search: resolve(parsed.search),
    };
  }
  await assertManagedLabelsBelongToMailbox(mailboxId, referencedIds, database);
  return {
    ...parsed,
    actions,
    conditionGroups: await Promise.all(
      (parsed.conditionGroups ?? []).map(async (group) => ({
        ...group,
        search: await resolveManagedSearchLabels(
          database,
          mailboxId,
          assertManagedRuleSearch(group.search)
        ),
      }))
    ),
    labelIds,
    search: await resolveManagedSearchLabels(
      database,
      mailboxId,
      assertManagedRuleSearch(parsed.search)
    ),
  };
};

const toRuleResponse = (record: typeof managedMailRule.$inferSelect) => ({
  ...record,
  actions: getManagedMailboxRuleActions({
    actions: record.actions,
    labelIds: record.labelIds,
  }),
  conditionGroups: record.conditionGroups ?? [],
  revision: getManagedRuleEditRevision(record),
});

export const listManagedRules = async (input: {
  mailboxId: string;
  userId: string;
}) => {
  await getRuleMailbox(input);
  const records = await db
    .select()
    .from(managedMailRule)
    .where(eq(managedMailRule.mailboxId, input.mailboxId))
    .orderBy(asc(managedMailRule.priority), asc(managedMailRule.name));
  return records.map(toRuleResponse);
};

export const createManagedRule = async (input: {
  definition: ManagedMailboxRuleDefinition;
  mailboxId: string;
  userId: string;
}) => {
  const selectedMailbox = await getRuleMailbox({
    mailboxId: input.mailboxId,
    requiredRoles: ["manager"],
    userId: input.userId,
  });
  return await db.transaction(async (tx) => {
    const definition = await assertRuleDefinition(
      input.mailboxId,
      selectedMailbox,
      input.definition,
      tx
    );
    const now = new Date();
    const [record] = await tx
      .insert(managedMailRule)
      .values({
        actions: definition.actions,
        conditionGroups: definition.conditionGroups,
        createdAt: now,
        createdByUserId: input.userId,
        effectActiveAt: now,
        enabled: definition.enabled,
        id: randomUUID(),
        labelIds: definition.labelIds,
        mailboxId: input.mailboxId,
        matchMode: definition.matchMode,
        name: definition.name,
        normalizedName: normalizeManagedOrganizationName(definition.name),
        search: definition.search,
        updatedAt: now,
        updatedByUserId: input.userId,
      })
      .returning()
      .catch(throwMailboxOrganizationNameConflict);
    if (record === undefined) {
      return record;
    }
    return toRuleResponse(record);
  });
};

const lockRuleSet = async (
  tx: DatabaseExecutor,
  input: { mailboxId: string; reviewedRuleSetRevision?: string }
) => {
  // Lock the parent first so a new rule cannot join the set through its mailbox foreign key.
  await tx
    .select({ id: mailbox.id })
    .from(mailbox)
    .where(eq(mailbox.id, input.mailboxId))
    .for("update");
  const rules = await tx
    .select()
    .from(managedMailRule)
    .where(eq(managedMailRule.mailboxId, input.mailboxId))
    .orderBy(asc(managedMailRule.priority), asc(managedMailRule.name))
    .for("update");
  if (
    input.reviewedRuleSetRevision !== undefined &&
    getManagedRuleSetRevision(rules.map(toRuleResponse)) !==
      input.reviewedRuleSetRevision
  ) {
    throw new ORPCError("CONFLICT", {
      message: "Mailbox rules changed. Review the current rules and try again.",
    });
  }
  return rules;
};

const readRule = async (
  database: DatabaseExecutor,
  input: {
    mailboxId: string;
    ruleId: string;
    reviewedRuleSetRevision?: string;
  },
  lock = false
) => {
  if (lock && input.reviewedRuleSetRevision !== undefined) {
    const rules = await lockRuleSet(database, input);
    const current = rules.find((rule) => rule.id === input.ruleId);
    if (!current) {
      throw new ORPCError("NOT_FOUND", { message: "Rule not found." });
    }
    return current;
  }
  const query = database
    .select()
    .from(managedMailRule)
    .where(
      and(
        eq(managedMailRule.id, input.ruleId),
        eq(managedMailRule.mailboxId, input.mailboxId)
      )
    );
  const [rule] = await (lock ? query.for("update") : query);
  if (rule === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Rule not found." });
  }
  return rule;
};

const assertRuleRevision = (
  rule: typeof managedMailRule.$inferSelect,
  expectedRevision: string
) => {
  if (getManagedRuleEditRevision(rule) !== expectedRevision) {
    throw new ORPCError("CONFLICT", {
      message: "This rule changed. Reopen it and review the current settings.",
    });
  }
};

export const updateManagedRule = async (input: {
  reviewedRuleSetRevision?: string;
  definition: ManagedMailboxRuleDefinition;
  expectedRevision: string;
  mailboxId: string;
  ruleId: string;
  userId: string;
}) => {
  const selectedMailbox = await getRuleMailbox({
    mailboxId: input.mailboxId,
    requiredRoles: ["manager"],
    userId: input.userId,
  });
  return await db.transaction(async (tx) => {
    const current = await readRule(tx, input, true);
    assertRuleRevision(current, input.expectedRevision);
    const definition = await assertRuleDefinition(
      input.mailboxId,
      selectedMailbox,
      input.definition,
      tx
    );
    const now = new Date();
    const sameEffect =
      getManagedRuleEffectRevision(definition) ===
      snapshotManagedRule(current).revision;
    const [record] = await tx
      .update(managedMailRule)
      .set({
        actions: definition.actions,
        conditionGroups: definition.conditionGroups,
        disabledReason: null,
        effectActiveAt:
          sameEffect && current.enabled === definition.enabled
            ? (current.effectActiveAt ?? current.updatedAt)
            : now,
        enabled: definition.enabled,
        labelIds: definition.labelIds,
        matchMode: definition.matchMode,
        name: definition.name,
        normalizedName: normalizeManagedOrganizationName(definition.name),
        search: definition.search,
        updatedAt: now,
        updatedByUserId: sameEffect ? current.updatedByUserId : input.userId,
      })
      .where(
        and(
          eq(managedMailRule.id, input.ruleId),
          eq(managedMailRule.mailboxId, input.mailboxId)
        )
      )
      .returning()
      .catch(throwMailboxOrganizationNameConflict);
    if (record === undefined) {
      throw new ORPCError("NOT_FOUND", { message: "Rule not found." });
    }
    return toRuleResponse(record);
  });
};

export const setManagedRuleEnabled = async (input: {
  reviewedRuleSetRevision?: string;
  enabled: boolean;
  expectedRevision: string;
  mailboxId: string;
  ruleId: string;
  userId: string;
}) => {
  await getRuleMailbox({ ...input, requiredRoles: ["manager"] });
  return await db.transaction(async (tx) => {
    const current = await readRule(tx, input, true);
    assertRuleRevision(current, input.expectedRevision);
    if (input.enabled && current.disabledReason !== null) {
      throw new ORPCError("CONFLICT", { message: current.disabledReason });
    }
    if (current.enabled === input.enabled) {
      return toRuleResponse(current);
    }
    const now = new Date();
    const [record] = await tx
      .update(managedMailRule)
      .set({ effectActiveAt: now, enabled: input.enabled, updatedAt: now })
      .where(eq(managedMailRule.id, current.id))
      .returning();
    return toRuleResponse(record);
  });
};

export const deleteManagedRule = async (input: {
  reviewedRuleSetRevision?: string;
  expectedRevision: string;
  mailboxId: string;
  ruleId: string;
  userId: string;
}) => {
  await getRuleMailbox({ ...input, requiredRoles: ["manager"] });
  return await db.transaction(async (tx) => {
    const rule = await readRule(tx, input, true);
    assertRuleRevision(rule, input.expectedRevision);
    const [active] = await tx
      .select({ id: managedMailRuleBackfill.id })
      .from(managedMailRuleBackfill)
      .where(
        and(
          eq(managedMailRuleBackfill.ruleId, rule.id),
          inArray(managedMailRuleBackfill.status, ["pending", "running"])
        )
      )
      .limit(1);
    if (active !== undefined) {
      throw new ORPCError("CONFLICT", {
        message: "Cancel the historical run before deleting this rule.",
      });
    }
    await tx.delete(managedMailRule).where(eq(managedMailRule.id, rule.id));
    return { id: rule.id };
  });
};

export const reorderManagedRules = async (input: {
  reviewedRuleSetRevision?: string;
  mailboxId: string;
  ruleIds: string[];
  userId: string;
}) => {
  await getRuleMailbox({
    mailboxId: input.mailboxId,
    requiredRoles: ["manager"],
    userId: input.userId,
  });
  await db.transaction(async (tx) => {
    const rules = await lockRuleSet(tx, input);
    const ordered = orderManagedRules(rules, input.ruleIds);
    for (const [priority, rule] of ordered.entries()) {
      await tx
        .update(managedMailRule)
        .set({ priority })
        .where(eq(managedMailRule.id, rule.id));
    }
  });
  return { ruleIds: input.ruleIds };
};

const getRulePreview = async (
  provider: string,
  database: DatabaseExecutor,
  mailboxId: string,
  definition: ManagedMailboxRuleDefinition,
  now: Date,
  cursor?: string | null,
  retryBackfillId?: string
) => {
  if (provider === "gmail") {
    const { getGmailRulePreview } =
      await import("../../gmail-sync/rule-matching");
    return await getGmailRulePreview(
      database,
      mailboxId,
      definition,
      now,
      cursor,
      retryBackfillId
    );
  }
  const searchCondition = createManagedSearchCondition(
    mailboxId,
    definition.search,
    { fullText: false, matchMode: definition.matchMode, now }
  );
  const conditionGroupConditions =
    definition.conditionGroups?.map((group) =>
      createManagedSearchCondition(mailboxId, group.search, {
        fullText: false,
        matchMode: group.matchMode,
        now,
      })
    ) ?? [];
  const where = and(
    eq(managedMailMessage.mailboxId, mailboxId),
    eq(managedMailMessage.direction, "inbound"),
    lte(managedMailMessage.createdAt, now),
    cursor ? gt(managedMailMessage.id, cursor) : undefined,
    searchCondition ?? sql`false`,
    ...conditionGroupConditions.map((condition) => condition ?? sql`false`)
  );
  const [countRows, samples] = await Promise.all([
    database
      .select({
        count: count(),
        threadCount: countDistinct(managedMailMessage.threadId),
      })
      .from(managedMailMessage)
      .where(where),
    database
      .select({
        date: managedMailMessage.sentAt,
        from: managedMailMessage.from,
        id: managedMailMessage.id,
        subject: managedMailMessage.subject,
        threadId: managedMailMessage.threadId,
      })
      .from(managedMailMessage)
      .where(where)
      .orderBy(desc(managedMailMessage.sentAt))
      .limit(5),
  ]);
  const matchedCount = countRows[0]?.count ?? 0;
  const actions = definition.actions ?? [];
  return {
    actions,
    count: matchedCount,
    estimatedEffectCount:
      matchedCount *
      actions.filter((action) => action.kind !== "stop-processing").length,
    estimatedForwardCount:
      matchedCount *
      actions.filter((action) => action.kind === "forward").length,
    samples,
    threadCount: countRows[0]?.threadCount ?? 0,
  };
};

export const previewManagedRule = async (input: {
  definition: ManagedMailboxRuleDefinition;
  mailboxId: string;
  userId: string;
}) => {
  const selectedMailbox = await getRuleMailbox({
    mailboxId: input.mailboxId,
    requiredRoles: ["manager"],
    userId: input.userId,
  });
  const definition = await assertRuleDefinition(
    input.mailboxId,
    selectedMailbox,
    input.definition
  );
  return await getRulePreview(
    selectedMailbox.provider,
    db,
    input.mailboxId,
    definition,
    new Date()
  );
};

const assertRuleEnabled = (rule: typeof managedMailRule.$inferSelect) => {
  if (!rule.enabled) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Enable this rule before applying it to existing messages.",
    });
  }
};

const getBackfillScope = (
  job: typeof managedMailRuleBackfill.$inferSelect | undefined,
  definition: ReturnType<typeof snapshotManagedRule>
) => {
  const snapshot = managedRuleSnapshotSchema.safeParse(job?.definition).data;
  if (
    job === undefined ||
    snapshot === undefined ||
    getManagedRuleEffectRevision(snapshot) !== definition.revision ||
    snapshot.ownerUserId !== definition.ownerUserId
  ) {
    throw new ORPCError("CONFLICT", {
      message:
        "This historical run can no longer resume with the current rule. Review a new run instead.",
    });
  }
  return {
    cutoff: snapshot.scopeCutoff
      ? new Date(snapshot.scopeCutoff)
      : job.createdAt,
    snapshot,
  };
};

export const previewManagedRuleBackfill = async (input: {
  mailboxId: string;
  retryBackfillId?: string;
  ruleId: string;
  userId: string;
}) => {
  const selectedMailbox = await getRuleMailbox({
    ...input,
    requiredRoles: ["manager"],
  });
  const rule = await readRule(db, input);
  assertRuleEnabled(rule);
  const definition = snapshotManagedRule(rule);
  const [retry] = input.retryBackfillId
    ? await db
        .select()
        .from(managedMailRuleBackfill)
        .where(
          and(
            eq(managedMailRuleBackfill.id, input.retryBackfillId),
            eq(managedMailRuleBackfill.ruleId, rule.id),
            eq(managedMailRuleBackfill.status, "failed")
          )
        )
    : [];
  const cutoff = input.retryBackfillId
    ? getBackfillScope(retry, definition).cutoff
    : new Date();
  return {
    ...(await getRulePreview(
      selectedMailbox.provider,
      db,
      input.mailboxId,
      definition,
      cutoff,
      retry?.cursor,
      retry?.id
    )),
    cutoff,
    definition,
    revision: getManagedRuleEditRevision(rule),
  };
};

export const startManagedRuleBackfill = async (input: {
  cutoff?: Date;
  expectedCount: number;
  expectedRevision: string;
  retryBackfillId?: string;
  mailboxId: string;
  ruleId: string;
  userId: string;
}) => {
  const selectedMailbox = await getRuleMailbox({
    mailboxId: input.mailboxId,
    requiredRoles: ["manager"],
    userId: input.userId,
  });
  return await db.transaction(async (tx) => {
    const rule = await readRule(tx, input, true);
    assertRuleRevision(rule, input.expectedRevision);
    assertRuleEnabled(rule);
    const definition = snapshotManagedRule(rule);
    const jobs = await tx
      .select()
      .from(managedMailRuleBackfill)
      .where(
        and(
          eq(managedMailRuleBackfill.ruleId, input.ruleId),
          inArray(managedMailRuleBackfill.status, [
            "pending",
            "running",
            "failed",
          ])
        )
      )
      .orderBy(desc(managedMailRuleBackfill.createdAt));
    const matchingDefinition = (
      job: typeof managedMailRuleBackfill.$inferSelect
    ) => {
      const previous = managedRuleSnapshotSchema.safeParse(job.definition).data;
      return (
        previous !== undefined &&
        getManagedRuleEffectRevision(previous) === definition.revision &&
        previous.ownerUserId === definition.ownerUserId
      );
    };
    const active = jobs.find((job) => job.status !== "failed");
    if (active) {
      if (matchingDefinition(active)) {
        return active;
      }
      throw new ORPCError("CONFLICT", {
        message:
          "This rule has a historical run using earlier settings. Cancel it or wait for it to finish.",
      });
    }
    const now = new Date();
    const retry = jobs.find((job) => job.id === input.retryBackfillId);
    const scope = input.retryBackfillId
      ? getBackfillScope(retry, definition)
      : null;
    const cutoff = scope?.cutoff ?? input.cutoff ?? now;
    if (
      cutoff > now ||
      cutoff.getTime() !== (input.cutoff ?? cutoff).getTime()
    ) {
      throw new ORPCError("CONFLICT", {
        message:
          "The historical scope changed. Preview the rule again before applying it.",
      });
    }
    const preview = await getRulePreview(
      selectedMailbox.provider,
      tx,
      input.mailboxId,
      definition,
      cutoff,
      retry?.cursor,
      retry?.id
    );
    if (preview.count !== input.expectedCount) {
      throw new ORPCError("CONFLICT", {
        message:
          "The number of matching messages changed. Preview the rule again before applying it.",
      });
    }
    if (retry === undefined && preview.count === 0) {
      throw new ORPCError("BAD_REQUEST", {
        message: "There are no matching messages to process.",
      });
    }
    if (retry !== undefined && scope !== null) {
      const [backfill] = await tx
        .update(managedMailRuleBackfill)
        .set({
          completedAt: null,
          definition: {
            ...scope.snapshot,
            approvedMatchCount: retry.matchedCount + input.expectedCount,
          },
          lastError: null,
          leaseId: null,
          leasedUntil: null,
          status: "pending",
          updatedAt: now,
        })
        .where(eq(managedMailRuleBackfill.id, retry.id))
        .returning();
      return backfill;
    }
    const [backfill] = await tx
      .insert(managedMailRuleBackfill)
      .values({
        createdAt: now,
        definition: {
          ...definition,
          approvedMatchCount: input.expectedCount,
          scopeCutoff: cutoff.toISOString(),
        },
        id: randomUUID(),
        mailboxId: input.mailboxId,
        ruleId: input.ruleId,
        status: "pending",
        updatedAt: now,
      })
      .returning();
    return backfill;
  });
};
export const listManagedRuleBackfills = async (input: {
  mailboxId: string;
  userId: string;
}) => {
  const selectedMailbox = await getRuleMailbox({
    ...input,
    requiredRoles: ["manager"],
  });
  const recent = db
    .select({ id: managedMailRuleBackfill.id })
    .from(managedMailRuleBackfill)
    .where(eq(managedMailRuleBackfill.mailboxId, input.mailboxId))
    .orderBy(desc(managedMailRuleBackfill.createdAt))
    .limit(12);
  const runs =
    selectedMailbox.provider === "gmail" ? gmailRuleRun : managedMailRuleRun;
  const [jobs, ruleFailures] = await Promise.all([
    db
      .select({ job: managedMailRuleBackfill, ruleName: managedMailRule.name })
      .from(managedMailRuleBackfill)
      .innerJoin(
        managedMailRule,
        eq(managedMailRule.id, managedMailRuleBackfill.ruleId)
      )
      .where(
        and(
          eq(managedMailRuleBackfill.mailboxId, input.mailboxId),
          or(
            inArray(managedMailRuleBackfill.status, [
              "pending",
              "running",
              "failed",
            ]),
            inArray(managedMailRuleBackfill.id, recent)
          )
        )
      )
      .orderBy(desc(managedMailRuleBackfill.createdAt)),
    db
      .select({
        error: runs.error,
        id: runs.id,
        ruleId: runs.ruleId,
        ruleName: managedMailRule.name,
      })
      .from(runs)
      .innerJoin(managedMailRule, eq(managedMailRule.id, runs.ruleId))
      .where(and(eq(runs.mailboxId, input.mailboxId), isNotNull(runs.error)))
      .orderBy(desc(runs.updatedAt))
      .limit(12),
  ]);
  return {
    jobs: jobs.map(({ job, ruleName }) => ({
      ...job,
      ruleName:
        managedRuleSnapshotSchema.safeParse(job.definition).data?.name ??
        ruleName,
    })),
    ruleFailures,
  };
};

export const getManagedRuleBackfill = async (input: {
  backfillId: string;
  mailboxId: string;
  userId: string;
}) => {
  await getRuleMailbox({
    mailboxId: input.mailboxId,
    requiredRoles: ["manager"],
    userId: input.userId,
  });
  const [updated] = await db
    .select()
    .from(managedMailRuleBackfill)
    .where(
      and(
        eq(managedMailRuleBackfill.id, input.backfillId),
        eq(managedMailRuleBackfill.mailboxId, input.mailboxId)
      )
    );
  if (updated === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Backfill not found." });
  }
  return updated;
};

export const cancelManagedRuleBackfill = async (input: {
  backfillId: string;
  mailboxId: string;
  userId: string;
}) => {
  await getRuleMailbox({
    mailboxId: input.mailboxId,
    requiredRoles: ["manager"],
    userId: input.userId,
  });
  const [updated] = await db
    .update(managedMailRuleBackfill)
    .set({
      cancelledAt: new Date(),
      status: "cancelled",
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(managedMailRuleBackfill.id, input.backfillId),
        eq(managedMailRuleBackfill.mailboxId, input.mailboxId),
        inArray(managedMailRuleBackfill.status, ["pending", "running"])
      )
    )
    .returning();
  if (updated === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Active backfill not found." });
  }
  return updated;
};
