import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { actionSpecificationSchema } from "@quieter/ai/action-specification";
import type { ActionSpecification } from "@quieter/ai/action-specification";
import type { AiUsageReport } from "@quieter/ai/chat-usage";
import {
  classifyQuickMailAction,
  MAIL_ACTION_DECISION_MODEL,
} from "@quieter/ai/mail-action-decisions";
import type { McpAccess } from "@quieter/auth/mcp";
import { createMailboxAiBillingContext } from "@quieter/billing/ai-reservation";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import {
  mailbox,
  mailboxAgentEffect,
  mailboxAgentRevision,
  mailboxAgentRun,
  mailboxPersonalAgentSetting,
  mailboxQuickAction,
} from "@quieter/database/schema";
import { reportError } from "@quieter/observability";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { z } from "zod";

import { getMailAutomationAiBudgetStatus } from "../mail-automation/ai-budget";
import { enqueueMailDispatch } from "../mail-dispatch";
import { publishMailUpdate } from "../mail-updates";
import { signalGmailMailbox } from "../mailbox/gmail-mailbox-signal";
import { assertAgentMailboxAccess } from "./access";
import { assertPersonalAgentSettingAccess } from "./authority";
import {
  assertAutomationScope,
  getActionPermissions,
} from "./autonomous-account";
import { planAutonomousAction } from "./autonomous-plan";
import { getAutonomousToolLabel } from "./autonomous-tools";
import { compileAgentManifest, loadAgentCatalog } from "./catalog";
import { starterMailActions } from "./contracts";
import type {
  QuickActionRestrictions,
  quickActionInputs,
  StarterMailActionSelection,
} from "./contracts";
import { assertQuickActionDraftAccess } from "./policy";
import {
  getAgentRevisionView,
  clearMailAgentSettings,
  pauseMailAgent,
} from "./service";
import { reportAgentUsage } from "./usage";

type ActionScope = { mailboxId: string; userId: string };
type ActionVersion = ActionScope & { actionId: string; version: number };
type QuickAction = typeof mailboxQuickAction.$inferSelect;
type Automation = NonNullable<ActionSpecification["automation"]>;
type ActionInput<T extends keyof typeof quickActionInputs> = ActionScope &
  z.infer<(typeof quickActionInputs)[T]>;

const noRestrictions: QuickActionRestrictions = {
  bodyIncludes: [],
  semantic: "",
  senderAddresses: [],
  subjectIncludes: [],
};

const actionChanged = () =>
  new ORPCError("CONFLICT", {
    message: "This action changed in another window. Reload and try again.",
  });

const actionScope = (input: ActionScope & { actionId: string }) =>
  and(
    eq(mailboxQuickAction.id, input.actionId),
    eq(mailboxQuickAction.mailboxId, input.mailboxId),
    eq(mailboxQuickAction.userId, input.userId)
  );

const revisionScope = (
  input: ActionScope,
  revisionId: string | typeof mailboxQuickAction.activeRevisionId
) =>
  and(
    eq(mailboxAgentRevision.id, revisionId),
    eq(mailboxAgentRevision.mailboxId, input.mailboxId),
    eq(mailboxAgentRevision.createdByUserId, input.userId)
  );

const presentRestrictions = (
  specification: ActionSpecification,
  semantic: string
): QuickActionRestrictions => ({
  bodyIncludes: specification.eligibility?.bodyIncludes ?? [],
  semantic,
  senderAddresses:
    specification.eligibility?.sender.kind === "addresses"
      ? specification.eligibility.sender.addresses
      : [],
  subjectIncludes: specification.eligibility?.subjectIncludes ?? [],
});

const hasEffect = sql<boolean>`exists (
  select 1 from ${mailboxAgentEffect} where ${mailboxAgentEffect.runId} = ${mailboxAgentRun.id}
)`;

const savedQuickMode = (
  specification: ActionSpecification,
  instruction = specification.sourceText
): "draft" | "summarize" | Automation => {
  if (specification.automation && instruction === specification.sourceText) {
    return specification.automation;
  }
  return specification.toolGrants.some(
    (grant) => grant.toolId === "mail.save_draft"
  )
    ? "draft"
    : "summarize";
};

