import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import { ORPCError } from "@orpc/server";
import {
  AI_MEMORY_CATEGORIES,
  AI_MEMORY_CONTENT_MAX_LENGTH,
  AI_MEMORY_REQUEST_MAX_LENGTH,
  AI_MEMORY_UPDATE_OPERATION_LIMIT,
  AI_MEMORY_USER_MESSAGE_MAX_LENGTH,
  classifyAiMemoryEditIntent,
  containsProhibitedMemorySecret,
  planAiMemoryDeletion,
  planAiMemoryUpdate,
} from "@quieter/ai/ai-memory";
import type {
  AiMemoryEditorMemory,
  AiMemoryObservation,
  AiMemoryUpdatePlan,
} from "@quieter/ai/ai-memory";
import type { AiUsageReport } from "@quieter/ai/chat-usage";
import { AUTO_LABEL_MODEL } from "@quieter/ai/classify-gmail-message";
import {
  isAiCreditAdmissionBusy,
  isTransientAiProviderError,
} from "@quieter/ai/errors";
import { resolveBackgroundModel } from "@quieter/ai/model-config";
import { reportAiUsage } from "@quieter/billing";
import { createMailboxAiBillingContext } from "@quieter/billing/ai-reservation";
import { getBillingCreditUsage } from "@quieter/billing/credits";
import { hasUserBillingFeature } from "@quieter/billing/entitlements";
import { db } from "@quieter/database/client";
import type { DatabaseExecutor } from "@quieter/database/client";
import {
  agentMailbox,
  mailboxPersonalContextOwner,
} from "@quieter/database/mailbox-ownership";
import { retryIdempotentDatabaseQuery } from "@quieter/database/retry";
import {
  aiMemory,
  aiMemoryChangeSet,
  aiMemoryMailboxState,
  aiMemoryScopeConfig,
  mailAutoLabelFeedback,
  mailbox,
  user as memoryUser,
  userAiContextEvent,
} from "@quieter/database/schema";
import type {
  AiMemoryCategory,
  AiMemoryChange,
  AiMemoryMetadata,
  AiMemorySnapshot,
  AiMemorySource,
  UserAiContextEventKind,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { reportError } from "@quieter/observability";
import { NoObjectGeneratedError, NoOutputGeneratedError } from "ai";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  getTableColumns,
  inArray,
  isNull,
  like,
  lt,
  ne,
  not,
  notInArray,
  ilike,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";

import { assertRateLimit } from "./abuse-protection";
import { assertCanUseAi } from "./ai-access";
import { serializeAiMemoryProvenance } from "./ai-memory-provenance";
import { backgroundFailureTags } from "./background-failure";
import { mailboxAutomationFilter } from "./mailbox/automation-scope";
import type { MailboxAutomationScope } from "./mailbox/automation-scope";
import { AI_MEMORY_EVENT_LEASE_MS } from "./mailbox/automation-timing";
import { assertAccessibleMailbox } from "./mailbox/service";

const MEMORY_EVENT_METADATA_STRING_LIMIT = 600;
const MEMORY_PLAN_INTERRUPTED = "The memory update was interrupted.";
const MEMORY_OUTPUT_ERROR = "The memory model returned an incomplete update.";
export const AI_MEMORY_LEARNING_PROMPT_MAX_LENGTH = 6000;
export const DEFAULT_AI_MEMORY_LEARNING_PROMPT = `Build a concise, useful understanding of the user from their own chat, writing, and mail activity. Learn their language, tone, vocabulary, greetings and sign-offs, relationships they describe, work and routines, reading interests, priorities, organization habits, and how preferences vary by recipient or context. Connect repeated labeling, reading, reply requests, and brief feedback into durable patterns. Distinguish dismissing from disliking, and deferring from ignoring. Keep uncertain evidence provisional, update contradictions, expire temporary context, and never retain raw correspondence or secrets.`;

export type AiMemoryEventMetadata = Record<
  string,
  string | number | boolean | null
>;
export {
  buildMailMemoryQuery,
  calculateAiMemorySalience,
  getAiMemoryRetirementReason,
  loadAiAgentContext,
  loadAiAgentMemoryCandidates,
  rankAiAgentMemoryCandidates,
  rankAiMemoryCandidates,
  serializeAiAgentContext,
} from "./ai-memory-context";
export type {
  AiAgentMemoryCandidates,
  AiAgentMemoryContext,
  AiMemoryDiagnostics,
  AiMemoryContextSelection,
  AiMemoryOverviewCursor,
  AiMemoryOverviewPage,
} from "./ai-memory-context";

type MemoryRow = Omit<typeof aiMemory.$inferSelect, "embedding" | "embeddedAt">;
const {
  embedding: _embedding,
  embeddedAt: _embeddedAt,
  ...memoryColumns
} = getTableColumns(aiMemory);

type UserMemoryOwner = {
  mailboxId: null;
  scope: "user";
  scopeKey: string;
  userId: string;
};

const userScope = (userId: string): UserMemoryOwner => ({
  mailboxId: null,
  scope: "user",
  scopeKey: `user:${userId}`,
  userId,
});

const toAiMemoryScopeConfig = (
  record: typeof aiMemoryScopeConfig.$inferSelect | undefined
) => ({
  activeLearningEnabled: record?.activeLearningEnabled ?? false,
  learningPrompt: record?.learningPrompt?.trim()
    ? record.learningPrompt.trim()
    : DEFAULT_AI_MEMORY_LEARNING_PROMPT,
  revision: record?.revision ?? 0,
  updatedAt: record?.updatedAt ?? null,
});

const loadAiMemoryScopeConfig = async (scope: UserMemoryOwner) => {
  const [record] = await db
    .select()
    .from(aiMemoryScopeConfig)
    .where(eq(aiMemoryScopeConfig.scopeKey, scope.scopeKey))
    .limit(1);
  return toAiMemoryScopeConfig(record);
};

const lockAiMemoryScope = async (
  executor: DatabaseExecutor,
  scope: UserMemoryOwner
) => {
  await executor
    .select({ id: memoryUser.id })
    .from(memoryUser)
    .where(eq(memoryUser.id, scope.userId))
    .for("update");
  const [config] = await executor
    .select()
    .from(aiMemoryScopeConfig)
    .where(eq(aiMemoryScopeConfig.scopeKey, scope.scopeKey))
    .for("update");
  return toAiMemoryScopeConfig(config);
};

const advanceAiMemoryScopeRevision = async (
  executor: DatabaseExecutor,
  scope: UserMemoryOwner
) => {
  const now = new Date();
  await executor
    .insert(aiMemoryScopeConfig)
    .values({
      ...scope,
      activeLearningEnabled: false,
      createdAt: now,
      id: randomUUID(),
      updatedAt: now,
    })
    .onConflictDoUpdate({
      set: {
        revision: sql`${aiMemoryScopeConfig.revision} + 1`,
        updatedAt: now,
      },
      target: aiMemoryScopeConfig.scopeKey,
    });
};

const discardPendingAiMemoryEvents = async (
  executor: DatabaseExecutor,
  scope: UserMemoryOwner
) => {
  const now = new Date();
  await executor
    .update(userAiContextEvent)
    .set({
      lastError: null,
      metadata: {},
      processingAt: null,
      skippedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(userAiContextEvent.userId, scope.userId),
        isNull(userAiContextEvent.mergedAt),
        isNull(userAiContextEvent.skippedAt)
      )
    );
};

const lockPersonalMemoryMailboxes = async (
  executor: DatabaseExecutor,
  scope: UserMemoryOwner,
  connectedOnly = false
) =>
  await executor
    .select({ id: mailbox.id })
    .from(mailbox)
    .where(
      and(
        eq(mailboxPersonalContextOwner, scope.userId),
        connectedOnly ? eq(mailbox.status, "connected") : undefined
      )
    )
    .orderBy(asc(mailbox.id))
    // Memory settings hold the user lock, while mailbox deletion locks the mailbox first.
    .for("update", { noWait: true })
    .catch((error: unknown) => {
      if (
        error instanceof Error &&
        error.cause instanceof Error &&
        "code" in error.cause &&
        error.cause.code === "55P03"
      ) {
        throw new ORPCError("CONFLICT", {
          cause: error,
          message: "Your inbox changed while updating memory. Try again.",
        });
      }
      throw error;
    });

export const queueAiMemoryMailboxBootstraps = async (
  executor: DatabaseExecutor,
  input: { mailboxIds: string[]; userId: string }
) => {
  if (input.mailboxIds.length === 0) {
    return;
  }
  const now = new Date();
  await executor
    .insert(aiMemoryMailboxState)
    .values(
      input.mailboxIds.map((mailboxId) => ({
        createdAt: now,
        mailboxId,
        updatedAt: now,
        userId: input.userId,
      }))
    )
    .onConflictDoUpdate({
      set: {
        createdAt: now,
        lastError: null,
        processingAt: null,
        receivedComplete: false,
        receivedCount: 0,
        receivedCursor: null,
        sentComplete: false,
        sentCount: 0,
        sentCursor: null,
        status: "pending",
        updatedAt: now,
        userId: input.userId,
      },
      setWhere: sql`${aiMemoryMailboxState.userId} is distinct from ${input.userId}`,
      target: aiMemoryMailboxState.mailboxId,
    });
};

const completeAiMemoryBootstrap = async (
  executor: DatabaseExecutor,
  scope: UserMemoryOwner
) => {
  const targets = await lockPersonalMemoryMailboxes(executor, scope);
  if (targets.length === 0) {
    return;
  }
  const now = new Date();
  await executor
    .insert(aiMemoryMailboxState)
    .values(
      targets.map(({ id }) => ({
        createdAt: now,
        mailboxId: id,
        receivedComplete: true,
        sentComplete: true,
        status: "completed" as const,
        updatedAt: now,
        userId: scope.userId,
      }))
    )
    .onConflictDoUpdate({
      set: {
        lastError: null,
        processingAt: null,
        receivedComplete: true,
        sentComplete: true,
        status: "completed",
        updatedAt: now,
        userId: scope.userId,
      },
      target: aiMemoryMailboxState.mailboxId,
    });
};

export const getPersonalAiMemoryScopeConfig = async (userId: string) =>
  await loadAiMemoryScopeConfig(userScope(userId));

export const updateAiMemoryScopeConfig = async ({
  activeLearningEnabled,
  learningPrompt,
  revision,
  userId,
}: {
  activeLearningEnabled: boolean;
  learningPrompt: string;
  revision: number;
  userId: string;
}) => {
  const scope = userScope(userId);
  const normalizedPrompt = learningPrompt
    .replaceAll(/\r\n?/gu, "\n")
    .replaceAll(/\n{4,}/gu, "\n\n\n")
    .trim()
    .slice(0, AI_MEMORY_LEARNING_PROMPT_MAX_LENGTH)
    .trimEnd();
  const now = new Date();
  const record = await db.transaction(async (tx) => {
    const previous = await lockAiMemoryScope(tx, scope);
    const [updated] =
      revision === 0
        ? await tx
            .insert(aiMemoryScopeConfig)
            .values({
              ...scope,
              activeLearningEnabled,
              createdAt: now,
              id: randomUUID(),
              learningPrompt: normalizedPrompt,
              updatedAt: now,
            })
            .onConflictDoNothing({ target: aiMemoryScopeConfig.scopeKey })
            .returning()
        : await tx
            .update(aiMemoryScopeConfig)
            .set({
              activeLearningEnabled,
              learningPrompt: normalizedPrompt,
              revision: sql`${aiMemoryScopeConfig.revision} + 1`,
              updatedAt: now,
            })
            .where(
              and(
                eq(aiMemoryScopeConfig.scopeKey, scope.scopeKey),
                eq(aiMemoryScopeConfig.revision, revision)
              )
            )
            .returning();
    if (updated === undefined) {
      throw new ORPCError("CONFLICT", {
        message:
          "Learning guidance changed elsewhere. Review the latest version.",
      });
    }
    if (!activeLearningEnabled) {
      await discardPendingAiMemoryEvents(tx, scope);
    } else if (!previous.activeLearningEnabled) {
      const targets = await lockPersonalMemoryMailboxes(tx, scope, true);
      await queueAiMemoryMailboxBootstraps(tx, {
        mailboxIds: targets.map(({ id }) => id),
        userId,
      });
    }
    return updated;
  });
  return toAiMemoryScopeConfig(record);
};

const toSnapshot = (record: MemoryRow): AiMemorySnapshot => ({
  confidence: record.confidence,
  content: record.content,
  expiresAt: record.expiresAt?.toISOString() ?? null,
  importance: record.importance,
  key: record.key,
  kind: record.kind,
  metadata: record.metadata,
  status: record.status,
  summary: record.summary,
  version: record.version,
});

const toEditorMemory = (record: MemoryRow): AiMemoryEditorMemory => ({
  agents: record.metadata.agents ?? ["all"],
  category: record.metadata.category ?? "preferences",
  confidence: record.confidence,
  content: record.content,
  correspondents: record.metadata.correspondents ?? [],
  expiresAt: record.expiresAt?.toISOString() ?? null,
  id: record.id,
  importance: record.importance,
  key: record.key,
  kind: record.kind,
  source: record.source,
  status: record.status,
  summary: record.summary,
  topics: record.metadata.topics ?? [],
});

const sanitizeMetadata = (
  metadata: AiMemoryEventMetadata
): AiMemoryEventMetadata => {
  const sanitized: AiMemoryEventMetadata = {};

  for (const [key, value] of Object.entries(metadata)) {
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (containsProhibitedMemorySecret(trimmed)) {
        continue;
      }
      const limits: Record<string, number> = {
        bodyText: 20_000,
        userMessage: AI_MEMORY_USER_MESSAGE_MAX_LENGTH,
      };
      sanitized[key] =
        trimmed === ""
          ? null
          : trimmed.slice(0, limits[key] ?? MEMORY_EVENT_METADATA_STRING_LIMIT);
    } else if (typeof value === "number") {
      if (Number.isFinite(value)) {
        sanitized[key] = value;
      }
    } else {
      sanitized[key] = value;
    }
  }

  return sanitized;
};

