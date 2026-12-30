import { ORPCError } from "@orpc/server";
import type { AiUsageReport } from "@quieter/ai/chat-usage";
import {
  embedSearchTexts,
  SEARCH_EMBEDDING_MODEL,
  SEARCH_EMBEDDING_MODEL_KEY,
} from "@quieter/ai/search-embeddings";
import type {
  AiRequestDiagnostics,
  AiRequestStageMeasurement,
} from "@quieter/ai/search-embeddings";
import { reportAiUsage } from "@quieter/billing";
import { createMailboxAiBillingContext } from "@quieter/billing/ai-reservation";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import {
  isDatabaseConnectionError,
  retryIdempotentDatabaseQuery,
} from "@quieter/database/retry";
import {
  aiMemory,
  chat,
  chatMessage,
  gmailCapturedMessage,
  managedMailMessage,
  semanticEmbedding,
  semanticIndexRequest,
  semanticSearchLease,
  user as memoryUser,
} from "@quieter/database/schema";
import {
  SEMANTIC_MAIL_BACKFILL_MAX_MESSAGES,
  SEMANTIC_MAIL_BACKFILL_MS,
} from "@quieter/mail/search";
import { reportError } from "@quieter/observability";
import { and, eq, gt, isNotNull, lt, sql } from "drizzle-orm";
import { z } from "zod";

import { backgroundFailureTags } from "./background-failure";
import { normalizeCapturedMailMetadata } from "./mail-capture-normalization";
import { assertAccessibleMailbox } from "./mailbox/service";
import {
  assertSearchPayer,
  effectiveMailBackfillStart,
  reserveMailBackfillMessages,
} from "./semantic-index-request";
import type { SearchPreparationPayer } from "./semantic-index-request";
import { semanticSourceQuery } from "./semantic-search-sources";
import type { SemanticSearchScope } from "./semantic-search-sources";

export type SemanticSearchCoverage = {
  indexedSources: number;
  totalSources: number;
  complete: boolean;
};

export class SemanticSearchPreparationBusyError extends ORPCError<
  "CONFLICT",
  undefined
> {
  constructor() {
    super("CONFLICT", {
      message: "Search is already being prepared. Try again shortly.",
    });
    this.name = "SemanticSearchPreparationBusyError";
  }
}

const mailBackfillIdentity = (input: SemanticSearchScope) =>
  and(
    eq(semanticIndexRequest.kind, "mail"),
    eq(semanticIndexRequest.mailboxId, input.mailboxId),
    eq(semanticIndexRequest.userId, input.userId)
  );

const readMailBackfill = async (input: SemanticSearchScope) => {
  if (input.kind !== "mail") {
    return null;
  }
  const [request] = await retryIdempotentDatabaseQuery(
    async () =>
      await db
        .select({
          admittedCount: sql<number>`coalesce(cardinality(${semanticIndexRequest.mailBackfillMessageIds}), 0)`,
          startedAt: sql<Date>`${effectiveMailBackfillStart}`.mapWith(
            semanticIndexRequest.requestedAt
          ),
        })
        .from(semanticIndexRequest)
        .where(mailBackfillIdentity(input))
  );
  return request ?? { admittedCount: 0, startedAt: new Date() };
};

type MailBackfill = NonNullable<Awaited<ReturnType<typeof readMailBackfill>>>;

const mailBackfillCutoff = (backfill: MailBackfill | null) =>
  new Date(
    (backfill?.startedAt.getTime() ?? Date.now()) - SEMANTIC_MAIL_BACKFILL_MS
  );