export const listMailActions = async (
  input: ActionScope & { mcpAccess?: McpAccess }
) => {
  const access = await assertAgentMailboxAccess(input);
  const [quickActions, [reviewed], runs, budget] = await Promise.all([
    db
      .select({
        action: mailboxQuickAction,
        specification: mailboxAgentRevision.specification,
      })
      .from(mailboxQuickAction)
      .innerJoin(
        mailboxAgentRevision,
        revisionScope(input, mailboxQuickAction.activeRevisionId)
      )
      .where(
        and(
          eq(mailboxQuickAction.mailboxId, input.mailboxId),
          eq(mailboxQuickAction.userId, input.userId)
        )
      ),
    db
      .select()
      .from(mailboxPersonalAgentSetting)
      .where(
        and(
          eq(mailboxPersonalAgentSetting.mailboxId, input.mailboxId),
          eq(mailboxPersonalAgentSetting.userId, input.userId)
        )
      )
      .limit(1),
    db
      .selectDistinctOn([mailboxAgentRun.actionId], {
        actionId: mailboxAgentRun.actionId,
        createdAt: mailboxAgentRun.createdAt,
        errorMessage: mailboxAgentRun.errorMessage,
        hasEffect,
        id: mailboxAgentRun.id,
        messageId: mailboxAgentRun.messageId,
        revisionId: mailboxAgentRun.revisionId,
        settingVersion: mailboxAgentRun.settingVersion,
        status: mailboxAgentRun.status,
        threadId: mailboxAgentRun.threadId,
      })
      .from(mailboxAgentRun)
      .where(
        and(
          eq(mailboxAgentRun.mailboxId, input.mailboxId),
          eq(mailboxAgentRun.actorUserId, input.userId),
          eq(mailboxAgentRun.privateResult, true)
        )
      )
      .orderBy(
        mailboxAgentRun.actionId,
        sql`case when ${mailboxAgentRun.status} = 'skipped' then 1 else 0 end`,
        desc(mailboxAgentRun.createdAt),
        desc(mailboxAgentRun.id)
      ),
    getMailAutomationAiBudgetStatus({
      organizationId: access.organizationId,
      userId: input.userId,
    }).catch((error: unknown) => {
      reportError(error, { operation: "mail-agent:list-budget" });
      return {
        allowed: false,
        message: "We couldn’t check your team’s AI balance. Try again later.",
        reason: "billing_usage_unavailable",
      } as const;
    }),
  ]);
  const permissions = getActionPermissions(input.mcpAccess);
  const capabilities = {
    automationEnabled: budget.reason !== "environment_disabled",
    availability: budget.allowed ? { ...budget, message: null } : budget,
    canManage: permissions.canManage,
    canSaveDraft: access.canSaveDraft,
    shared: access.shared,
  };
  const latest = new Map(runs.map((run) => [run.actionId, run]));
  const statusView = (
    id: string | null,
    active: { canRun: boolean; revisionId: string | null; version: number }
  ) => {
    const run = latest.get(id);
    if (
      !run ||
      run.revisionId !== active.revisionId ||
      run.settingVersion !== active.version
    ) {
      return null;
    }
    return {
      canRetry:
        budget.allowed &&
        active.canRun &&
        (id === null ? permissions.canRetryReviewed : permissions.canRetry) &&
        run.status === "needs_attention" &&
        run.messageId !== null &&
        !run.hasEffect,
      createdAt: run.createdAt,
      errorMessage: run.errorMessage,
      id: run.id,
      messageId: run.messageId,
      status: run.status,
      threadId: run.threadId,
    };
  };
  const actions = await Promise.all(
    quickActions
      .filter(({ action }) => action.memberId === access.memberId)
      .map(async ({ action, specification }) => {
        const loaded = actionSpecificationSchema.parse(specification);
        const mode = savedQuickMode(loaded);
        const status = statusView(action.id, {
          canRun:
            action.enabled &&
            (mode === "summarize" ||
              (access.canSaveDraft &&
                !access.shared &&
                (mode === "draft" || access.status === "connected"))),
          revisionId: action.activeRevisionId,
          version: action.version,
        });
        if (
          status?.canRetry === true &&
          input.mcpAccess &&
          typeof mode === "object"
        ) {
          try {
            await assertAutomationScope(mode, input.mcpAccess, input.mailboxId);
          } catch (error) {
            if (!(error instanceof ORPCError && error.code === "FORBIDDEN")) {
              throw error;
            }
            status.canRetry = false;
          }
        }
        return {
          createdAt: action.createdAt,
          enabled: action.enabled,
          hasActiveRevision: true,
          hasDraft: false,
          id: action.id,
          instruction: loaded.sourceText,
          kind: "quick" as const,
          mode: typeof mode === "object" ? ("automate" as const) : mode,
          restrictions: presentRestrictions(loaded, action.semanticRestriction),
          retryTools:
            input.mcpAccess &&
            status?.canRetry === true &&
            typeof mode === "object"
              ? mode.tools
              : undefined,
          status,
          title: action.title,
          titlePending:
            action.enabled &&
            action.titlePending &&
            Date.now() - action.updatedAt.getTime() < 60_000,
          trigger: loaded.trigger,
          version: action.version,
        };
      })
  );
  const reviewedId = reviewed?.activeRevisionId ?? reviewed?.draftRevisionId;
  if (
    reviewed === undefined ||
    reviewed.memberId !== access.memberId ||
    !reviewedId
  ) {
    return {
      ...capabilities,
      actions: actions.toSorted((a, b) => +b.createdAt - +a.createdAt),
    };
  }
  const [revision] = await db
    .select()
    .from(mailboxAgentRevision)
    .where(revisionScope(input, reviewedId))
    .limit(1);
  const parsed = actionSpecificationSchema.safeParse(revision?.specification);
  const reviewedView =
    parsed.success && latest.get(null)?.status === "needs_attention"
      ? getAgentRevisionView(revision, { ...access, userId: input.userId })
      : undefined;
  const reviewedActions = parsed.success
    ? [
        {
          createdAt: reviewed.createdAt,
          enabled: reviewed.enabled,
          hasActiveRevision: reviewed.activeRevisionId !== null,
          hasDraft: reviewed.draftRevisionId !== null,
          id: "reviewed",
          instruction: parsed.data.sourceText,
          kind: "reviewed" as const,
          mode: "reviewed" as const,
          restrictions: presentRestrictions(parsed.data, ""),
          retryTools:
            input.mcpAccess && permissions.canRetryReviewed
              ? reviewedView?.capabilities
              : undefined,
          status: statusView(null, {
            canRun: reviewed.enabled && reviewedView?.canActivate === true,
            revisionId: reviewed.activeRevisionId,
            version: reviewed.activationVersion,
          }),
          title: parsed.data.review.summary,
          titlePending: false,
          trigger: parsed.data.trigger,
          version: reviewed.version,
        },
      ]
    : [];
  return {
    ...capabilities,
    actions: [...actions, ...reviewedActions].toSorted(
      (a, b) => +b.createdAt - +a.createdAt
    ),
  };
};