export const loadAiConfiguration = () => ({
  autoLabelModel: AUTO_LABEL_MODEL,
});

const listScopeMemories = async (userId: string) =>
  await db
    .select(memoryColumns)
    .from(aiMemory)
    .where(
      and(eq(aiMemory.scopeKey, `user:${userId}`), eq(aiMemory.userId, userId))
    )
    .orderBy(asc(aiMemory.id));

const listConsolidationMemories = async ({
  automatic = false,
  mailboxId,
  events,
  scope,
}: {
  automatic?: boolean;
  events: Pick<typeof userAiContextEvent.$inferSelect, "kind" | "metadata">[];
  mailboxId?: string;
  scope: UserMemoryOwner;
}) => {
  const text = events
    .flatMap(({ metadata }) => Object.values(metadata))
    .filter((value): value is string => typeof value === "string")
    .join(" ");
  const tokens = [
    ...new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)),
  ].slice(0, 80);
  const contacts = [
    ...new Set(
      text
        .toLowerCase()
        .match(/[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}/gu)
    ),
  ].slice(0, 30);
  let categories: AiMemoryCategory[] = [
    "identity",
    "relationships",
    "preferences",
    "work",
    "interests",
    "activity",
  ];
  if (
    events.some(
      ({ kind, metadata }) =>
        kind === "sent_message" ||
        metadata.observationKind === "sent_message" ||
        metadata.observationKind === "draft_message"
    )
  ) {
    categories = [
      "identity",
      "writing_style",
      "relationships",
      "preferences",
      "work",
    ];
  } else if (events.some(({ kind }) => kind === "auto_label_feedback")) {
    categories = ["labeling", "preferences", "activity"];
  }
  const document = sql`to_tsvector('simple', ${aiMemory.content} || ' ' || ${aiMemory.summary} || ' ' || ${aiMemory.key} || ' ' || coalesce(${aiMemory.metadata}->'topics', '[]'::jsonb)::text)`;
  const textQuery = sql`to_tsquery('simple', ${tokens.join(" | ") || "quieter_empty_observation"})`;
  const contactMatch =
    contacts.length === 0
      ? sql`false`
      : or(
          ...contacts.map(
            (contact) =>
              sql`${aiMemory.metadata} @> ${JSON.stringify({ correspondents: [contact] })}::text::jsonb`
          )
        );
  const usable = and(
    eq(aiMemory.scopeKey, scope.scopeKey),
    eq(aiMemory.userId, scope.userId),
    or(
      sql`${aiMemory.metadata}->>'sourceMailboxId' is null`,
      mailboxId === undefined
        ? undefined
        : eq(sql`${aiMemory.metadata}->>'sourceMailboxId'`, mailboxId)
    ),
    eq(aiMemory.status, "active"),
    or(isNull(aiMemory.expiresAt), gt(aiMemory.expiresAt, new Date()))
  );
  categories = [
    ...new Set([
      ...categories,
      "identity",
      "writing_style",
      "preferences",
    ] satisfies AiMemoryCategory[]),
  ];
  const categoryIds = sql`(select id from (
    select ${aiMemory.id} as id,
      row_number() over (
        partition by coalesce(${aiMemory.metadata}->>'category', 'preferences')
        order by ${aiMemory.importance} desc, ${aiMemory.lastConfirmedAt} desc, ${aiMemory.id}
      ) as position
    from ${aiMemory}
    where ${usable}
      and jsonb_array_length(coalesce(${aiMemory.metadata}->'correspondents', '[]'::jsonb)) = 0
      and coalesce(${aiMemory.metadata}->>'category', 'preferences') in (${sql.join(
        categories.map((category) => sql`${category}`),
        sql`, `
      )})
  ) balanced where position <= ${automatic ? 2 : 8})`;
  const [general, matchingText, matchingContacts] = await Promise.all([
    db
      .select(memoryColumns)
      .from(aiMemory)
      .where(and(usable, inArray(aiMemory.id, categoryIds)))
      .orderBy(asc(aiMemory.id)),
    db
      .select(memoryColumns)
      .from(aiMemory)
      .where(and(usable, sql`${document} @@ ${textQuery}`))
      .orderBy(
        desc(sql`ts_rank_cd(${document}, ${textQuery})`),
        asc(aiMemory.id)
      )
      .limit(automatic ? 8 : 32),
    db
      .select(memoryColumns)
      .from(aiMemory)
      .where(and(usable, contactMatch))
      .orderBy(desc(aiMemory.lastConfirmedAt), asc(aiMemory.id))
      .limit(automatic ? 8 : 32),
  ]);
  return [
    ...new Map(
      [...general, ...matchingContacts, ...matchingText].map((memory) => [
        memory.id,
        memory,
      ])
    ).values(),
  ];
};

const buildMemoryValues = ({
  operation,
  source,
  sourceMailboxId,
}: {
  operation: AiMemoryUpdatePlan["operations"][number];
  source: AiMemorySource;
  sourceMailboxId?: string;
}) => ({
  confidence: operation.confidence,
  content: operation.content ?? operation.summary,
  expiresAt: operation.expiresAt ? new Date(operation.expiresAt) : null,
  importance: operation.importance,
  key: operation.key,
  kind: operation.kind,
  metadata: {
    agents: operation.agents.length > 0 ? operation.agents : ["all"],
    category: operation.category ?? "preferences",
    correspondents: operation.correspondents ?? [],
    topics: operation.topics,
    ...(sourceMailboxId === undefined ? {} : { sourceMailboxId }),
  } satisfies AiMemoryMetadata,
  source,
  summary: operation.summary,
});

const getMemoryFeedbackMembers = (metadata: AiMemoryMetadata) => {
  if (metadata.feedbackMembers) {
    return metadata.feedbackMembers;
  }
  return typeof metadata.labelId === "string" &&
    "feedbackSource" in metadata &&
    (typeof metadata.feedbackSource === "string" ||
      metadata.feedbackSource === null)
    ? [{ labelId: metadata.labelId, source: metadata.feedbackSource }]
    : [];
};

const eraseAiMemoryRecords = async ({
  executor,
  memories,
  scope,
}: {
  executor: DatabaseExecutor;
  memories: MemoryRow[];
  scope: UserMemoryOwner;
}) => {
  if (memories.length === 0) {
    return;
  }
  const requestedFeedback = memories.flatMap(({ metadata }) => {
    const { sourceMailboxId } = metadata;
    return typeof sourceMailboxId === "string"
      ? getMemoryFeedbackMembers(metadata).map((member) => ({
          ...member,
          mailboxId: sourceMailboxId,
        }))
      : [];
  });
  const archived =
    requestedFeedback.length === 0
      ? []
      : await executor
          .select(memoryColumns)
          .from(aiMemory)
          .where(
            and(
              eq(aiMemory.scopeKey, scope.scopeKey),
              eq(aiMemory.userId, scope.userId),
              eq(aiMemory.status, "archived"),
              eq(aiMemory.kind, "learned"),
              eq(aiMemory.source, "feedback"),
              like(aiMemory.key, "feedback:auto_label:%"),
              eq(sql`${aiMemory.metadata}->>'category'`, "labeling")
            )
          );
  const erased = [
    ...new Map(
      [
        ...memories,
        ...archived.filter(({ metadata }) =>
          requestedFeedback.some(
            (member) =>
              member.mailboxId === metadata.sourceMailboxId &&
              getMemoryFeedbackMembers(metadata).some(
                (candidate) =>
                  candidate.labelId === member.labelId &&
                  candidate.source === member.source
              )
          )
        ),
      ].map((memory) => [memory.id, memory])
    ).values(),
  ];
  const ids = erased.map(({ id }) => id);
  const historyCondition = and(
    eq(aiMemoryChangeSet.userId, scope.userId),
    or(
      sql`exists (
      select 1 from jsonb_array_elements(${aiMemoryChangeSet.changes}) as change
      where change->>'memoryId' in (${sql.join(
        ids.map((id) => sql`${id}`),
        sql`, `
      )})
    )`,
      ...requestedFeedback.map((member) =>
        and(
          eq(aiMemoryChangeSet.source, "feedback"),
          eq(aiMemoryChangeSet.mailboxId, member.mailboxId),
          sql`exists (
            select 1
            from jsonb_array_elements(${aiMemoryChangeSet.changes}) as change,
              lateral (values (change->'before'), (change->'after')) as snapshots(snapshot)
            where snapshot->>'kind' = 'learned'
              and starts_with(snapshot->>'key', 'feedback:auto_label:')
              and snapshot->'metadata' @> ${JSON.stringify({
                category: "labeling",
                sourceMailboxId: member.mailboxId,
              } satisfies AiMemoryMetadata)}::text::jsonb
              and (
                snapshot->'metadata' @> ${JSON.stringify({
                  feedbackMembers: [
                    { labelId: member.labelId, source: member.source },
                  ],
                })}::text::jsonb
                or (
                  not (snapshot->'metadata' ? 'feedbackMembers')
                  and snapshot->'metadata' @> ${JSON.stringify({
                    feedbackSource: member.source,
                    labelId: member.labelId,
                  } satisfies AiMemoryMetadata)}::text::jsonb
                )
              )
          )`
        )
      )
    )
  );
  for (const member of requestedFeedback) {
    await executor
      .delete(mailAutoLabelFeedback)
      .where(
        and(
          eq(mailAutoLabelFeedback.createdByUserId, scope.userId),
          eq(mailAutoLabelFeedback.mailboxId, member.mailboxId),
          eq(mailAutoLabelFeedback.labelId, member.labelId),
          member.source === null
            ? isNull(mailAutoLabelFeedback.source)
            : eq(mailAutoLabelFeedback.source, member.source)
        )
      );
  }

  const history = await executor
    .select({ sourceEventId: aiMemoryChangeSet.sourceEventId })
    .from(aiMemoryChangeSet)
    .where(historyCondition);
  const sourceIds = [
    ...new Set(
      [
        ...erased.map(({ sourceReference }) => sourceReference),
        ...history.map(({ sourceEventId }) => sourceEventId),
      ].filter((id): id is string => id !== null)
    ),
  ];
  await executor.delete(aiMemoryChangeSet).where(historyCondition);
  if (sourceIds.length > 0) {
    await executor
      .update(userAiContextEvent)
      .set({
        lastError: null,
        metadata: {},
        processingAt: null,
        skippedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          inArray(userAiContextEvent.id, sourceIds),
          eq(userAiContextEvent.userId, scope.userId)
        )
      );
  }
  await discardPendingAiMemoryEvents(executor, scope);
  await completeAiMemoryBootstrap(executor, scope);
  await executor
    .delete(aiMemory)
    .where(
      and(
        eq(aiMemory.scopeKey, scope.scopeKey),
        eq(aiMemory.userId, scope.userId),
        inArray(aiMemory.id, ids)
      )
    );
};