const preparationSourceQuery = (
  input: SemanticSearchScope,
  sources: ReturnType<typeof semanticSourceQuery>,
  provider: "gmail" | "managed",
  backfill: MailBackfill | null
) => {
  if (backfill === null) {
    return sql`select candidate.*, false as "newBackfillSource" from (${sources}) as candidate`;
  }
  const startedAt = backfill.startedAt.toISOString();
  const boundary =
    provider === "gmail"
      ? sql`${startedAt}::timestamptz`
      : sql`${startedAt}::timestamp`;
  return sql`with admitted as (
      select unnest(${semanticIndexRequest.mailBackfillMessageIds}) as id
      from ${semanticIndexRequest} where ${mailBackfillIdentity(input)}
    ), candidates as (
      select candidate.*, candidate."updatedAt" <= ${boundary}
        and not exists (select 1 from admitted where admitted.id = candidate.id)
        and not exists (select 1 from ${semanticEmbedding} e
          where e."sourceKey" = candidate."sourceKey" and e.model = ${SEARCH_EMBEDDING_MODEL_KEY}
            and e."sourceRevision" = candidate."sourceRevision") as "newBackfillSource"
      from (${sources}) as candidate
    )
    select * from candidates where not "newBackfillSource"
    union all
    (select * from candidates where "newBackfillSource"
      order by "updatedAt" desc, "sourceKey"
      limit ${Math.max(0, SEMANTIC_MAIL_BACKFILL_MAX_MESSAGES - backfill.admittedCount)})`;
};

export type SemanticSearchDiagnostics = {
  stages: Partial<
    Record<
      | "authorization"
      | "initialCoverage"
      | "lease"
      | "pending"
      | "billingContext"
      | "embedding"
      | "usage"
      | "persist"
      | "matches"
      | "finalCoverage"
      | "releaseLease",
      AiRequestStageMeasurement
    >
  >;
  // Billing stages are children of the inclusive embedding stage.
  ai?: AiRequestDiagnostics;
  pendingChunks?: number;
  embeddingValues?: number;
  semanticMatches?: number;
  totalSources?: number;
  indexedSources?: number;
};

type SemanticSearchInput = SemanticSearchScope & {
  query: string;
  payer?: SearchPreparationPayer;
  signal?: AbortSignal;
  onDiagnostics?: (diagnostics: SemanticSearchDiagnostics) => void;
};

const chunkSchema = z.object({
  chunkIndex: z.coerce.number().int().nonnegative(),
  content: z.string(),
  messageId: z.string(),
  newBackfillSource: z.boolean(),
  sourceKey: z.string(),
  sourceRevision: z.string(),
});
const coverageSchema = z.object({
  indexedSources: z.coerce.number().int().nonnegative(),
  totalSources: z.coerce.number().int().nonnegative(),
});
const memoryMatchSchema = z.object({
  id: z.string(),
  similarity: z.coerce.number(),
  version: z.coerce.number().int(),
});
const historyMatchSchema = z.discriminatedUnion("kind", [
  z.object({
    chatId: z.string(),
    kind: z.literal("chat"),
    messageId: z.string(),
    snippet: z.string(),
    title: z.string(),
    updatedAt: z.coerce.date().transform((value) => value.toISOString()),
  }),
  z.object({
    kind: z.literal("mail"),
    messageId: z.string(),
    snippet: z.string(),
    threadId: z.string(),
    title: z.string(),
    updatedAt: z.coerce.date().transform((value) => value.toISOString()),
  }),
]);

const readCoverage = async (
  sourceQuery: ReturnType<typeof semanticSourceQuery>
) => {
  const rows = await retryIdempotentDatabaseQuery(
    async () =>
      await db.execute(sql`with sources as (${sourceQuery})
    select count(*) as "totalSources",
      count(*) filter (where sources."sourceRevision" is not null and
        (select count(*) from ${semanticEmbedding} e
          where e."sourceKey" = sources."sourceKey" and e.model = ${SEARCH_EMBEDDING_MODEL_KEY}
            and e."sourceRevision" = sources."sourceRevision") = ceil(char_length(content)::numeric / 2000)) as "indexedSources"
      from sources`)
  );
  const [coverage] = z.array(coverageSchema).parse(rows);
  return {
    complete: coverage?.indexedSources === coverage?.totalSources,
    indexedSources: coverage?.indexedSources ?? 0,
    totalSources: coverage?.totalSources ?? 0,
  };
};