const classifyInstruction = async (
  input: ActionScope & {
    instruction: string;
    revisionId: string;
    signal?: AbortSignal;
  }
) => {
  const externalId = `mail-action-parse:${input.revisionId}`;
  let usage: AiUsageReport | undefined;
  try {
    return await classifyQuickMailAction({
      billing: await createMailboxAiBillingContext({
        externalId,
        mailboxId: input.mailboxId,
        usageKind: "mailAction",
        userId: input.userId,
      }),
      instruction: input.instruction,
      onUsage: (report) => {
        usage = report;
      },
      signal: input.signal,
    });
  } catch (error) {
    if (error instanceof ORPCError) {
      throw error;
    }
    reportError(new Error("Mailbox action parsing failed."), {
      operation: "mail-agent:parse",
    });
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: "This action could not be understood. Please try again.",
    });
  } finally {
    if (usage) {
      try {
        await reportAgentUsage({
          ...input,
          externalId,
          usage: { ...usage, model: MAIL_ACTION_DECISION_MODEL },
        });
      } catch {
        reportError(
          new Error("Mailbox action parsing usage could not be recorded."),
          {
            operation: "mail-agent:parse-usage",
          }
        );
      }
    }
  }
};

const assertAutomationAccess = (
  access: Pick<
    Awaited<ReturnType<typeof assertAgentMailboxAccess>>,
    "canSaveDraft" | "shared" | "status"
  >
) => {
  if (!access.canSaveDraft || access.shared || access.status !== "connected") {
    throw new ORPCError("FORBIDDEN", {
      message:
        "Use a connected inbox where only you have access and can reply to set up this action.",
    });
  }
};