class AiMemoryRecallRequiredError extends ORPCError<"CONFLICT", undefined> {
  readonly memories: MemoryRow[];

  constructor(memories: MemoryRow[]) {
    super("CONFLICT", {
      message: "Recall the existing concepts before updating memory.",
    });
    this.name = "AiMemoryRecallRequiredError";
    this.memories = memories;
  }
}

const applyAiMemoryPlanOnce = async ({
  actorUserId,
  allowDirectUserFactUpdates = false,
  beforeWrite,
  changeSetSource,
  executor,
  existingEditsOnly = false,
  expectedRevision,
  expectedVersions,
  plan,
  scope,
  source,
  sourceClaimedAt,
  sourceEventId,
  sourceEventIds,
  sourceEventMailboxId,
}: {
  actorUserId: string;
  allowDirectUserFactUpdates?: boolean;
  beforeWrite?: (tx: DatabaseExecutor) => Promise<void>;
  changeSetSource: "chat" | "feedback" | "settings" | "system";
  executor?: DatabaseExecutor;
  existingEditsOnly?: boolean;
  expectedRevision: number;
  expectedVersions?: ReadonlyMap<string, number>;
  plan: AiMemoryUpdatePlan;
  scope: UserMemoryOwner;
  source: AiMemorySource;
  sourceClaimedAt?: Date;
  sourceEventId?: string | null;
  sourceEventIds?: string[];
  sourceEventMailboxId?: string;
}) => {
  const mailboxKeyPrefix =
    sourceEventMailboxId === undefined
      ? null
      : `labeling:${createHash("sha256").update(sourceEventMailboxId).digest("hex")}:`;
  const operations = plan.operations
    .filter(
      (operation) => source === "explicit" || operation.category !== "labeling"
    )
    .map((operation) => {
      if (
        mailboxKeyPrefix === null ||
        operation.category !== "labeling" ||
        operation.action !== "add" ||
        operation.targetId !== null ||
        operation.key.startsWith(mailboxKeyPrefix)
      ) {
        return operation;
      }
      return {
        ...operation,
        key: `${mailboxKeyPrefix}${createHash("sha256").update(operation.key).digest("hex")}`,
      };
    });
  const appliedChangeSet = await (executor ?? db).transaction(async (tx) => {
    const config = await lockAiMemoryScope(tx, scope);
    await beforeWrite?.(tx);
    if (config.revision !== expectedRevision) {
      throw new ORPCError("CONFLICT", {
        message:
          "Memory changed while this update was being prepared. Try again.",
      });
    }
    if (sourceEventIds !== undefined && sourceEventIds.length > 0) {
      const claimedEvents = await tx
        .select({ id: userAiContextEvent.id })
        .from(userAiContextEvent)
        .where(
          and(
            inArray(userAiContextEvent.id, sourceEventIds),
            eq(userAiContextEvent.userId, actorUserId),
            eq(userAiContextEvent.mailboxId, sourceEventMailboxId ?? ""),
            sourceClaimedAt
              ? eq(userAiContextEvent.processingAt, sourceClaimedAt)
              : undefined,
            isNull(userAiContextEvent.mergedAt),
            isNull(userAiContextEvent.skippedAt)
          )
        )
        .for("update");
      if (claimedEvents.length !== sourceEventIds.length) {
        throw new ORPCError("CONFLICT", {
          message: "These observations were already processed or forgotten.",
        });
      }
      if (!config.activeLearningEnabled) {
        throw new ORPCError("CONFLICT", { message: "Learning is paused." });
      }
    }
    const targetIds = operations.flatMap(({ targetId }) =>
      targetId ? [targetId] : []
    );
    const keys = operations.map(({ key }) => key);
    const current =
      keys.length === 0
        ? []
        : await tx
            .select(memoryColumns)
            .from(aiMemory)
            .where(
              and(
                eq(aiMemory.scopeKey, scope.scopeKey),
                eq(aiMemory.userId, scope.userId),
                or(inArray(aiMemory.id, targetIds), inArray(aiMemory.key, keys))
              )
            );
    const recordsById = new Map(current.map((memory) => [memory.id, memory]));
    const recordsByKey = new Map(current.map((memory) => [memory.key, memory]));
    const changes: AiMemoryChange[] = [];
    const now = new Date();
    if (
      existingEditsOnly &&
      operations.some((operation) => {
        const target = operation.targetId
          ? recordsById.get(operation.targetId)
          : undefined;
        return (
          source !== "explicit" ||
          operation.action === "add" ||
          target?.status !== "active" ||
          target.version !== expectedVersions?.get(target.id) ||
          operation.key !== target.key ||
          operation.kind !== target.kind
        );
      })
    ) {
      throw new ORPCError("CONFLICT", {
        message: "The memory to correct was changed or forgotten.",
      });
    }
    if (
      operations.some(
        ({ targetId }) => targetId !== null && !recordsById.has(targetId)
      ) ||
      (expectedVersions !== undefined &&
        current.some(
          (record) =>
            record.version !== expectedVersions.get(record.id) &&
            operations.some((operation) =>
              operation.targetId
                ? operation.targetId === record.id
                : operation.key === record.key &&
                  (operation.action !== "add" ||
                    expectedVersions.has(record.id))
            )
        ))
    ) {
      throw new ORPCError("CONFLICT", {
        message:
          "AI memory changed while these observations were being consolidated.",
      });
    }

    const unseen = current.filter(
      (record) =>
        expectedVersions !== undefined &&
        !expectedVersions.has(record.id) &&
        (source === "explicit" || record.metadata.category !== "labeling") &&
        (source === "explicit" ||
          typeof record.metadata.sourceMailboxId !== "string" ||
          record.metadata.sourceMailboxId === sourceEventMailboxId) &&
        operations.some(
          (operation) =>
            operation.action === "add" &&
            operation.targetId === null &&
            operation.key === record.key &&
            JSON.stringify([
              operation.content,
              operation.kind,
              operation.category ?? "preferences",
              operation.correspondents ?? [],
            ]) !==
              JSON.stringify([
                record.content,
                record.kind,
                record.metadata.category ?? "preferences",
                record.metadata.correspondents ?? [],
              ])
        )
    );
    if (unseen.length > 0) {
      throw new AiMemoryRecallRequiredError(unseen);
    }

    const forgotten: MemoryRow[] = [];
    const seenTargets = new Set<string>();
    for (const operation of operations) {
      const target = operation.targetId
        ? recordsById.get(operation.targetId)
        : recordsByKey.get(operation.key);
      if (source !== "explicit" && target?.metadata.category === "labeling") {
        continue;
      }
      if (
        source !== "explicit" &&
        typeof target?.metadata.sourceMailboxId === "string" &&
        target.metadata.sourceMailboxId !== sourceEventMailboxId
      ) {
        continue;
      }
      const targetKey = target?.id ?? `new:${operation.key}`;
      if (seenTargets.has(targetKey)) {
        throw new ORPCError("CONFLICT", {
          message: "The memory update included conflicting changes. Try again.",
        });
      }
      seenTargets.add(targetKey);
      if (
        operation.action === "add" &&
        operation.targetId === null &&
        target !== undefined &&
        expectedVersions !== undefined &&
        !expectedVersions.has(target.id)
      ) {
        continue;
      }
      if (
        existingEditsOnly &&
        (target === undefined || target.status !== "active")
      ) {
        continue;
      }
      if (
        source !== "explicit" &&
        (operation.kind === "instruction" || target?.kind === "instruction")
      ) {
        continue;
      }

      if (
        target !== undefined &&
        source !== "explicit" &&
        JSON.stringify(target.metadata.correspondents ?? []) !==
          JSON.stringify(operation.correspondents ?? [])
      ) {
        continue;
      }
      if (
        target?.source === "explicit" &&
        source !== "explicit" &&
        !(
          allowDirectUserFactUpdates &&
          target.kind === "learned" &&
          operation.action === "update"
        )
      ) {
        continue;
      }
      if (operation.action === "archive" && source === "explicit") {
        if (target !== undefined) {
          forgotten.push(target);
          recordsById.delete(target.id);
          recordsByKey.delete(target.key);
        }
        continue;
      }
      if (operation.action === "archive") {
        if (target === undefined || target.status === "archived") {
          continue;
        }
        const [updated] = await tx
          .update(aiMemory)
          .set({
            archivedAt: now,
            status: "archived",
            updatedAt: now,
            version: sql`${aiMemory.version} + 1`,
          })
          .where(
            and(
              eq(aiMemory.id, target.id),
              eq(aiMemory.version, target.version)
            )
          )
          .returning();
        if (updated === undefined) {
          throw new ORPCError("CONFLICT", {
            message: "AI memory changed while the update was being applied.",
          });
        }
        changes.push({
          after: toSnapshot(updated),
          before: toSnapshot(target),
          memoryId: updated.id,
          operation: "archive",
        });
        recordsById.set(updated.id, updated);
        recordsByKey.set(updated.key, updated);
        continue;
      }

      const values = buildMemoryValues({
        operation,
        source: target?.source === "explicit" ? "explicit" : source,
        sourceMailboxId:
          operation.category === "labeling" ? sourceEventMailboxId : undefined,
      });
      if (target) {
        const [updated] = await tx
          .update(aiMemory)
          .set({
            ...values,
            archivedAt: null,
            lastConfirmedAt: now,
            metadata: { ...target.metadata, ...values.metadata },
            reinforcementCount: sql`${aiMemory.reinforcementCount} + 1`,
            sourceReference: sourceEventId ?? target.sourceReference,
            status: "active",
            updatedAt: now,
            version: sql`${aiMemory.version} + 1`,
          })
          .where(
            and(
              eq(aiMemory.id, target.id),
              eq(aiMemory.version, target.version)
            )
          )
          .returning();
        if (updated === undefined) {
          throw new ORPCError("CONFLICT", {
            message: "AI memory changed while the update was being applied.",
          });
        }
        changes.push({
          after: toSnapshot(updated),
          before: toSnapshot(target),
          memoryId: updated.id,
          operation: target.status === "archived" ? "restore" : "update",
        });
        recordsById.set(updated.id, updated);
        recordsByKey.set(updated.key, updated);
      } else {
        const [inserted] = await tx
          .insert(aiMemory)
          .values({
            ...values,
            ...scope,
            createdAt: now,
            id: randomUUID(),
            lastConfirmedAt: now,
            sourceReference: sourceEventId ?? null,
            updatedAt: now,
          })
          .returning();
        if (inserted === undefined) {
          throw new Error("Could not create AI memory.");
        }
        changes.push({
          after: toSnapshot(inserted),
          before: null,
          memoryId: inserted.id,
          operation: "add",
        });
        recordsById.set(inserted.id, inserted);
        recordsByKey.set(inserted.key, inserted);
      }
    }

    if (forgotten.length > 0) {
      await eraseAiMemoryRecords({ executor: tx, memories: forgotten, scope });
    }
    if (source === "explicit" && (changes.length > 0 || forgotten.length > 0)) {
      await advanceAiMemoryScopeRevision(tx, scope);
    }
    const [insertedChangeSet] = await tx
      .insert(aiMemoryChangeSet)
      .values({
        changes,
        createdAt: now,
        id: randomUUID(),
        mailboxId: scope.mailboxId,
        request: null,
        source: changeSetSource,
        sourceEventId: sourceEventId ?? null,
        status:
          changes.length > 0 || forgotten.length > 0 ? "applied" : "no_change",
        summary:
          forgotten.length > 0 ? "Forgot the requested memory." : plan.summary,
        updatedAt: now,
        userId: actorUserId,
      })
      .returning();

    if (insertedChangeSet === undefined) {
      throw new Error("Could not record the AI memory change.");
    }

    if (sourceEventIds !== undefined && sourceEventIds.length > 0) {
      await tx
        .update(userAiContextEvent)
        .set({
          lastError: null,
          mergedAt: now,
          metadata: {},
          processingAt: null,
          updatedAt: now,
        })
        .where(
          and(
            inArray(userAiContextEvent.id, sourceEventIds),
            sourceClaimedAt
              ? eq(userAiContextEvent.processingAt, sourceClaimedAt)
              : undefined,
            isNull(userAiContextEvent.mergedAt),
            isNull(userAiContextEvent.skippedAt)
          )
        );
    }

    return { changeSet: insertedChangeSet, changes };
  });
  return appliedChangeSet.changeSet;
};