export const readSemanticSearchCoverage = async (
  input: SemanticSearchScope
): Promise<SemanticSearchCoverage> => {
  const mailbox = await assertAccessibleMailbox(input);
  const backfill = await readMailBackfill(input);
  const sources = semanticSourceQuery(
    input,
    mailbox.provider,
    mailBackfillCutoff(backfill)
  );
  const coverage = await readCoverage(
    preparationSourceQuery(input, sources, mailbox.provider, backfill)
  );
  await assertAccessibleMailbox(input);
  return coverage;
};

const runSemanticPreparation = async (
  input: SemanticSearchScope & {
    signal?: AbortSignal;
    onDiagnostics?: (diagnostics: SemanticSearchDiagnostics) => void;
    operation:
      | { kind: "index"; leaseToken: string }
      | { kind: "search"; query: string };
    payer?: SearchPreparationPayer;
  },
  requestedBackfill?: MailBackfill | null
) => {
  const diagnostics: SemanticSearchDiagnostics = { stages: {} };
  let activeStage: {
    name: keyof SemanticSearchDiagnostics["stages"];
    startedAt: number;
  } | null = null;
  const recordStage = (
    next: keyof SemanticSearchDiagnostics["stages"] | null,
    failed = false
  ) => {
    if (input.onDiagnostics === undefined) {
      return;
    }
    if (activeStage !== null) {
      const previous = diagnostics.stages[activeStage.name];
      diagnostics.stages[activeStage.name] = {
        calls: (previous?.calls ?? 0) + 1,
        ms: (previous?.ms ?? 0) + performance.now() - activeStage.startedAt,
        state: failed || previous?.state === "failed" ? "failed" : "returned",
      };
    }
    activeStage =
      next === null ? null : { name: next, startedAt: performance.now() };
  };
  try {
    input.signal?.throwIfAborted();
    recordStage("authorization");
    const mailbox = await assertAccessibleMailbox(input);
    recordStage(null);
    const initialBackfill =
      requestedBackfill === undefined
        ? await readMailBackfill(input)
        : requestedBackfill;
    const initialCutoff = mailBackfillCutoff(initialBackfill);
    const initialSources = semanticSourceQuery(
      input,
      mailbox.provider,
      initialCutoff
    );
    const query =
      input.operation.kind === "search"
        ? input.operation.query.trim().slice(0, 2000).toWellFormed()
        : null;
    recordStage("initialCoverage");
    const initialCoverage = await readCoverage(
      preparationSourceQuery(
        input,
        initialSources,
        mailbox.provider,
        initialBackfill
      )
    );
    recordStage(null);
    diagnostics.totalSources = initialCoverage.totalSources;
    diagnostics.indexedSources = initialCoverage.indexedSources;
    const oneShotHistory =
      input.kind !== "memory" && input.operation.kind === "search";
    if (
      oneShotHistory &&
      initialCoverage.indexedSources === 0 &&
      input.kind === "chat"
    ) {
      return {
        coverage: initialCoverage,
        memoryMatches: [],
        queryVector: null,
      };
    }
    const indexedMailOutsideBackfill =
      query !== null &&
      query !== "" &&
      input.kind === "mail" &&
      initialCoverage.indexedSources === 0
        ? await db.execute(
            sql`select 1 from (${semanticSourceQuery(input, mailbox.provider, initialCutoff, { includeIndexedMail: true })}) as sources
              where exists (select 1 from ${semanticEmbedding} e where e."sourceKey" = sources."sourceKey"
                and e.model = ${SEARCH_EMBEDDING_MODEL_KEY} and e."sourceRevision" = sources."sourceRevision") limit 1`
          )
        : [];
    if (
      query === "" ||
      (initialCoverage.totalSources === 0 &&
        indexedMailOutsideBackfill.length === 0) ||
      (query === null && initialCoverage.complete) ||
      (oneShotHistory &&
        initialCoverage.indexedSources === 0 &&
        indexedMailOutsideBackfill.length === 0)
    ) {
      return {
        coverage: initialCoverage,
        memoryMatches: [],
        queryVector: null,
      };
    }
    const token = crypto.randomUUID();
    const now = new Date();
    recordStage("lease");
    const lease = oneShotHistory
      ? []
      : await db
          .insert(semanticSearchLease)
          .values({
            expiresAt: new Date(now.getTime() + 60_000),
            mailboxId: input.mailboxId,
            token,
            userId: input.userId,
          })
          .onConflictDoUpdate({
            set: { expiresAt: new Date(now.getTime() + 60_000), token },
            setWhere: lt(semanticSearchLease.expiresAt, now),
            target: [semanticSearchLease.userId, semanticSearchLease.mailboxId],
          })
          .returning({ token: semanticSearchLease.token });
    recordStage(null);
    const ownsPreparation = lease.length > 0;
    if (!ownsPreparation && input.operation.kind === "index") {
      throw new SemanticSearchPreparationBusyError();
    }
    try {
      recordStage("pending");
      const backfill = ownsPreparation
        ? await readMailBackfill(input)
        : initialBackfill;
      const mailCutoff = mailBackfillCutoff(backfill);
      const sourceQuery = semanticSourceQuery(
        input,
        mailbox.provider,
        mailCutoff
      );
      const preparationSources = preparationSourceQuery(
        input,
        sourceQuery,
        mailbox.provider,
        backfill
      );
      if (ownsPreparation && backfill !== null) {
        await normalizeCapturedMailMetadata({
          ...input,
          mailCutoff,
          preparationSources,
        });
      }
      const candidates = ownsPreparation
        ? z.array(chunkSchema).parse(
            await retryIdempotentDatabaseQuery(
              async () =>
                await db.execute(sql`with sources as (${preparationSources})
        select sources."sourceKey", sources."sourceRevision", sources."newBackfillSource", sources.id as "messageId", chunks."chunkIndex",
          substring(content from chunks."chunkIndex" * 2000 + 1 for 2000) as content
        from sources cross join lateral generate_series(0, ceil(char_length(content)::numeric / 2000)::integer - 1) as chunks("chunkIndex")
        where sources."sourceRevision" is not null and not exists (select 1 from ${semanticEmbedding} e
          where e."sourceKey" = sources."sourceKey" and e.model = ${SEARCH_EMBEDDING_MODEL_KEY}
            and e."sourceRevision" = sources."sourceRevision" and e."chunkIndex" = chunks."chunkIndex")
        order by sources."updatedAt" desc, sources."sourceKey", chunks."chunkIndex" limit 16`)
            )
          )
        : [];
      const historicalMessageIds = candidates
        .filter((chunk) => chunk.newBackfillSource)
        .map((chunk) => chunk.messageId);
      const admission =
        backfill === null ||
        historicalMessageIds.length === 0 ||
        input.operation.kind !== "index"
          ? null
          : await reserveMailBackfillMessages({
              ...input,
              messageIds: historicalMessageIds,
              operation: {
                kind: "index",
                leaseToken: input.operation.leaseToken,
                startedAt: backfill.startedAt,
              },
            });
      const admitted = new Set(admission?.messageIds);
      const pending = candidates
        .filter(
          (chunk) => !chunk.newBackfillSource || admitted.has(chunk.messageId)
        )
        .toSorted(
          (left, right) =>
            left.sourceKey.localeCompare(right.sourceKey) ||
            left.chunkIndex - right.chunkIndex
        );
      recordStage(null);
      diagnostics.pendingChunks = pending.length;
      if (pending.length === 0 && query === null) {
        recordStage("finalCoverage");
        const coverage = await readCoverage(preparationSources);
        recordStage(null);
        diagnostics.totalSources = coverage.totalSources;
        diagnostics.indexedSources = coverage.indexedSources;
        return {
          coverage,
          memoryMatches: [],
          queryVector: null,
        };
      }
      const searchUsageKind = oneShotHistory
        ? "semanticSearch"
        : "searchPreparation";
      const usageKind = input.kind === "memory" ? "aiMemory" : searchUsageKind;
      const externalId = `${usageKind}:${crypto.randomUUID()}`;
      recordStage("billingContext");
      const billing = await createMailboxAiBillingContext({
        externalId,
        // Preparation runs in the background, so it never uses added credits.
        includedOnly:
          input.kind !== "memory" && input.operation.kind === "index",
        mailboxId: input.mailboxId,
        usageKind,
        userId: input.userId,
      });
      if (input.payer !== undefined) {
        assertSearchPayer(billing, input.payer);
      }
      if (input.operation.kind === "index" && input.kind !== "memory") {
        const [request] = await db
          .select({ payer: semanticIndexRequest.preparationPayer })
          .from(semanticIndexRequest)
          .where(
            and(
              eq(semanticIndexRequest.kind, input.kind),
              eq(semanticIndexRequest.mailboxId, input.mailboxId),
              eq(semanticIndexRequest.userId, input.userId),
              eq(semanticIndexRequest.leaseToken, input.operation.leaseToken),
              isNotNull(semanticIndexRequest.preparationPayer)
            )
          );
        if (request?.payer !== input.payer || request === undefined) {
          throw new ORPCError("CONFLICT", {
            message: "Search preparation is paused.",
          });
        }
      }
      recordStage(null);
      let usage: AiUsageReport | undefined;
      let vectors: number[][];
      try {
        const values = [
          ...pending.map((chunk) => chunk.content),
          ...(query === null ? [] : [query]),
        ];
        diagnostics.embeddingValues = values.length;
        recordStage("embedding");
        vectors = await embedSearchTexts({
          billing,
          onDiagnostics:
            input.onDiagnostics === undefined
              ? undefined
              : (ai) => {
                  diagnostics.ai = ai;
                },
          onUsage: (value) => {
            usage = value;
          },
          signal: input.signal,
          values,
        });
        recordStage(null);
      } finally {
        recordStage(null, true);
        if (usage !== undefined) {
          const usageStartedAt = performance.now();
          try {
            recordStage("usage");
            await reportAiUsage({
              completionTokens: usage.completionTokens,
              costUsd: usage.costUsd,
              externalId,
              mailboxId: input.mailboxId,
              model: SEARCH_EMBEDDING_MODEL,
              promptTokens: usage.promptTokens,
              usageKind,
              userId: input.userId,
            });
            recordStage(null);
          } catch (error) {
            recordStage(null, true);
            reportError(new Error("Search usage could not be recorded."), {
              ...backgroundFailureTags(error, usageStartedAt),
              operation: "semantic-search:usage",
            });
          }
        }
      }
      input.signal?.throwIfAborted();
      recordStage("authorization");
      await assertAccessibleMailbox(input);
      recordStage(null);
      const queryVector = query === null ? null : vectors.at(-1);
      if (
        queryVector === undefined ||
        vectors.length !== pending.length + (query === null ? 0 : 1)
      ) {
        throw new Error("Search preparation did not return all embeddings.");
      }
      if (pending.length > 0) {
        recordStage("persist");
        let readyToCommit = false;
        const persist = async (tx: DatabaseTransaction) => {
          // User memories can be shared across mailbox leases. Match the lock order of memory edits.
          if (input.kind === "memory") {
            await tx
              .select({ id: memoryUser.id })
              .from(memoryUser)
              .where(eq(memoryUser.id, input.userId))
              .for("no key update");
          }
          const [activeLease] = await tx
            .select({ token: semanticSearchLease.token })
            .from(semanticSearchLease)
            .where(
              and(
                eq(semanticSearchLease.userId, input.userId),
                eq(semanticSearchLease.mailboxId, input.mailboxId),
                eq(semanticSearchLease.token, token),
                gt(semanticSearchLease.expiresAt, new Date())
              )
            )
            .for("update");
          if (activeLease === undefined) {
            return;
          }
          for (const [index, chunk] of pending.entries()) {
            const vector = vectors[index];
            if (vector === undefined) {
              throw new Error("A search chunk embedding is missing.");
            }
            const [sourceKind, sourceId, sourceMailboxId] = z
              .tuple([
                z.enum(["memory", "chat", "gmail", "managed"]),
                z.string(),
                z.string(),
              ])
              .parse(JSON.parse(chunk.sourceKey));
            switch (sourceKind) {
              case "memory": {
                await tx
                  .select({ id: aiMemory.id })
                  .from(aiMemory)
                  .where(
                    and(
                      eq(aiMemory.id, sourceId),
                      eq(aiMemory.userId, input.userId)
                    )
                  )
                  .for("share");
                break;
              }
              case "chat": {
                await tx
                  .select({ id: chatMessage.id })
                  .from(chatMessage)
                  .innerJoin(chat, eq(chat.id, chatMessage.chatId))
                  .where(
                    and(
                      eq(chatMessage.id, sourceId),
                      eq(chat.userId, input.userId),
                      eq(chat.mailboxId, input.mailboxId)
                    )
                  )
                  .for("share");
                break;
              }
              case "gmail": {
                await tx
                  .select({ id: gmailCapturedMessage.messageId })
                  .from(gmailCapturedMessage)
                  .where(
                    and(
                      eq(gmailCapturedMessage.messageId, sourceId),
                      eq(gmailCapturedMessage.mailboxId, sourceMailboxId),
                      eq(gmailCapturedMessage.mailboxId, input.mailboxId)
                    )
                  )
                  .for("share");
                break;
              }
              case "managed": {
                await tx
                  .select({ id: managedMailMessage.id })
                  .from(managedMailMessage)
                  .where(
                    and(
                      eq(managedMailMessage.id, sourceId),
                      eq(managedMailMessage.mailboxId, input.mailboxId)
                    )
                  )
                  .for("share");
                break;
              }
              default: {
                const exhaustive: never = sourceKind;
                throw new Error("Unknown search source.", {
                  cause: exhaustive,
                });
              }
            }
            await tx.execute(sql`with sources as (${sourceQuery})
            delete from ${semanticEmbedding} e using sources
              where e."sourceKey" = sources."sourceKey" and e."sourceKey" = ${chunk.sourceKey}
                and e.model = ${SEARCH_EMBEDDING_MODEL_KEY} and e."sourceRevision" <> sources."sourceRevision"`);
            await tx.execute(sql`with sources as (${sourceQuery})
            insert into ${semanticEmbedding} ("sourceKey", model, "chunkIndex", "sourceRevision", "searchText", embedding, "createdAt", "memoryId", "chatMessageId", "gmailMailboxId", "gmailMessageId", "managedMessageId")
            select "sourceKey", ${SEARCH_EMBEDDING_MODEL_KEY}, ${chunk.chunkIndex}, "sourceRevision", ${chunk.content}, ${JSON.stringify(vector)}::vector, now(),
              "memoryId", "chatMessageId", "gmailMailboxId", "gmailMessageId", "managedMessageId"
              from sources where "sourceKey" = ${chunk.sourceKey} and "sourceRevision" = ${chunk.sourceRevision}
            on conflict ("sourceKey", model, "chunkIndex") do update set
              "sourceRevision" = excluded."sourceRevision", "searchText" = excluded."searchText", embedding = excluded.embedding, "createdAt" = excluded."createdAt"`);
          }
          readyToCommit = true;
        };
        try {
          await db.transaction(persist);
        } catch (error) {
          // A lost commit response leaves the outcome unknown. Only restart interrupted writes.
          if (readyToCommit || !isDatabaseConnectionError(error)) {
            throw error;
          }
          input.signal?.throwIfAborted();
          await assertAccessibleMailbox(input);
          input.signal?.throwIfAborted();
          await db.transaction(persist);
        }
        recordStage(null);
      }
      recordStage("authorization");
      await assertAccessibleMailbox(input);
      recordStage("matches");
      const memoryMatches =
        input.kind === "memory" && queryVector !== null
          ? z.array(memoryMatchSchema).parse(
              await db.execute(sql`with sources as (${sourceQuery})
          select sources.id, sources.version, max(1 - (e.embedding <=> ${JSON.stringify(queryVector)}::vector)) as similarity
          from sources inner join ${semanticEmbedding} e on e."sourceKey" = sources."sourceKey"
            and e."sourceRevision" = sources."sourceRevision" and e.model = ${SEARCH_EMBEDDING_MODEL_KEY}
          group by sources.id, sources.version having max(1 - (e.embedding <=> ${JSON.stringify(queryVector)}::vector)) >= 0.3
          order by similarity desc, sources.id limit 40`)
            )
          : [];
      recordStage(null);
      diagnostics.semanticMatches = memoryMatches.length;
      if (oneShotHistory) {
        return { coverage: initialCoverage, memoryMatches, queryVector };
      }
      recordStage("finalCoverage");
      const finalBackfill =
        backfill === null ? null : await readMailBackfill(input);
      const coverage = await readCoverage(
        preparationSourceQuery(
          input,
          sourceQuery,
          mailbox.provider,
          finalBackfill
        )
      );
      recordStage(null);
      diagnostics.totalSources = coverage.totalSources;
      diagnostics.indexedSources = coverage.indexedSources;
      return {
        coverage,
        memoryMatches,
        queryVector,
      };
    } finally {
      recordStage(null, true);
      if (ownsPreparation) {
        recordStage("releaseLease");
        await db
          .delete(semanticSearchLease)
          .where(
            and(
              eq(semanticSearchLease.userId, input.userId),
              eq(semanticSearchLease.mailboxId, input.mailboxId),
              eq(semanticSearchLease.token, token)
            )
          );
        recordStage(null);
      }
    }
  } finally {
    recordStage(null, true);
    try {
      input.onDiagnostics?.(diagnostics);
    } catch {
      // Ignore diagnostic observer failures.
    }
  }
};