const compileQuickRevision = async (
  input: ActionScope & {
    id: string;
    instruction: string;
    mode: "draft" | "summarize" | Automation;
    restrictions: QuickActionRestrictions;
    title?: string;
  }
) => {
  const { mode } = input;
  const { bodyIncludes, senderAddresses, subjectIncludes } = input.restrictions;
  const specification = actionSpecificationSchema.parse({
    ...(typeof mode === "object" && { automation: mode }),
    connectors: [],
    eligibility:
      senderAddresses.length + bodyIncludes.length + subjectIncludes.length > 0
        ? {
            bodyIncludes,
            sender:
              senderAddresses.length > 0
                ? { addresses: senderAddresses, kind: "addresses" }
                : { kind: "any" },
            subjectIncludes,
          }
        : undefined,
    instructions: input.instruction,
    mailboxId: input.mailboxId,
    permissions: [
      { id: "mail-read", operation: "read", scope: "mailbox" },
      ...(mode === "draft"
        ? [{ id: "mail-draft", operation: "write", scope: "mailbox" }]
        : []),
    ],
    review: {
      assumptions: [],
      questions: [],
      summary: input.title ?? input.instruction.slice(0, 1024),
    },
    sourceText: input.instruction,
    toolGrants: [
      {
        confirmation: "none",
        permissionId: "mail-read",
        toolId: "mail.read_thread",
      },
      ...(mode === "draft"
        ? [
            {
              confirmation: "none",
              permissionId: "mail-draft",
              toolId: "mail.save_draft",
            },
          ]
        : []),
    ],
    trigger: { kind: "mail_received" },
    version: 1,
  });
  const catalog = await loadAgentCatalog({
    connectionIds: [],
    userId: input.userId,
  });
  const compiled = compileAgentManifest(specification, catalog);
  return {
    createdAt: new Date(),
    createdByUserId: input.userId,
    id: input.id,
    mailboxId: input.mailboxId,
    manifest: {
      capabilities: [
        ...compiled.tools.map((tool) => ({
          accountLabel: tool.accountLabel,
          label: tool.label,
          operation: tool.operation,
          toolId: tool.toolId,
        })),
        ...(specification.automation?.tools ?? []).map((tool) => ({
          accountLabel: null,
          label: getAutonomousToolLabel(tool),
          operation: tool.effect === "read" ? "read" : "write",
          toolId: tool.id,
        })),
      ],
      entries: compiled.manifest,
    },
    manifestDigest: compiled.digest,
    specification,
  };
};

const buildQuickRevision = async (
  input: ActionScope & {
    access: Awaited<ReturnType<typeof assertAgentMailboxAccess>>;
    allowNewAutomation: boolean;
    mcpAccess?: McpAccess;
    instruction: string;
    restrictions: QuickActionRestrictions;
    signal?: AbortSignal;
  },
  previous?: ActionSpecification
) => {
  const id = randomUUID();
  const mode =
    previous === undefined
      ? await classifyInstruction({ ...input, revisionId: id })
      : savedQuickMode(previous, input.instruction);
  if (mode === "unsupported") {
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Describe what to do when a new message arrives. Include the exact destinations and avoid permanent deletion or changes to access.",
    });
  }
  if (mode === "automate") {
    if (!input.allowNewAutomation) {
      throw new ORPCError("BAD_REQUEST", {
        message:
          "Edit the instruction before enabling this action so its permissions can be checked.",
      });
    }
    assertAutomationAccess(input.access);
    const automation = await planAutonomousAction({
      ...input,
      organizationId: input.access.organizationId,
      provider: input.access.provider,
      revisionId: id,
    });
    if (input.mcpAccess) {
      await assertAutomationScope(automation, input.mcpAccess, input.mailboxId);
    }
    return await compileQuickRevision({ ...input, id, mode: automation });
  }
  if (
    mode === "draft" &&
    !input.access.canSaveDraft &&
    previous === undefined
  ) {
    throw new ORPCError("FORBIDDEN", {
      message:
        "You need permission to reply in this mailbox to create a draft action.",
    });
  }
  return await compileQuickRevision({ ...input, id, mode });
};