const applyAiMemoryPlan = async (
  input: Parameters<typeof applyAiMemoryPlanOnce>[0] & {
    maxReplans?: number;
    recallAndReplan?: (memories: MemoryRow[]) => Promise<{
      expectedVersions: ReadonlyMap<string, number>;
      plan: AiMemoryUpdatePlan;
      sourceClaimedAt?: Date;
    }>;
  }
) => {
  const prepared = { ...input };
  for (let attempt = 0; ; attempt += 1) {
    try {
      const changeSet = await applyAiMemoryPlanOnce(prepared);
      return { ...changeSet, answer: prepared.plan.answer };
    } catch (error) {
      if (
        !(error instanceof AiMemoryRecallRequiredError) ||
        !input.recallAndReplan ||
        attempt >= (input.maxReplans ?? 2)
      ) {
        throw error;
      }
      Object.assign(prepared, await input.recallAndReplan(error.memories));
    }
  }
};

const createUsageCollector = () => {
  let collected: AiUsageReport | undefined;
  return {
    collect: (usage: AiUsageReport) => {
      collected =
        collected === undefined
          ? usage
          : {
              cacheWriteTokens:
                collected.cacheWriteTokens + usage.cacheWriteTokens,
              cachedTokens: collected.cachedTokens + usage.cachedTokens,
              completionTokens:
                collected.completionTokens + usage.completionTokens,
              costUsd:
                collected.costUsd === undefined || usage.costUsd === undefined
                  ? undefined
                  : collected.costUsd + usage.costUsd,
              promptTokens: collected.promptTokens + usage.promptTokens,
            };
    },
    usage: () => collected,
  };
};

const reportMemoryUsage = async ({
  externalId,
  mailboxId,
  usage,
  userId,
}: {
  externalId: string;
  mailboxId?: string | null;
  usage: AiUsageReport | undefined;
  userId: string;
}) => {
  if (usage === undefined) {
    return;
  }
  try {
    await reportAiUsage({
      completionTokens: usage.completionTokens,
      costUsd: usage.costUsd,
      externalId,
      ...(mailboxId ? { mailboxId } : {}),
      model: resolveBackgroundModel(),
      promptTokens: usage.promptTokens,
      promptTokensDetails: {
        cacheWriteTokens: usage.cacheWriteTokens,
        cachedTokens: usage.cachedTokens,
      },
      usageKind: "aiMemory",
      userId,
    });
  } catch (error: unknown) {
    reportError(error, { operation: "ai-memory:report-usage" });
  }
};

const planRequestedAiMemoryUpdate = async ({
  allowMutations,
  billingOrganizationId,
  mailboxId,
  mode,
  signal,
  recalledMemories = [],
  request,
  scope,
  userId,
  userMessage,
}: {
  allowMutations: boolean;
  billingOrganizationId: string | null;
  mailboxId: string;
  mode: "request" | "remember";
  signal?: AbortSignal;
  recalledMemories?: MemoryRow[];
  request: string;
  scope: UserMemoryOwner;
  userId: string;
  userMessage?: string | null;
}): Promise<{
  expectedRevision: number;
  expectedVersions: ReadonlyMap<string, number>;
  plan: AiMemoryUpdatePlan;
  recallAndReplan: (memories: MemoryRow[]) => Promise<{
    expectedVersions: ReadonlyMap<string, number>;
    plan: AiMemoryUpdatePlan;
  }>;
  scope: UserMemoryOwner;
}> => {
  await assertCanUseAi({
    organizationId: billingOrganizationId,
    userId,
  });
  const config = await loadAiMemoryScopeConfig(scope);
  const current =
    mode === "remember"
      ? await listConsolidationMemories({
          events: [
            {
              kind: "explicit_preference",
              metadata: { userMessage: userMessage ?? request },
            },
          ],
          mailboxId,
          scope,
        })
      : await listScopeMemories(scope.userId);
  for (const memory of recalledMemories) {
    const index = current.findIndex(({ id }) => id === memory.id);
    if (index === -1) {
      current.push(memory);
    } else {
      current[index] = memory;
    }
  }
  const plans: AiMemoryUpdatePlan[] = [];
  const requestId = randomUUID();
  const pageSize =
    mode === "remember"
      ? Math.max(1, current.length)
      : AI_MEMORY_UPDATE_OPERATION_LIMIT;
  for (
    let offset = 0;
    offset < Math.max(1, current.length);
    offset += pageSize
  ) {
    if (offset > 0) {
      await assertCanUseAi({
        organizationId: billingOrganizationId,
        userId,
      });
    }
    signal?.throwIfAborted();
    const usage = createUsageCollector();
    try {
      plans.push(
        await planAiMemoryUpdate({
          billing: await createMailboxAiBillingContext({
            externalId: `ai-memory-request:${requestId}:${offset}`,
            mailboxId,
            usageKind: "aiMemory",
            userId,
          }),
          currentMemories: current
            .slice(offset, offset + pageSize)
            .map(toEditorMemory),
          existingEditsOnly: offset > 0,
          learningGuidance: allowMutations
            ? config.learningPrompt
            : `${config.learningPrompt}\n\nThis interaction is read-only. Answer the question and return zero operations.`,

          onUsage: usage.collect,
          request,
          signal,
          source: "explicit",
          userMessage: userMessage ?? request,
        })
      );
    } finally {
      await reportMemoryUsage({
        externalId: `ai-memory-request:${requestId}:${offset}`,
        mailboxId,
        usage: usage.usage(),
        userId,
      });
    }
  }
  const plan: AiMemoryUpdatePlan = {
    answer: plans.map(({ answer }) => answer).join("\n\n"),
    operations: allowMutations
      ? plans.flatMap(({ operations }) => operations)
      : [],
    summary: plans[0]?.summary ?? "Reviewed personal knowledge.",
  };
  return {
    expectedRevision: config.revision,
    expectedVersions: new Map(current.map(({ id, version }) => [id, version])),
    plan,
    recallAndReplan: async (memories) => {
      recalledMemories.push(...memories);
      const next = await planRequestedAiMemoryUpdate({
        allowMutations,
        billingOrganizationId,
        mailboxId,
        mode,
        recalledMemories,
        request,
        scope,
        signal,
        userId,
        userMessage,
      });
      if (next.expectedRevision !== config.revision) {
        throw new ORPCError("CONFLICT", {
          message:
            "Memory changed while this update was being prepared. Try again.",
        });
      }
      return next;
    },
    scope,
  };
};

const allowsPersonalLearning = async (
  selected: Pick<typeof mailbox.$inferSelect, "id" | "provider">
) => {
  if (selected.provider === "gmail") {
    return true;
  }
  const [eligible] = await db
    .select({ id: mailbox.id })
    .from(mailbox)
    .where(and(eq(mailbox.id, selected.id), not(agentMailbox)))
    .limit(1);
  return eligible !== undefined;
};

export const requestAiMemoryUpdate = async ({
  allowMutations = true,
  changeSetSource = "settings",
  mailboxId,
  mode = "request",
  request,
  userId,
  userMessage,
}: {
  allowMutations?: boolean;
  changeSetSource?: "chat" | "settings";
  mailboxId: string;
  mode?: "request" | "remember";
  request: string;
  userId: string;
  /** The acting user's verbatim message, when the caller has one. */
  userMessage?: string | null;
}) => {
  const normalizedRequest = request
    .trim()
    .slice(0, AI_MEMORY_REQUEST_MAX_LENGTH);
  if (!normalizedRequest) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Ask a question or describe what should change.",
    });
  }
  const billingMailbox = await assertAccessibleMailbox({ mailboxId, userId });
  if (
    changeSetSource === "chat" &&
    !(await allowsPersonalLearning(billingMailbox))
  ) {
    throw new ORPCError("FORBIDDEN", {
      message: "Personal memory is unavailable in agent inboxes.",
    });
  }
  const prepared = await planRequestedAiMemoryUpdate({
    allowMutations,
    billingOrganizationId: billingMailbox.organizationId,
    mailboxId,
    mode,
    request: normalizedRequest,
    scope: userScope(userId),
    userId,
    userMessage,
  });
  const changeSet = await applyAiMemoryPlan({
    ...prepared,
    actorUserId: userId,
    changeSetSource,
    source: "explicit",
  });
  return changeSet;
};

export const recordAiMemoryEvent = async (input: {
  eventKey?: string;
  kind: UserAiContextEventKind;
  mailboxId: string;
  metadata: AiMemoryEventMetadata;
  userId: string;
}) => {
  await assertAccessibleMailbox({
    mailboxId: input.mailboxId,
    userId: input.userId,
  });
  return await db.transaction(async (tx) => {
    const scope = userScope(input.userId);
    await tx
      .select({ id: memoryUser.id })
      .from(memoryUser)
      .where(eq(memoryUser.id, input.userId))
      .for("no key update");
    const [config] = await tx
      .select({
        activeLearningEnabled: aiMemoryScopeConfig.activeLearningEnabled,
      })
      .from(aiMemoryScopeConfig)
      .where(eq(aiMemoryScopeConfig.scopeKey, scope.scopeKey))
      .for("share");
    if (!config?.activeLearningEnabled) {
      return null;
    }
    if (input.metadata.source === "bootstrap") {
      const [bootstrap] = await tx
        .select({
          processingAt: aiMemoryMailboxState.processingAt,
          status: aiMemoryMailboxState.status,
          userId: aiMemoryMailboxState.userId,
        })
        .from(aiMemoryMailboxState)
        .where(eq(aiMemoryMailboxState.mailboxId, input.mailboxId))
        .for("share");
      if (
        bootstrap === undefined ||
        bootstrap.userId !== input.userId ||
        bootstrap.status !== "processing" ||
        bootstrap.processingAt?.toISOString() !== input.metadata.bootstrapLease
      ) {
        return null;
      }
    }
    const [selectedMailbox] = await tx
      .select({ organizationId: mailbox.organizationId })
      .from(mailbox)
      .where(and(eq(mailbox.id, input.mailboxId), not(agentMailbox)))
      .limit(1);
    if (
      selectedMailbox === undefined ||
      selectedMailbox.organizationId === null
    ) {
      return null;
    }
    const now = new Date();
    const [event] = await tx
      .insert(userAiContextEvent)
      .values({
        createdAt: now,
        id: input.eventKey
          ? createHash("sha256")
              .update(
                JSON.stringify([
                  input.userId,
                  input.mailboxId,
                  input.kind,
                  input.eventKey,
                ])
              )
              .digest("hex")
          : randomUUID(),
        kind: input.kind,
        mailboxId: input.mailboxId,
        metadata: { ...sanitizeMetadata(input.metadata), memoryScope: "user" },
        organizationId: selectedMailbox.organizationId,
        updatedAt: now,
        userId: input.userId,
      })
      .onConflictDoNothing({ target: userAiContextEvent.id })
      .returning({ id: userAiContextEvent.id });
    return event ?? null;
  });
};