export const prepareSemanticSearch = async (
  input: SemanticSearchInput,
  backfill?: MailBackfill | null
) =>
  await runSemanticPreparation(
    { ...input, operation: { kind: "search", query: input.query } },
    backfill
  );

export const indexSemanticSources = async (
  input: SemanticSearchScope & {
    leaseToken: string;
    payer: SearchPreparationPayer | null;
    signal?: AbortSignal;
    onDiagnostics?: (diagnostics: SemanticSearchDiagnostics) => void;
  }
) => {
  const prepared = await runSemanticPreparation({
    ...input,
    operation: { kind: "index", leaseToken: input.leaseToken },
    payer: input.payer ?? undefined,
  });
  return prepared.coverage;
};

export const searchSemanticHistory = async (
  input: SemanticSearchInput & { kind: "chat" | "mail" }
) => {
  const mailbox = await assertAccessibleMailbox(input);
  const backfill = await readMailBackfill(input);
  const prepared = await prepareSemanticSearch(input, backfill);
  const vector = prepared.queryVector;
  input.signal?.throwIfAborted();
  const activeBackfill =
    backfill === null ? null : await readMailBackfill(input);
  const sources = preparationSourceQuery(
    input,
    semanticSourceQuery(
      input,
      mailbox.provider,
      mailBackfillCutoff(activeBackfill),
      {
        includeIndexedMail: true,
      }
    ),
    mailbox.provider,
    activeBackfill
  );
  const terms = [...input.query.matchAll(/[\p{L}\p{N}]+/gu)]
    .slice(0, 32)
    .map(([term]) => JSON.stringify(term));
  const nativeText =
    terms.length > 0
      ? sql`select sources."sourceKey", e."chunkIndex", tin.score(e.ctid) as score
        from ${semanticEmbedding} e inner join sources on e."sourceKey" = sources."sourceKey"
          and e."sourceRevision" = sources."sourceRevision" and e.model = ${SEARCH_EMBEDDING_MODEL_KEY}
        where e."searchText" ==> ${`[${terms.join(" ")}]`} order by score desc, sources."sourceKey", e."chunkIndex" limit 80`
      : sql`select null::text as "sourceKey", 0::integer as "chunkIndex", 0::double precision as score where false`;
  const resultLimit = 30;
  const matches = await db.execute(sql`with sources as (${sources}),
    native_text as (${nativeText}), native_best as (
      select distinct on ("sourceKey") "sourceKey", "chunkIndex", score
      from native_text order by "sourceKey", score desc, "chunkIndex"
    ), native_ranked as (
      select "sourceKey", "chunkIndex", row_number() over (order by score desc, "sourceKey") as rank
      from native_best
    ), fallback_text as (
      select sources."sourceKey", 0::integer as "chunkIndex",
        ts_rank_cd(to_tsvector('simple', title || ' ' || content), websearch_to_tsquery('simple', ${input.query})) as score
      from sources where to_tsvector('simple', title || ' ' || content) @@ websearch_to_tsquery('simple', ${input.query})
        and not exists (select 1 from native_text where native_text."sourceKey" = sources."sourceKey")
    ), fallback_ranked as (
      select "sourceKey", "chunkIndex", row_number() over (order by score desc, "sourceKey") as rank
      from fallback_text order by score desc, "sourceKey" limit 40
    ), lexical as (
      select "sourceKey", "chunkIndex", rank from native_ranked
      union all select "sourceKey", "chunkIndex", rank from fallback_ranked
    ), best_vectors as (
      select distinct on (sources."sourceKey") sources."sourceKey", e."chunkIndex",
        e.embedding <=> ${vector === null ? null : JSON.stringify(vector)}::vector as distance
      from sources inner join ${semanticEmbedding} e on e."sourceKey" = sources."sourceKey"
        and e."sourceRevision" = sources."sourceRevision" and e.model = ${SEARCH_EMBEDDING_MODEL_KEY}
      where ${vector !== null}
      order by sources."sourceKey", distance, e."chunkIndex"
    ), vectors as (
      select "sourceKey", "chunkIndex", row_number() over (order by distance, "sourceKey") as rank
      from best_vectors where 1 - distance >= 0.3 order by distance, "sourceKey" limit 40
    ), combined as (
      select "sourceKey", "chunkIndex", 1.0 / (60 + rank) as score, true as "hasTextMatch" from lexical
      union all select "sourceKey", "chunkIndex", 1.0 / (60 + rank) as score, false as "hasTextMatch" from vectors
    ), ranked as (
      select "sourceKey", sum(score) as score, bool_or("hasTextMatch") as "hasTextMatch",
        (array_agg("chunkIndex" order by score desc, "chunkIndex"))[1] as "chunkIndex"
      from combined group by "sourceKey"
    ), hits as (
      select sources.*, ranked.score, ranked."hasTextMatch", substring(content from ranked."chunkIndex" * 2000 + 1 for 400) as snippet,
        row_number() over (partition by coalesce("chatId", "threadId", id) order by ranked.score desc, ranked."hasTextMatch" desc, sources."updatedAt" desc, sources.id) as "groupRank"
      from sources inner join ranked using ("sourceKey")
    )
    select case when kind = 'chat' then 'chat' else 'mail' end as kind,
      "chatId", id as "messageId", "threadId", title, snippet, "updatedAt"
    from hits where "groupRank" = 1 order by score desc, "hasTextMatch" desc, "updatedAt" desc, "sourceKey" limit ${resultLimit + 1}`);
  input.signal?.throwIfAborted();
  await assertAccessibleMailbox(input);
  return {
    coverage: prepared.coverage,
    items: z.array(historyMatchSchema).parse(matches.slice(0, resultLimit)),
    retainedOnly: input.kind === "mail" && mailbox.provider === "gmail",
    truncated: matches.length > resultLimit,
  };
};