const insertQuickMailActions = async (
  tx: DatabaseTransaction,
  scope: ActionScope & { memberId: string | null },
  actions: {
    id: string;
    revision: Awaited<ReturnType<typeof compileQuickRevision>>;
    semanticRestriction: string;
    title?: string;
  }[]
) => {
  const now = new Date();
  await tx
    .insert(mailboxAgentRevision)
    .values(actions.map(({ revision }) => revision));
  await tx.insert(mailboxQuickAction).values(
    actions.map(({ id, revision, semanticRestriction, title }) => ({
      activatedAt: now,
      activeRevisionId: revision.id,
      createdAt: now,
      enabled: true,
      id,
      mailboxId: scope.mailboxId,
      memberId: scope.memberId,
      semanticRestriction,
      title,
      titleInstruction:
        title === undefined ? undefined : revision.specification.sourceText,
      titlePending: title === undefined,
      updatedAt: now,
      userId: scope.userId,
    }))
  );
};

export const prepareStarterMailActions = async (
  input: StarterMailActionSelection & { userId: string }
) => {
  const presets = starterMailActions.filter(({ id }) =>
    input.presetIds.includes(id)
  );
  const savesDraft = presets.some(({ mode }) => mode === "draft");
  const access = await assertAgentMailboxAccess({
    ...input,
    saveDraft: savesDraft,
  });
  assertQuickActionDraftAccess({ savesDraft, shared: access.shared });
  const actions = await Promise.all(
    presets.map(async (preset) => ({
      id: randomUUID(),
      revision: await compileQuickRevision({
        ...input,
        id: randomUUID(),
        instruction: preset.instruction,
        mode: preset.mode,
        restrictions: noRestrictions,
        title: preset.title,
      }),
      semanticRestriction: preset.semantic,
      title: preset.title,
    }))
  );
  return {
    actions,
    mailboxId: input.mailboxId,
    memberId: access.memberId,
    savesDraft,
    userId: input.userId,
  };
};

export const installStarterMailActions = async (
  tx: DatabaseTransaction,
  prepared: Awaited<ReturnType<typeof prepareStarterMailActions>>
) => {
  await tx
    .select({ id: mailbox.id })
    .from(mailbox)
    .where(eq(mailbox.id, prepared.mailboxId))
    .for("update");
  const current = await assertAgentMailboxAccess(
    { ...prepared, saveDraft: prepared.savesDraft },
    tx
  );
  if (current.memberId !== prepared.memberId) {
    throw actionChanged();
  }
  if (current.status !== "connected") {
    throw new ORPCError("CONFLICT", {
      message: "Reconnect this inbox before adding actions.",
    });
  }
  assertQuickActionDraftAccess({
    savesDraft: prepared.savesDraft,
    shared: current.shared,
  });
  await insertQuickMailActions(tx, prepared, prepared.actions);
};