export const learnAiMemoryFromFeedback = async (input: {
  eventKey?: string;
  kind: UserAiContextEventKind;
  mailboxId: string;
  metadata: AiMemoryEventMetadata;
  userId: string;
}) => {
  const event = await recordAiMemoryEvent({
    ...input,
    metadata: { ...input.metadata, memoryScope: "user" },
  });
  return event === null
    ? { status: "skipped" as const }
    : { eventId: event.id, status: "recorded" as const };
};

const canRunMemoryModel = async (input: {
  organizationId: string | null;
  userId: string;
}) => {
  if (input.organizationId === null) {
    return false;
  }
  const entitlement = await hasUserBillingFeature({
    feature: "aiChat",
    organizationId: input.organizationId,
    userId: input.userId,
  });
  if (!entitlement.hasAccess) {
    return false;
  }
  if (entitlement.hasUnlimitedAccess || !entitlement.account) {
    return true;
  }
  const usage = await getBillingCreditUsage(entitlement.account);
  return usage.costMicroCents < usage.creditAmountMicroCents;
};

const forgetSensitiveAiMemory = async (input: {
  beforeWrite?: (tx: DatabaseExecutor) => Promise<void>;
  signal?: AbortSignal;
  mailboxId: string;
  messageId: string;
  text: string;
  userId: string;
}) => {
  const scope = userScope(input.userId);
  const billingMailbox = await assertAccessibleMailbox(input);
  const current = await listScopeMemories(input.userId);
  const targetIds: string[] = [];
  for (let offset = 0; offset < current.length; offset += 100) {
    input.signal?.throwIfAborted();
    if (
      !(await canRunMemoryModel({
        organizationId: billingMailbox.organizationId,
        userId: input.userId,
      }))
    ) {
      throw new ORPCError("FORBIDDEN", {
        message:
          "Nothing was forgotten because the full memory scan requires available usage balance.",
      });
    }
    const usage = createUsageCollector();
    try {
      targetIds.push(
        ...(await planAiMemoryDeletion({
          billing: await createMailboxAiBillingContext({
            externalId: `ai-memory-chat-forget:${input.messageId}:${offset}`,
            mailboxId: input.mailboxId,
            usageKind: "aiMemory",
            userId: input.userId,
          }),
          currentMemories: current
            .slice(offset, offset + 100)
            .map(toEditorMemory),
          onUsage: usage.collect,
          signal: input.signal,
          userMessage: input.text,
        }))
      );
    } finally {
      await reportMemoryUsage({
        externalId: `ai-memory-chat-forget:${input.messageId}:${offset}`,
        mailboxId: input.mailboxId,
        usage: usage.usage(),
        userId: input.userId,
      });
    }
  }
  const selectedIds = new Set(targetIds);
  const targets = current.filter(({ id }) => selectedIds.has(id));
  if (targets.length === 0) {
    return { status: "skipped" as const };
  }
  await db.transaction(async (tx) => {
    await lockAiMemoryScope(tx, scope);
    await input.beforeWrite?.(tx);
    const locked = await tx
      .select(memoryColumns)
      .from(aiMemory)
      .where(
        and(
          eq(aiMemory.userId, input.userId),
          eq(aiMemory.scopeKey, scope.scopeKey),
          eq(aiMemory.userId, scope.userId),
          inArray(
            aiMemory.id,
            targets.map(({ id }) => id)
          )
        )
      )
      .for("update");
    if (
      locked.length !== targets.length ||
      locked.some(
        (memory) =>
          memory.version !== targets.find(({ id }) => id === memory.id)?.version
      )
    ) {
      throw new ORPCError("CONFLICT", {
        message: "The memory to forget was changed or already forgotten.",
      });
    }
    await eraseAiMemoryRecords({ executor: tx, memories: locked, scope });
    await advanceAiMemoryScopeRevision(tx, scope);
  });
  return { status: "refreshed" as const };
};

const planExistingAiMemoryFromChatMessage = async (input: {
  signal?: AbortSignal;
  mailboxId: string;
  messageId: string;
  scope: UserMemoryOwner;
  text: string;
  userId: string;
}) => {
  const { scope } = input;
  const config = await loadAiMemoryScopeConfig(scope);
  const current = await db
    .select(memoryColumns)
    .from(aiMemory)
    .where(
      and(
        eq(aiMemory.scopeKey, scope.scopeKey),
        eq(aiMemory.userId, scope.userId),
        eq(aiMemory.status, "active"),
        or(isNull(aiMemory.expiresAt), gt(aiMemory.expiresAt, new Date()))
      )
    )
    .orderBy(desc(aiMemory.updatedAt));
  if (current.length === 0) {
    return null;
  }
  const billingMailbox = await assertAccessibleMailbox({
    mailboxId: input.mailboxId,
    userId: input.userId,
  });
  const operations: AiMemoryUpdatePlan["operations"] = [];
  for (
    let offset = 0;
    offset < current.length;
    offset += AI_MEMORY_UPDATE_OPERATION_LIMIT
  ) {
    if (
      !(await canRunMemoryModel({
        organizationId: billingMailbox.organizationId,
        userId: input.userId,
      }))
    ) {
      throw new ORPCError("FORBIDDEN", {
        message:
          "Nothing changed because the full memory update requires available usage balance.",
      });
    }
    input.signal?.throwIfAborted();
    const batch = current.slice(
      offset,
      offset + AI_MEMORY_UPDATE_OPERATION_LIMIT
    );
    const usage = createUsageCollector();
    try {
      const plan = await planAiMemoryUpdate({
        billing: await createMailboxAiBillingContext({
          externalId: `ai-memory-chat-edit:${input.messageId}:${offset}`,
          mailboxId: input.mailboxId,
          usageKind: "aiMemory",
          userId: input.userId,
        }),
        currentMemories: batch.map(toEditorMemory),
        existingEditsOnly: true,

        onUsage: usage.collect,
        request:
          "Apply only an explicit correction or forgetting request for the user's existing memories.",
        signal: input.signal,
        source: "explicit",
        userMessage: input.text.slice(0, AI_MEMORY_USER_MESSAGE_MAX_LENGTH),
      });
      operations.push(...plan.operations);
    } finally {
      await reportMemoryUsage({
        externalId: `ai-memory-chat-edit:${input.messageId}:${offset}`,
        mailboxId: input.mailboxId,
        usage: usage.usage(),
        userId: input.userId,
      });
    }
  }
  if (operations.length === 0) {
    return null;
  }
  return {
    expectedRevision: config.revision,
    expectedVersions: new Map(current.map(({ id, version }) => [id, version])),
    plan: {
      answer: "Updated the requested knowledge.",
      operations,
      summary: "Updated existing knowledge from an explicit chat request.",
    } satisfies AiMemoryUpdatePlan,
    scope,
  };
};

export const captureChatMemoryEvidence = async (input: {
  bodyText: string;
  mailboxId: string;
  messageId: string;
  deferBackgroundTask?: (task: () => Promise<unknown>) => void;
  userId: string;
}) => {
  const text = input.bodyText.trim();
  if (!text || containsProhibitedMemorySecret(text)) {
    return { status: "skipped" as const };
  }
  const config = await getPersonalAiMemoryScopeConfig(input.userId);
  if (config.activeLearningEnabled) {
    const result = await learnAiMemoryFromFeedback({
      eventKey: input.messageId,
      kind: "chat_discovery",
      mailboxId: input.mailboxId,
      metadata: {
        ambient: true,
        userMessage: text.slice(0, AI_MEMORY_USER_MESSAGE_MAX_LENGTH),
      },
      userId: input.userId,
    });
    if (
      result.status === "recorded" &&
      input.deferBackgroundTask !== undefined
    ) {
      input.deferBackgroundTask(async () => {
        try {
          // oxlint-disable-next-line eslint/no-use-before-define
          await refreshAiMemoryFromEvent({ eventId: result.eventId });
        } catch (error) {
          if (!(error instanceof ORPCError) || error.status >= 500) {
            reportError(error, { operation: "chat:learn-personal-context" });
          }
        }
      });
    }
    return { status: result.status };
  }

  return { status: "skipped" as const };
};

export const learnAiMemoryFromChatMessage = async (
  input: Parameters<typeof captureChatMemoryEvidence>[0] & {
    beforeWrite?: (tx: DatabaseExecutor) => Promise<void>;
    signal?: AbortSignal;
  }
) => {
  const text = input.bodyText.trim();
  const command = /^\/(?<action>remember|forget|memory)(?:\s+|$)/iu.exec(text);
  const request =
    command === null ? text : text.slice(command[0].length).trim();
  const action = command?.groups?.action?.toLowerCase();
  const mayChangeMemory =
    action !== undefined ||
    /^(?:please\s+)?(?:remember that\b|forget (?:my|your memory|what you know)\b|correct your memory\b|update (?:your memory|what you know)\b|from now on always\b)/iu.test(
      text
    );
  if (!mayChangeMemory || !request) {
    return { explicit: false, status: "skipped" as const };
  }
  input.signal?.throwIfAborted();
  const accessibleMailbox = await assertAccessibleMailbox({
    mailboxId: input.mailboxId,
    userId: input.userId,
  });
  if (!(await allowsPersonalLearning(accessibleMailbox))) {
    return { explicit: command !== null, status: "skipped" as const };
  }
  const sensitive = containsProhibitedMemorySecret(text);
  let editIntent: Awaited<ReturnType<typeof classifyAiMemoryEditIntent>>;
  if (action === "remember") {
    editIntent = sensitive ? "none" : "add";
  } else if (action === "forget") {
    editIntent = sensitive ? "forget_sensitive" : "edit";
  } else if (sensitive) {
    editIntent = "forget_sensitive";
  } else {
    const usage = createUsageCollector();
    try {
      editIntent = await classifyAiMemoryEditIntent({
        billing: await createMailboxAiBillingContext({
          externalId: `ai-memory-chat-edit-intent:${input.messageId}`,
          mailboxId: input.mailboxId,
          usageKind: "aiMemory",
          userId: input.userId,
        }),
        onUsage: usage.collect,
        signal: input.signal,
        userMessage: request,
      });
    } finally {
      await reportMemoryUsage({
        externalId: `ai-memory-chat-edit-intent:${input.messageId}`,
        mailboxId: input.mailboxId,
        usage: usage.usage(),
        userId: input.userId,
      });
    }
  }
  if (editIntent === "forget_sensitive") {
    const result = await forgetSensitiveAiMemory({
      beforeWrite: input.beforeWrite,
      mailboxId: input.mailboxId,
      messageId: input.messageId,
      signal: input.signal,
      text: action === "forget" ? `Forget ${request}` : request,
      userId: input.userId,
    });
    return { ...result, explicit: true };
  }
  if (editIntent === "none") {
    return { explicit: command !== null, status: "skipped" as const };
  }
  const scope = userScope(input.userId);
  const prepared =
    editIntent === "add"
      ? await planRequestedAiMemoryUpdate({
          allowMutations: true,
          billingOrganizationId: accessibleMailbox.organizationId,
          mailboxId: input.mailboxId,
          mode: "remember",
          request:
            "Remember the information the user explicitly asks to save about themselves and their preferences.",
          scope,
          signal: input.signal,
          userId: input.userId,
          userMessage: action === "remember" ? `Remember ${request}` : request,
        })
      : await planExistingAiMemoryFromChatMessage({
          mailboxId: input.mailboxId,
          messageId: input.messageId,
          scope,
          signal: input.signal,
          text: action === "forget" ? `Forget ${request}` : request,
          userId: input.userId,
        });
  if (prepared === null || prepared.plan.operations.length === 0) {
    return { explicit: true, status: "skipped" as const };
  }
  const change = await applyAiMemoryPlan({
    ...prepared,
    actorUserId: input.userId,
    beforeWrite: input.beforeWrite,
    changeSetSource: "chat",
    existingEditsOnly: editIntent !== "add",
    source: "explicit",
  });
  return {
    explicit: true,
    status:
      change.status === "applied"
        ? ("refreshed" as const)
        : ("skipped" as const),
  };
};

const resolveMemorySource = (
  kind: UserAiContextEventKind
): "explicit" | "feedback" | "inferred" => {
  if (kind === "explicit_preference") {
    return "explicit";
  }
  if (kind === "auto_label_feedback" || kind === "useful_detail_feedback") {
    return "feedback";
  }
  return "inferred";
};

const resolveChangeSetSource = (
  kind: UserAiContextEventKind
): "chat" | "feedback" | "system" => {
  const memorySource = resolveMemorySource(kind);
  if (memorySource === "explicit") {
    return "chat";
  }
  if (memorySource === "feedback") {
    return "feedback";
  }
  return "system";
};

export const refreshAiMemoryFromEvent = async ({
  eventId,
}: {
  eventId: string;
}) => {
  const [candidate] = await db
    .select()
    .from(userAiContextEvent)
    .where(eq(userAiContextEvent.id, eventId))
    .limit(1);
  if (
    candidate === undefined ||
    candidate.metadata.memoryScope !== "user" ||
    candidate.mergedAt !== null ||
    candidate.skippedAt !== null
  ) {
    return { status: "skipped" as const };
  }
  if (candidate.kind === "auto_label_feedback") {
    await db
      .update(userAiContextEvent)
      .set({
        lastError: null,
        metadata: {},
        processingAt: null,
        skippedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(userAiContextEvent.id, candidate.id),
          isNull(userAiContextEvent.mergedAt),
          isNull(userAiContextEvent.skippedAt),
          or(
            isNull(userAiContextEvent.processingAt),
            lt(
              userAiContextEvent.processingAt,
              new Date(Date.now() - AI_MEMORY_EVENT_LEASE_MS)
            )
          )
        )
      );
    return { status: "skipped" as const };
  }
  let claimedAt = new Date();
  const [event] = await db
    .update(userAiContextEvent)
    .set({ processingAt: claimedAt, updatedAt: claimedAt })
    .where(
      and(
        eq(userAiContextEvent.id, candidate.id),
        isNull(userAiContextEvent.mergedAt),
        isNull(userAiContextEvent.skippedAt),
        or(
          isNull(userAiContextEvent.processingAt),
          lt(
            userAiContextEvent.processingAt,
            new Date(claimedAt.getTime() - AI_MEMORY_EVENT_LEASE_MS)
          )
        )
      )
    )
    .returning();
  if (event === undefined) {
    return { status: "skipped" as const };
  }

  const [existingChangeSet] = await db
    .select({ id: aiMemoryChangeSet.id })
    .from(aiMemoryChangeSet)
    .where(eq(aiMemoryChangeSet.sourceEventId, event.id))
    .limit(1);
  if (existingChangeSet !== undefined) {
    await db
      .update(userAiContextEvent)
      .set({
        lastError: null,
        mergedAt: new Date(),
        metadata: {},
        processingAt: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(userAiContextEvent.id, event.id),
          eq(userAiContextEvent.processingAt, claimedAt),
          isNull(userAiContextEvent.mergedAt),
          isNull(userAiContextEvent.skippedAt)
        )
      );
    return { status: "refreshed" as const };
  }

  if (
    !(await canRunMemoryModel({
      organizationId: event.organizationId,
      userId: event.userId,
    }))
  ) {
    await db
      .update(userAiContextEvent)
      .set({
        lastError: "AI memory update requires available usage balance.",
        processingAt: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(userAiContextEvent.id, event.id),
          eq(userAiContextEvent.processingAt, claimedAt),
          isNull(userAiContextEvent.mergedAt),
          isNull(userAiContextEvent.skippedAt)
        )
      );
    return { status: "ineligible" as const };
  }

  const memorySource = resolveMemorySource(event.kind);
  const isExplicit = memorySource === "explicit";
  const scope = userScope(event.userId);
  const config = await loadAiMemoryScopeConfig(scope);
  if (
    (!isExplicit || event.metadata.ambient === true) &&
    !config.activeLearningEnabled
  ) {
    await db
      .update(userAiContextEvent)
      .set({
        lastError: null,
        metadata: {},
        processingAt: null,
        skippedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(userAiContextEvent.id, event.id),
          eq(userAiContextEvent.processingAt, claimedAt),
          isNull(userAiContextEvent.mergedAt),
          isNull(userAiContextEvent.skippedAt)
        )
      );
    return { status: "skipped" as const };
  }
  try {
    const source = await assertAccessibleMailbox({
      mailboxId: event.mailboxId,
      userId: event.userId,
    });
    if (!(await allowsPersonalLearning(source))) {
      throw new ORPCError("FORBIDDEN");
    }
  } catch (error) {
    if (
      !(error instanceof ORPCError) ||
      (error.code !== "NOT_FOUND" && error.code !== "FORBIDDEN")
    ) {
      throw error;
    }
    await db
      .update(userAiContextEvent)
      .set({
        metadata: {},
        processingAt: null,
        skippedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(userAiContextEvent.id, event.id),
          eq(userAiContextEvent.processingAt, claimedAt),
          isNull(userAiContextEvent.mergedAt),
          isNull(userAiContextEvent.skippedAt)
        )
      );
    return { status: "skipped" as const };
  }
  const retryingInvalidOutput = event.lastError === MEMORY_OUTPUT_ERROR;
  const retryingInterruptedPlan = event.lastError === MEMORY_PLAN_INTERRUPTED;
  const siblingLimit =
    isExplicit || retryingInvalidOutput || retryingInterruptedPlan ? 0 : 3;
  const canBatch = and(
    sql`${userAiContextEvent.lastError} is distinct from ${MEMORY_OUTPUT_ERROR}`,
    sql`${userAiContextEvent.lastError} is distinct from ${MEMORY_PLAN_INTERRUPTED}`
  );
  const pending = await db
    .select({ id: userAiContextEvent.id })
    .from(userAiContextEvent)
    .where(
      and(
        ne(userAiContextEvent.id, event.id),
        eq(userAiContextEvent.userId, event.userId),
        eq(userAiContextEvent.mailboxId, event.mailboxId),
        eq(userAiContextEvent.kind, event.kind),
        eq(sql<string>`${userAiContextEvent.metadata}->>'memoryScope'`, "user"),
        isNull(userAiContextEvent.mergedAt),
        isNull(userAiContextEvent.skippedAt),
        canBatch,
        or(
          isNull(userAiContextEvent.processingAt),
          lt(
            userAiContextEvent.processingAt,
            new Date(claimedAt.getTime() - AI_MEMORY_EVENT_LEASE_MS)
          )
        )
      )
    )
    .orderBy(asc(userAiContextEvent.createdAt))
    .limit(siblingLimit);
  const siblings =
    pending.length === 0
      ? []
      : await db
          .update(userAiContextEvent)
          .set({ processingAt: claimedAt, updatedAt: claimedAt })
          .where(
            and(
              inArray(
                userAiContextEvent.id,
                pending.map(({ id }) => id)
              ),
              isNull(userAiContextEvent.mergedAt),
              isNull(userAiContextEvent.skippedAt),
              canBatch,
              or(
                isNull(userAiContextEvent.processingAt),
                lt(
                  userAiContextEvent.processingAt,
                  new Date(claimedAt.getTime() - AI_MEMORY_EVENT_LEASE_MS)
                )
              )
            )
          )
          .returning();
  const claimedEvents = [event, ...siblings].toSorted(
    (left, right) => left.createdAt.getTime() - right.createdAt.getTime()
  );
  const events: typeof claimedEvents = [];
  const hydrationStartedAt = performance.now();
  try {
    for (const claimed of claimedEvents) {
      if (
        claimed.metadata.hydrateMessage !== true ||
        typeof claimed.metadata.messageId !== "string"
      ) {
        events.push(claimed);
        continue;
      }
      const { hydrateMailMemoryEvent } = await import("./ai-memory-capture");
      const hydrated = await hydrateMailMemoryEvent({
        mailboxId: claimed.mailboxId,
        messageId: claimed.metadata.messageId,
        userId: claimed.userId,
      });
      if (hydrated === null || hydrated === "spam") {
        if (
          hydrated === null &&
          claimed.metadata.messageContextOnly === true &&
          typeof claimed.metadata.action === "string"
        ) {
          events.push({
            ...claimed,
            metadata: {
              ...claimed.metadata,
              hydrateMessage: false,
              messageUnavailable: true,
            },
          });
          continue;
        }
        await db
          .update(userAiContextEvent)
          .set({
            lastError: null,
            metadata: {},
            processingAt: null,
            skippedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(userAiContextEvent.id, claimed.id),
              eq(userAiContextEvent.processingAt, claimedAt),
              isNull(userAiContextEvent.mergedAt),
              isNull(userAiContextEvent.skippedAt)
            )
          );
        continue;
      }
      events.push({
        ...claimed,
        metadata: {
          ...claimed.metadata,
          ...sanitizeMetadata(hydrated),
          hydrateMessage: false,
          memoryScope: "user",
          observationKind:
            claimed.metadata.observationKind ?? hydrated.observationKind,
          source: claimed.metadata.source ?? null,
        },
      });
    }
  } catch (error) {
    await db
      .update(userAiContextEvent)
      .set({
        lastError: "Message details could not be loaded for learning.",
        processingAt: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          inArray(
            userAiContextEvent.id,
            claimedEvents.map(({ id }) => id)
          ),
          eq(userAiContextEvent.processingAt, claimedAt),
          isNull(userAiContextEvent.mergedAt),
          isNull(userAiContextEvent.skippedAt)
        )
      );
    reportError(new Error("Message memory hydration failed."), {
      ...backgroundFailureTags(error, hydrationStartedAt),
      operation: "ai-memory:hydrate-observations",
    });
    return { status: "failed" as const };
  }
  if (events.length === 0) {
    return { status: "skipped" as const };
  }
  const sourceEventIds = events.map(({ id }) => id);
  const observations: AiMemoryObservation[] = events.map(
    ({ createdAt, kind, metadata }) => ({
      kind:
        typeof metadata.observationKind === "string"
          ? metadata.observationKind
          : kind,
      metadata: {
        ...Object.fromEntries(
          Object.entries(metadata).filter(([key]) => key !== "userMessage")
        ),
        observedAt: createdAt.toISOString(),
        previouslyProcessed: false,
      },
    })
  );
  const userMessages = events
    .map(({ metadata }) => metadata.userMessage)
    .filter(
      (value): value is string =>
        typeof value === "string" && value.trim() !== ""
    );
  const request =
    "Consolidate these observations into the user's current profile. Learn durable context automatically and update existing concepts instead of duplicating them.";

  const startedAt = performance.now();
  let phase = "recall";
  try {
    const current = await listConsolidationMemories({
      automatic: !isExplicit,
      events,
      mailboxId: event.mailboxId,
      scope,
    });
    let planningAttempt = 0;
    const recallAndReplan = async (memories: MemoryRow[]) => {
      for (const memory of memories) {
        const index = current.findIndex(({ id }) => id === memory.id);
        if (index === -1) {
          current.push(memory);
        } else {
          current[index] = memory;
        }
      }
      planningAttempt += 1;
      phase = "renew";
      const renewedAt = new Date();
      await db.transaction(async (tx) => {
        const claims = await tx
          .update(userAiContextEvent)
          .set({ processingAt: renewedAt, updatedAt: renewedAt })
          .where(
            and(
              inArray(userAiContextEvent.id, sourceEventIds),
              eq(userAiContextEvent.processingAt, claimedAt),
              isNull(userAiContextEvent.mergedAt),
              isNull(userAiContextEvent.skippedAt)
            )
          )
          .returning({ id: userAiContextEvent.id });
        if (claims.length !== sourceEventIds.length) {
          throw new ORPCError("CONFLICT", {
            message: "These observations were already processed or forgotten.",
          });
        }
      });
      claimedAt = renewedAt;
      phase = "billing";
      const billing = await createMailboxAiBillingContext({
        externalId: `ai-memory-event:${event.id}:plan:${planningAttempt}`,
        mailboxId: event.mailboxId,
        usageKind: "aiMemory",
        userId: event.userId,
      });
      phase = "plan";
      const plan = await planAiMemoryUpdate({
        billing,
        currentMemories: current.map(toEditorMemory),
        learningGuidance:
          !isExplicit &&
          config.learningPrompt === DEFAULT_AI_MEMORY_LEARNING_PROMPT
            ? undefined
            : config.learningPrompt,
        observations,
        request,
        source: memorySource,
        userMessages,
      });
      phase = "apply";
      return {
        expectedVersions: new Map(
          current.map(({ id, version }) => [id, version])
        ),
        plan,
        sourceClaimedAt: claimedAt,
      };
    };
    const prepared = await recallAndReplan([]);
    await applyAiMemoryPlan({
      actorUserId: event.userId,
      allowDirectUserFactUpdates: events.every(
        (observation) =>
          observation.kind === "chat_discovery" &&
          observation.metadata.memoryScope === "user" &&
          typeof observation.metadata.userMessage === "string" &&
          observation.metadata.userMessage.trim() !== ""
      ),
      changeSetSource: resolveChangeSetSource(event.kind),
      expectedRevision: config.revision,
      maxReplans: isExplicit ? 2 : 1,
      ...prepared,
      recallAndReplan,
      scope,
      source: memorySource,
      sourceEventId: events[0]?.id ?? event.id,
      sourceEventIds,
      sourceEventMailboxId: event.mailboxId,
    });
    return { status: "refreshed" as const };
  } catch (error) {
    const failure = backgroundFailureTags(error, startedAt);
    const interruptedPlan =
      !isExplicit &&
      phase === "plan" &&
      (failure.errorType === "AbortError" ||
        failure.errorType === "TimeoutError");
    const invalidOutput =
      !isExplicit &&
      !interruptedPlan &&
      (NoObjectGeneratedError.isInstance(error) ||
        NoOutputGeneratedError.isInstance(error));
    if (
      !isAiCreditAdmissionBusy(error) &&
      !isTransientAiProviderError(error) &&
      !(interruptedPlan && sourceEventIds.length > 1) &&
      (!(error instanceof ORPCError) || error.status >= 500)
    ) {
      reportError(new Error("Memory observation consolidation failed."), {
        ...failure,
        observationCount: sourceEventIds.length,
        operation: "ai-memory:consolidate-observations",
        phase,
      });
    }
    let lastError = "The memory update could not be applied.";
    if (invalidOutput || retryingInvalidOutput) {
      lastError = MEMORY_OUTPUT_ERROR;
    } else if (interruptedPlan || retryingInterruptedPlan) {
      lastError = MEMORY_PLAN_INTERRUPTED;
    }
    await db
      .update(userAiContextEvent)
      .set({
        lastError,
        ...((invalidOutput && retryingInvalidOutput) ||
        (interruptedPlan && retryingInterruptedPlan)
          ? { metadata: {}, skippedAt: new Date() }
          : {}),
        processingAt: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          inArray(userAiContextEvent.id, sourceEventIds),
          eq(userAiContextEvent.processingAt, claimedAt),
          isNull(userAiContextEvent.mergedAt),
          isNull(userAiContextEvent.skippedAt)
        )
      );
    return { status: "failed" as const };
  }
};