export const createQuickMailAction = async (
  input: ActionInput<"create"> & { mcpAccess?: McpAccess; signal?: AbortSignal }
) => {
  const access = await assertAgentMailboxAccess(input);
  const id = input.requestId ?? randomUUID();
  const existingAction = and(
    actionScope({ ...input, actionId: id }),
    access.memberId === null
      ? isNull(mailboxQuickAction.memberId)
      : eq(mailboxQuickAction.memberId, access.memberId)
  );
  const [existing] = await db
    .select({ id: mailboxQuickAction.id })
    .from(mailboxQuickAction)
    .where(existingAction)
    .limit(1);
  if (existing !== undefined) {
    return { id, titleWork: null };
  }
  const budget = await getMailAutomationAiBudgetStatus({
    organizationId: access.organizationId,
    userId: input.userId,
  });
  if (!budget.allowed) {
    throw new ORPCError("FORBIDDEN", { message: budget.message });
  }
  const restrictions = input.restrictions ?? noRestrictions;
  const revision = await buildQuickRevision({
    ...input,
    access,
    allowNewAutomation: true,
    restrictions,
  });
  const savesDraft = revision.specification.toolGrants.some(
    (grant) => grant.toolId === "mail.save_draft"
  );
  const created = await db.transaction(async (tx) => {
    await tx
      .select({ id: mailbox.id })
      .from(mailbox)
      .where(eq(mailbox.id, input.mailboxId))
      .for("update");
    const current = await assertAgentMailboxAccess(
      {
        ...input,
        saveDraft: savesDraft || !!revision.specification.automation,
      },
      tx
    );
    if (current.memberId !== access.memberId) {
      throw actionChanged();
    }
    assertQuickActionDraftAccess({ savesDraft, shared: current.shared });
    if (revision.specification.automation) {
      assertAutomationAccess(current);
    }
    const [alreadyCreated] = await tx
      .select({ id: mailboxQuickAction.id })
      .from(mailboxQuickAction)
      .where(existingAction)
      .limit(1);
    if (alreadyCreated !== undefined) {
      return false;
    }
    await insertQuickMailActions(tx, { ...input, memberId: current.memberId }, [
      { id, revision, semanticRestriction: restrictions.semantic },
    ]);
    return true;
  });
  return {
    id,
    titleWork: created ? { actionId: id, instructionVersion: 1 } : null,
  };
};

export const updateQuickMailAction = async (
  input: ActionInput<"update"> & { mcpAccess?: McpAccess; signal?: AbortSignal }
) => {
  const access = await assertAgentMailboxAccess(input);
  if (input.actionId === "reviewed") {
    if (
      input.enabled !== false ||
      input.instruction !== undefined ||
      input.restrictions !== undefined
    ) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Open the saved review to change or enable this action.",
      });
    }
    await pauseMailAgent(input);
    return { titleWork: null };
  }
  const [found] = await db
    .select({
      action: mailboxQuickAction,
      specification: mailboxAgentRevision.specification,
    })
    .from(mailboxQuickAction)
    .innerJoin(
      mailboxAgentRevision,
      revisionScope(input, mailboxQuickAction.activeRevisionId)
    )
    .where(actionScope(input))
    .limit(1);
  if (
    found?.action.version !== input.version ||
    found.action.memberId !== access.memberId
  ) {
    throw actionChanged();
  }

  const { action } = found;
  const current = actionSpecificationSchema.parse(found.specification);
  const instruction = input.instruction ?? current.sourceText;
  const instructionChanged = instruction !== current.sourceText;
  const enabled = input.enabled ?? action.enabled;
  const currentRestrictions = presentRestrictions(
    current,
    action.semanticRestriction
  );
  const restrictions = input.restrictions ?? currentRestrictions;
  let needsClassification = enabled && !action.instructionValidated;
  const needsRevision =
    instructionChanged ||
    needsClassification ||
    JSON.stringify(restrictions) !== JSON.stringify(currentRestrictions);
  if (!needsRevision && enabled === action.enabled) {
    return { titleWork: null };
  }
  if (instructionChanged || enabled) {
    const budget = await getMailAutomationAiBudgetStatus({
      organizationId: access.organizationId,
      userId: input.userId,
    });
    if (enabled && !budget.allowed) {
      throw new ORPCError("FORBIDDEN", { message: budget.message });
    }
    needsClassification ||= instructionChanged && budget.allowed;
  }
  const revision = needsRevision
    ? await buildQuickRevision(
        {
          ...input,
          access,
          allowNewAutomation: instructionChanged,
          instruction,
          restrictions,
        },
        needsClassification ? undefined : current
      )
    : null;
  const instructionVersion =
    action.instructionVersion + Number(instructionChanged);
  const titlePending = instructionChanged || action.titlePending;
  const specification = revision?.specification ?? current;
  if (
    enabled &&
    input.mcpAccess &&
    specification.automation &&
    !instructionChanged
  ) {
    await assertAutomationScope(
      specification.automation,
      input.mcpAccess,
      input.mailboxId
    );
  }
  const requiresAutomationAccess =
    !!specification.automation && (enabled || instructionChanged);
  const savesDraft =
    enabled &&
    specification.toolGrants.some(
      (grant) => grant.toolId === "mail.save_draft"
    );
  await db.transaction(async (tx) => {
    await tx
      .select({ id: mailbox.id })
      .from(mailbox)
      .where(eq(mailbox.id, input.mailboxId))
      .for("update");
    const authorized = await assertAgentMailboxAccess(
      { ...input, saveDraft: savesDraft || requiresAutomationAccess },
      tx
    );
    if (authorized.memberId !== action.memberId) {
      throw actionChanged();
    }
    assertQuickActionDraftAccess({ savesDraft, shared: authorized.shared });
    if (requiresAutomationAccess) {
      assertAutomationAccess(authorized);
    }
    if (revision) {
      await tx.insert(mailboxAgentRevision).values(revision);
    }
    const now = new Date();
    const [changed] = await tx
      .update(mailboxQuickAction)
      .set({
        activatedAt:
          enabled && (!action.enabled || needsRevision)
            ? now
            : action.activatedAt,
        activeRevisionId: revision?.id ?? action.activeRevisionId,
        enabled,
        instructionValidated:
          needsClassification ||
          (!instructionChanged && action.instructionValidated),
        instructionVersion,
        semanticRestriction: restrictions.semantic,
        titlePending: instructionChanged ? true : undefined,
        updatedAt: now,
        version: input.version + 1,
      })
      .where(
        and(actionScope(input), eq(mailboxQuickAction.version, input.version))
      )
      .returning({ id: mailboxQuickAction.id });
    if (changed === undefined) {
      throw actionChanged();
    }
  });
  return {
    titleWork:
      enabled && titlePending && (instructionChanged || !action.enabled)
        ? {
            actionId: action.id,
            instructionVersion,
            previousInstruction: instructionChanged
              ? current.sourceText
              : undefined,
          }
        : null,
  };
};