export const processPendingAiMemoryEvents = async (
  input: MailboxAutomationScope & {
    allowLocal?: boolean;
    userId?: string;
    unscopedOnly?: boolean;
    limit?: number;
  } = {}
) => {
  const { allowLocal = false, userId } = input;
  if (serverEnv.QUIETER_DEPLOYMENT_ENV === "local" && !allowLocal) {
    return { failed: 0, processed: 0 };
  }
  const cutoff = new Date(Date.now() - AI_MEMORY_EVENT_LEASE_MS);
  const eligible = and(
    mailboxAutomationFilter(userAiContextEvent.mailboxId, input),
    input.unscopedOnly === true
      ? isNull(userAiContextEvent.mailboxId)
      : undefined,
    isNull(userAiContextEvent.mergedAt),
    isNull(userAiContextEvent.skippedAt),
    eq(sql`${userAiContextEvent.metadata}->>'memoryScope'`, "user"),
    userId === undefined ? undefined : eq(userAiContextEvent.userId, userId),
    or(
      isNull(userAiContextEvent.processingAt),
      lt(userAiContextEvent.processingAt, cutoff)
    ),
    allowLocal && input.mailboxId === undefined
      ? undefined
      : lt(userAiContextEvent.updatedAt, cutoff)
  );
  const deadline = Date.now() + 60_000;
  const pending = await retryIdempotentDatabaseQuery(
    async () =>
      await db
        .select({ userId: userAiContextEvent.userId })
        .from(userAiContextEvent)
        .where(eligible)
        .groupBy(userAiContextEvent.userId)
        .orderBy(
          sql`min(${userAiContextEvent.updatedAt})`,
          userAiContextEvent.userId
        )
  );
  const turns: { attemptedIds: string[]; userId: string }[] = pending.map(
    (actor) => ({
      attemptedIds: [],
      userId: actor.userId,
    })
  );
  let processed = 0;
  let failed = 0;
  let remaining = input.limit ?? Infinity;
  await Promise.all(
    Array.from({ length: Math.min(4, turns.length) }, async () => {
      while (remaining > 0 && Date.now() < deadline) {
        const turn = turns.shift();
        if (turn === undefined) {
          return;
        }
        const eventStartedAt = performance.now();
        try {
          const [event] = await retryIdempotentDatabaseQuery(
            async () =>
              await db
                .select({ id: userAiContextEvent.id })
                .from(userAiContextEvent)
                .where(
                  and(
                    eligible,
                    eq(userAiContextEvent.userId, turn.userId),
                    turn.attemptedIds.length > 0
                      ? notInArray(userAiContextEvent.id, turn.attemptedIds)
                      : undefined
                  )
                )
                .orderBy(userAiContextEvent.updatedAt, userAiContextEvent.id)
                .limit(1)
          );
          if (event === undefined || remaining <= 0 || Date.now() >= deadline) {
            continue;
          }
          remaining -= 1;
          turn.attemptedIds.push(event.id);
          const result = await refreshAiMemoryFromEvent({ eventId: event.id });
          if (result.status === "refreshed") {
            processed += 1;
          } else if (result.status === "failed") {
            failed += 1;
            continue;
          } else if (result.status === "ineligible") {
            continue;
          }
          if (turn.attemptedIds.length < 4) {
            turns.push(turn);
          }
        } catch (error) {
          failed += 1;
          reportError(
            new Error("Pending memory observation could not be processed."),
            {
              ...backgroundFailureTags(error, eventStartedAt),
              operation: "ai-memory:process-pending-event",
            }
          );
        }
      }
    })
  );
  return { failed, processed };
};

export const learnAiMemoryFromMailAction = async ({
  action,
  eventKey,
  mailboxId,
  messageIds,
  metadata = {},
  targetCount,
  userId,
}: {
  action: string;
  eventKey?: string;
  mailboxId: string;
  messageIds?: string[];
  metadata?: AiMemoryEventMetadata;
  targetCount: number;
  userId: string;
}) => {
  if (targetCount < 1) {
    return { status: "skipped" as const };
  }
  await assertAccessibleMailbox({ mailboxId, userId });
  const config = await getPersonalAiMemoryScopeConfig(userId);
  if (!config.activeLearningEnabled) {
    return { status: "skipped" as const };
  }
  const actionKey = eventKey ?? randomUUID();
  let event: { id: string } | null = null;
  const targets =
    messageIds !== undefined && messageIds.length > 0
      ? [...new Set(messageIds)]
      : [null];
  for (const messageId of targets) {
    const recorded = await recordAiMemoryEvent({
      eventKey: `action:${actionKey}:${action}:${messageId ?? "all"}`,
      kind: "mail_action",
      mailboxId,
      metadata: {
        ...metadata,
        action,
        hydrateMessage: messageId !== null,
        messageContextOnly: true,
        messageId,
        observationKind: "mail_action",
        targetCount,
      },
      userId,
    });
    event ??= recorded;
  }
  return event === null
    ? { status: "skipped" as const }
    : { eventId: event.id, status: "recorded" as const };
};

export const replaceAiMemoryFeedback = async ({
  agent,
  expectedRevision,
  memories,
  mailboxId,
  userId,
}: {
  agent: "auto_label";
  expectedRevision: number;
  memories: {
    confidence: number;
    content: string;
    importance: number;
    key: string;
    metadata?: AiMemoryMetadata;
    reinforcementCount: number;
    sourceDomains?: string[];
    summary: string;
    topics: string[];
  }[];
  mailboxId: string;
  userId: string;
}) => {
  const prefix = `feedback:${agent}:${createHash("sha256").update(mailboxId).digest("hex")}:`;
  const feedbackMemories = memories.map((memory) => ({
    ...memory,
    key: `${prefix}${createHash("sha256").update(memory.key).digest("hex")}`,
  }));
  const scope = userScope(userId);
  const [source, config] = await Promise.all([
    assertAccessibleMailbox({ mailboxId, userId }),
    getPersonalAiMemoryScopeConfig(userId),
  ]);
  if (
    !config.activeLearningEnabled ||
    !(await allowsPersonalLearning(source))
  ) {
    return { changed: 0 };
  }
  const now = new Date();
  const changes = await db.transaction(async (tx) => {
    const latestConfig = await lockAiMemoryScope(tx, scope);
    if (
      !latestConfig.activeLearningEnabled ||
      latestConfig.revision !== expectedRevision
    ) {
      return [];
    }
    const current = await tx
      .select(memoryColumns)
      .from(aiMemory)
      .where(
        and(
          eq(aiMemory.scopeKey, scope.scopeKey),
          eq(aiMemory.userId, scope.userId),
          or(
            like(aiMemory.key, `${prefix}%`),
            and(
              eq(aiMemory.kind, "learned"),
              ne(aiMemory.source, "explicit"),
              eq(sql`${aiMemory.metadata}->>'category'`, "labeling"),
              eq(sql`${aiMemory.metadata}->>'sourceMailboxId'`, mailboxId)
            )
          )
        )
      );
    const byKey = new Map(current.map((memory) => [memory.key, memory]));
    const nextKeys = new Set<string>();
    const applied: AiMemoryChange[] = [];

    for (const memory of feedbackMemories) {
      let { key } = memory;
      let generation = 0;
      while (byKey.get(key)?.source === "explicit") {
        generation += 1;
        key = `${prefix}${createHash("sha256").update(memory.key).update(`:automatic:${generation}`).digest("hex")}`;
      }
      nextKeys.add(key);
      const existing = byKey.get(key);
      const values = {
        confidence: memory.confidence,
        content: memory.content.slice(0, 2000),
        importance: memory.importance,
        key,
        kind: "learned" as const,
        lastConfirmedAt: now,
        metadata: {
          ...memory.metadata,
          agents: [agent],
          category: "labeling",
          sourceDomains: memory.sourceDomains ?? [],
          sourceMailboxId: mailboxId,
          topics: memory.topics,
        } satisfies AiMemoryMetadata,
        reinforcementCount: Math.max(1, memory.reinforcementCount),
        source: "feedback" as const,
        sourceReference: `feedback:${agent}`,
        status: "active" as const,
        summary: memory.summary.slice(0, 300),
        updatedAt: now,
      };
      if (existing) {
        const unchanged =
          existing.content === values.content &&
          existing.summary === values.summary &&
          existing.confidence === values.confidence &&
          existing.importance === values.importance &&
          existing.reinforcementCount === values.reinforcementCount &&
          isDeepStrictEqual(existing.metadata, values.metadata) &&
          existing.status === "active";
        if (unchanged) {
          continue;
        }
        const [updated] = await tx
          .update(aiMemory)
          .set({
            ...values,
            archivedAt: null,
            version: sql`${aiMemory.version} + 1`,
          })
          .where(
            and(
              eq(aiMemory.id, existing.id),
              eq(aiMemory.version, existing.version)
            )
          )
          .returning();
        if (updated === undefined) {
          throw new Error("Memory changed while feedback was being applied.");
        }
        applied.push({
          after: toSnapshot(updated),
          before: toSnapshot(existing),
          memoryId: updated.id,
          operation: existing.status === "archived" ? "restore" : "update",
        });
      } else {
        const [inserted] = await tx
          .insert(aiMemory)
          .values({ ...scope, ...values, createdAt: now, id: randomUUID() })
          .returning();
        if (inserted === undefined) {
          throw new Error("Could not create feedback memory.");
        }
        applied.push({
          after: toSnapshot(inserted),
          before: null,
          memoryId: inserted.id,
          operation: "add",
        });
      }
    }

    for (const existing of current) {
      if (
        nextKeys.has(existing.key) ||
        existing.status === "archived" ||
        existing.source === "explicit"
      ) {
        continue;
      }
      const [archived] = await tx
        .update(aiMemory)
        .set({
          archivedAt: now,
          status: "archived",
          updatedAt: now,
          version: sql`${aiMemory.version} + 1`,
        })
        .where(
          and(
            eq(aiMemory.id, existing.id),
            eq(aiMemory.version, existing.version)
          )
        )
        .returning();
      if (archived === undefined) {
        throw new Error("Memory changed while feedback was being applied.");
      }
      applied.push({
        after: toSnapshot(archived),
        before: toSnapshot(existing),
        memoryId: archived.id,
        operation: "archive",
      });
    }
    if (applied.length === 0) {
      return [];
    }

    await tx.insert(aiMemoryChangeSet).values({
      changes: applied,
      createdAt: now,
      id: randomUUID(),
      mailboxId,
      source: "feedback",
      status: "applied",
      summary: "Updated auto-labeling memory from feedback.",
      updatedAt: now,
      userId,
    });
    return applied;
  });
  return { changed: changes.length };
};

const buildAiMemoryScope = ({
  changes,
  memories,
}: {
  changes: (typeof aiMemoryChangeSet.$inferSelect)[];
  memories: MemoryRow[];
}) => {
  const now = new Date();
  const activeMemories = memories.filter(
    (memory) =>
      memory.status === "active" &&
      (memory.expiresAt === null || memory.expiresAt > now)
  );

  return {
    activeCount: activeMemories.length,
    archivedCount: memories.filter((memory) => memory.status === "archived")
      .length,
    items: activeMemories.map((memory) => ({
      content: memory.content,
      id: memory.id,
      kind: memory.kind,
      summary: memory.summary,
      updatedAt: memory.updatedAt,
    })),
    recentChanges: changes
      .filter((change) => change.status === "applied")
      .map((change) => ({
        createdAt: change.createdAt,
        id: change.id,
        source: change.source,
        status: change.status,
        summary: change.summary,
      })),
  };
};

export const listPersonalAiMemory = async (userId: string) => {
  const [memories, changes] = await Promise.all([
    listScopeMemories(userId),
    db
      .select()
      .from(aiMemoryChangeSet)
      .where(eq(aiMemoryChangeSet.userId, userId))
      .orderBy(desc(aiMemoryChangeSet.createdAt))
      .limit(12),
  ]);
  return buildAiMemoryScope({ changes, memories });
};

const toSearchMemory = (memory: MemoryRow) => ({
  category: memory.metadata.category ?? "preferences",
  content: memory.content,
  correspondents: memory.metadata.correspondents ?? [],
  id: memory.id,
  kind: memory.kind,
  provenance: serializeAiMemoryProvenance(memory),
  source: memory.source,
  summary: memory.summary,
  updatedAt: memory.updatedAt.toISOString(),
  version: memory.version,
});

const activePersonalMemoryFilter = (userId: string) => {
  const target = userScope(userId);
  return and(
    eq(aiMemory.scopeKey, target.scopeKey),
    eq(aiMemory.userId, userId),
    eq(aiMemory.scope, target.scope),
    eq(aiMemory.status, "active"),
    or(isNull(aiMemory.expiresAt), gt(aiMemory.expiresAt, new Date()))
  );
};

export const readPersonalAiMemory = async ({
  memoryId,
  userId,
}: {
  memoryId: string;
  userId: string;
}) => {
  const [memory] = await db
    .select(memoryColumns)
    .from(aiMemory)
    .where(and(eq(aiMemory.id, memoryId), activePersonalMemoryFilter(userId)))
    .limit(1);
  return memory === undefined ? null : toSearchMemory(memory);
};

export const searchAiMemory = async ({
  category,
  cursor,
  limit = 50,
  query,
  userId,
}: {
  category?: AiMemoryCategory;
  cursor?: string | null;
  limit?: number;
  query?: string;
  userId: string;
}) => {
  const pageSize = Math.max(1, Math.min(100, Math.floor(limit)));
  const search = query?.trim().slice(0, 2000);
  const memoryCategory = sql<AiMemoryCategory>`coalesce(${aiMemory.metadata}->>'category', 'preferences')`;
  const matching = and(
    activePersonalMemoryFilter(userId),
    search
      ? or(
          ilike(aiMemory.content, `%${search.replaceAll(/[\\%_]/gu, "\\$&")}%`),
          ilike(aiMemory.summary, `%${search.replaceAll(/[\\%_]/gu, "\\$&")}%`),
          ilike(
            sql<string>`${aiMemory.metadata}->>'correspondents'`,
            `%${search.replaceAll(/[\\%_]/gu, "\\$&")}%`
          )
        )
      : undefined
  );
  const where = and(
    matching,
    category ? eq(memoryCategory, category) : undefined
  );
  const [rows, totals, categoryTotals] = await Promise.all([
    db
      .select(memoryColumns)
      .from(aiMemory)
      .where(and(where, cursor ? gt(aiMemory.id, cursor) : undefined))
      .orderBy(asc(aiMemory.id))
      .limit(pageSize + 1),
    db.select({ total: count() }).from(aiMemory).where(where),
    db
      .select({ category: memoryCategory, count: count() })
      .from(aiMemory)
      .where(matching)
      .groupBy(memoryCategory),
  ]);
  const items = rows.slice(0, pageSize).map(toSearchMemory);
  return {
    categoryCounts: AI_MEMORY_CATEGORIES.map((value) => ({
      category: value,
      count: categoryTotals.find((row) => row.category === value)?.count ?? 0,
    })),
    items,
    nextCursor: rows.length > pageSize ? (items.at(-1)?.id ?? null) : null,
    total: totals[0]?.total ?? 0,
  };
};

/** Free accounts can save memories, and every change keeps the old version. */
const DAILY_MEMORY_SAVE_LIMIT = 500;

export const saveAiMemory = async ({
  category,
  content,
  correspondents = [],
  memoryId,
  userId,
  version,
}: {
  category: AiMemoryCategory;
  content: string;
  correspondents?: string[];
  memoryId?: string;
  userId: string;
  version?: number;
}) => {
  const target = userScope(userId);
  const normalizedContent = content.replaceAll(/\r\n?/gu, "\n").trim();
  if (
    !normalizedContent ||
    normalizedContent.length > AI_MEMORY_CONTENT_MAX_LENGTH
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Memory must contain text within the allowed length.",
    });
  }
  if (containsProhibitedMemorySecret(normalizedContent)) {
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Passwords, payment details, and access codes cannot be saved as memory.",
    });
  }
  const contacts = z
    .array(z.email().max(320))
    .max(20)
    .safeParse([
      ...new Set(correspondents.map((address) => address.trim().toLowerCase())),
    ]);
  if (!contacts.success) {
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Use valid email addresses for the people this memory applies to.",
    });
  }
  await assertRateLimit({
    key: `ai-memory-save:${userId}`,
    limit: DAILY_MEMORY_SAVE_LIMIT,
    message: "You saved many memories today. Try again tomorrow.",
    windowMs: 86_400_000,
  });
  return await db.transaction(async (tx) => {
    await lockAiMemoryScope(tx, target);
    const [existing] = memoryId
      ? await tx
          .select(memoryColumns)
          .from(aiMemory)
          .where(
            and(eq(aiMemory.id, memoryId), activePersonalMemoryFilter(userId))
          )
          .for("update")
      : [];
    if (
      memoryId &&
      (existing === undefined ||
        version === undefined ||
        existing.version !== version)
    ) {
      throw new ORPCError("CONFLICT", {
        message:
          "That memory changed or was forgotten. Review the latest version.",
      });
    }
    const now = new Date();
    const values = {
      archivedAt: null,
      confidence: 1,
      content: normalizedContent,
      expiresAt: existing?.expiresAt ?? null,
      importance: 5,
      kind: existing?.kind ?? "learned",
      lastConfirmedAt: now,
      metadata: {
        ...existing?.metadata,
        agents: existing?.metadata.agents ?? ["all"],
        category,
        correspondents: contacts.data.toSorted(),
        topics: existing?.metadata.topics ?? [],
      },
      source: "explicit" as const,
      sourceReference: null,
      status: "active" as const,
      summary: normalizedContent.replaceAll(/\s+/gu, " ").slice(0, 300),
      updatedAt: now,
    };
    const [saved] =
      existing === undefined
        ? await tx
            .insert(aiMemory)
            .values({
              ...target,
              ...values,
              createdAt: now,
              id: randomUUID(),
              key: `manual:${randomUUID()}`,
            })
            .returning()
        : await tx
            .update(aiMemory)
            .set({ ...values, version: sql`${aiMemory.version} + 1` })
            .where(
              and(
                eq(aiMemory.id, existing.id),
                eq(aiMemory.version, version ?? 0)
              )
            )
            .returning();
    if (saved === undefined) {
      throw new ORPCError("CONFLICT", {
        message: "That memory changed while it was being saved. Try again.",
      });
    }
    await advanceAiMemoryScopeRevision(tx, target);
    return toSearchMemory(saved);
  });
};

export const forgetAiMemories = async ({
  memoryIds,
  userId,
}: {
  memoryIds: string[];
  userId: string;
}) => {
  const target = userScope(userId);
  return await db.transaction(async (tx) => {
    await lockAiMemoryScope(tx, target);
    const memories = await tx
      .select(memoryColumns)
      .from(aiMemory)
      .where(
        and(
          inArray(aiMemory.id, memoryIds),
          eq(aiMemory.scopeKey, target.scopeKey),
          eq(aiMemory.userId, userId)
        )
      )
      .for("update");
    if (memories.length === 0) {
      return { deleted: 0 };
    }
    await eraseAiMemoryRecords({ executor: tx, memories, scope: target });
    await advanceAiMemoryScopeRevision(tx, target);
    return { deleted: memories.length };
  });
};

export const forgetAiMemory = async ({
  memoryId,
  userId,
}: {
  memoryId: string;
  userId: string;
}) => {
  await forgetAiMemories({ memoryIds: [memoryId], userId });
  return { deleted: true };
};

export const purgePersonalAiMemory = async (userId: string) =>
  await db.transaction(async (tx) => {
    const scope = userScope(userId);
    await lockAiMemoryScope(tx, scope);
    await advanceAiMemoryScopeRevision(tx, scope);
    await tx
      .delete(aiMemory)
      .where(
        and(
          eq(aiMemory.scopeKey, scope.scopeKey),
          eq(aiMemory.userId, scope.userId)
        )
      );
    await tx
      .delete(aiMemoryChangeSet)
      .where(eq(aiMemoryChangeSet.userId, userId));
    await tx
      .delete(mailAutoLabelFeedback)
      .where(eq(mailAutoLabelFeedback.createdByUserId, userId));
    const now = new Date();
    await tx
      .update(userAiContextEvent)
      .set({
        lastError: null,
        metadata: {},
        processingAt: null,
        skippedAt: now,
        updatedAt: now,
      })
      .where(eq(userAiContextEvent.userId, userId));
    await completeAiMemoryBootstrap(tx, scope);
    return { deleted: true };
  });

export const exportPersonalAiMemory = async (userId: string) => {
  const [memories, learning] = await Promise.all([
    listScopeMemories(userId),
    getPersonalAiMemoryScopeConfig(userId),
  ]);

  return {
    exportedAt: new Date().toISOString(),
    learning,
    memories: memories.map((memory) => ({
      agents: memory.metadata.agents ?? ["all"],
      category: memory.metadata.category ?? "preferences",
      content: memory.content,
      correspondents: memory.metadata.correspondents ?? [],
      expiresAt: memory.expiresAt?.toISOString() ?? null,
      kind: memory.kind,
      status: memory.status,
      summary: memory.summary,
      topics: memory.metadata.topics ?? [],
      updatedAt: memory.updatedAt.toISOString(),
    })),
    version: 1,
  };
};