export const deleteMailAction = async (input: ActionVersion) => {
  const access = await assertAgentMailboxAccess(input);
  if (input.actionId === "reviewed") {
    await clearMailAgentSettings({ ...input, kind: "remove" });
    return;
  }
  await db.transaction(async (tx) => {
    await tx
      .select({ id: mailbox.id })
      .from(mailbox)
      .where(eq(mailbox.id, input.mailboxId))
      .for("update");
    const current = await assertAgentMailboxAccess(input, tx);
    if (current.memberId !== access.memberId) {
      throw actionChanged();
    }
    const [removed] = await tx
      .delete(mailboxQuickAction)
      .where(
        and(
          actionScope(input),
          eq(mailboxQuickAction.version, input.version),
          current.memberId === null
            ? isNull(mailboxQuickAction.memberId)
            : eq(mailboxQuickAction.memberId, current.memberId)
        )
      )
      .returning({ id: mailboxQuickAction.id });
    if (removed === undefined) {
      throw actionChanged();
    }
  });
};

export const retryMailActionRun = async (
  input: ActionInput<"retry"> & { mcpAccess?: McpAccess }
) => {
  const permissions = getActionPermissions(input.mcpAccess);
  const reviewed = input.actionId === "reviewed";
  if (!(reviewed ? permissions.canRetryReviewed : permissions.canRetry)) {
    throw new ORPCError("FORBIDDEN", {
      message: "This app does not have permission to run the saved action.",
    });
  }
  const authorized = await assertAgentMailboxAccess(input);
  const budget = await getMailAutomationAiBudgetStatus({
    organizationId: authorized.organizationId,
    userId: input.userId,
  });
  if (!budget.allowed) {
    throw new ORPCError("FORBIDDEN", { message: budget.message });
  }
  const run = await db.transaction(async (tx) => {
    const [lockedMailbox] = await tx
      .select({ provider: mailbox.provider, status: mailbox.status })
      .from(mailbox)
      .where(eq(mailbox.id, input.mailboxId))
      .for("update");
    let action: Pick<QuickAction, "activeRevisionId" | "enabled" | "version">;
    if (reviewed) {
      const [setting] = await tx
        .select()
        .from(mailboxPersonalAgentSetting)
        .where(
          and(
            eq(mailboxPersonalAgentSetting.mailboxId, input.mailboxId),
            eq(mailboxPersonalAgentSetting.userId, input.userId)
          )
        )
        .limit(1);
      if (!setting?.activeRevisionId) {
        throw actionChanged();
      }
      const access = await assertPersonalAgentSettingAccess(setting, tx);
      const [revision] = await tx
        .select()
        .from(mailboxAgentRevision)
        .where(revisionScope(input, setting.activeRevisionId))
        .limit(1);
      if (revision === undefined) {
        throw actionChanged();
      }
      const view = getAgentRevisionView(revision, {
        ...access,
        userId: input.userId,
      });
      if (!view.canActivate) {
        throw new ORPCError("BAD_REQUEST", {
          message: view.blockingReasons[0],
        });
      }
      action = {
        ...setting,
        activeRevisionId: setting.activeRevisionId,
        version: setting.activationVersion,
      };
    } else {
      const [found] = await tx
        .select({
          setting: mailboxQuickAction,
          specification: mailboxAgentRevision.specification,
        })
        .from(mailboxQuickAction)
        .innerJoin(
          mailboxAgentRevision,
          revisionScope(input, mailboxQuickAction.activeRevisionId)
        )
        .where(actionScope(input))
        .limit(1);
      if (found === undefined) {
        throw actionChanged();
      }
      const specification = actionSpecificationSchema.parse(
        found.specification
      );
      const mode = savedQuickMode(specification);
      const access = await assertPersonalAgentSettingAccess(
        found.setting,
        tx,
        mode !== "summarize"
      );
      assertQuickActionDraftAccess({
        savesDraft: mode === "draft",
        shared: access.shared,
      });
      if (typeof mode === "object") {
        assertAutomationAccess(access);
        if (input.mcpAccess) {
          await assertAutomationScope(mode, input.mcpAccess, input.mailboxId);
        }
      }
      action = found.setting;
    }
    const [queued] = await tx
      .update(mailboxAgentRun)
      .set({
        attempts: 0,
        errorMessage: null,
        finishedAt: null,
        leaseExpiresAt: null,
        leaseToken: null,
        status: "queued",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(mailboxAgentRun.id, input.runId),
          eq(mailboxAgentRun.mailboxId, input.mailboxId),
          eq(mailboxAgentRun.actorUserId, input.userId),
          reviewed
            ? isNull(mailboxAgentRun.actionId)
            : eq(mailboxAgentRun.actionId, input.actionId),
          eq(mailboxAgentRun.privateResult, true),
          eq(mailboxAgentRun.status, "needs_attention"),
          eq(mailboxAgentRun.revisionId, action.activeRevisionId),
          eq(mailboxAgentRun.settingVersion, action.version),
          sql`${mailboxAgentRun.messageId} is not null`,
          sql`not ${hasEffect}`,
          sql`${action.enabled}`
        )
      )
      .returning({
        id: mailboxAgentRun.id,
        threadId: mailboxAgentRun.threadId,
      });
    if (queued === undefined) {
      throw new ORPCError("CONFLICT", {
        message:
          "This run can no longer be retried. Open the conversation to review its result.",
      });
    }
    if (
      lockedMailbox?.provider === "gmail" &&
      lockedMailbox.status === "connected"
    ) {
      await enqueueMailDispatch(tx, {
        kind: "gmail",
        mailboxId: input.mailboxId,
        tasks: ["actions"],
      });
    }
    return queued;
  });
  await publishMailUpdate(
    {
      mailboxId: input.mailboxId,
      threadIds: [run.threadId],
      type: "details.changed",
    },
    { recipientUserIds: [input.userId] }
  );
  if (authorized.provider === "gmail") {
    await signalGmailMailbox({ kind: "actions", mailboxId: input.mailboxId });
  }
  return { runId: run.id };
};
