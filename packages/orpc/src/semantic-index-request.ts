import { ORPCError } from "@orpc/server";
import type { AiRequestStageMeasurement } from "@quieter/ai/search-embeddings";
import { createMailboxAiBillingContext } from "@quieter/billing/ai-reservation";
import { db } from "@quieter/database/client";
import { semanticIndexRequest } from "@quieter/database/schema";
import { SEMANTIC_MAIL_BACKFILL_MAX_MESSAGES } from "@quieter/mail/search";
import { and, eq, gt, gte, sql } from "drizzle-orm";

import { signalGmailMailbox } from "./mailbox/gmail-mailbox-signal";
import { assertAccessibleMailbox } from "./mailbox/service";

type SemanticIndexScope = Pick<
  typeof semanticIndexRequest.$inferSelect,
  "kind" | "mailboxId" | "userId"
>;

const nextRequestedAt = sql`date_trunc('milliseconds', greatest(excluded."requestedAt",
  ${semanticIndexRequest.requestedAt} + interval '1 millisecond',
  ${semanticIndexRequest.completedAt} + interval '1 millisecond'))`;

export const effectiveMailBackfillStart = sql`coalesce(${semanticIndexRequest.mailBackfillStartedAt}, date_trunc('milliseconds', least(${semanticIndexRequest.requestedAt}, ${semanticIndexRequest.mailImportRequestedAt})))`;

export const reserveMailBackfillMessages = async (
  input: Omit<SemanticIndexScope, "kind"> & {
    messageIds: readonly string[];
    operation:
      | { kind: "index"; startedAt: Date }
      | { kind: "import"; leaseToken: string; pageToken: string };
  }
) =>
  await db.transaction(async (tx) => {
    const { operation } = input;
    const scope = and(
      eq(semanticIndexRequest.kind, "mail"),
      eq(semanticIndexRequest.mailboxId, input.mailboxId),
      eq(semanticIndexRequest.userId, input.userId),
      operation.kind === "index"
        ? sql`${effectiveMailBackfillStart} = ${operation.startedAt.toISOString()}::timestamp`
        : and(
            eq(semanticIndexRequest.leaseToken, operation.leaseToken),
            gt(
              semanticIndexRequest.leaseExpiresAt,
              sql`timezone('UTC', clock_timestamp())`
            )
          )
    );
    const [request] = await tx
      .select({ messageIds: semanticIndexRequest.mailBackfillMessageIds })
      .from(semanticIndexRequest)
      .where(scope)
      .for("update");
    if (request === undefined) {
      throw new ORPCError("CONFLICT", {
        message: "Mail preparation changed. Try again shortly.",
      });
    }
    const admitted = new Set(request.messageIds);
    const previousCount = admitted.size;
    const messageIds: string[] = [];
    for (const id of new Set(input.messageIds)) {
      if (admitted.has(id)) {
        if (operation.kind === "index") {
          messageIds.push(id);
        }
      } else if (admitted.size < SEMANTIC_MAIL_BACKFILL_MAX_MESSAGES) {
        admitted.add(id);
        messageIds.push(id);
      }
    }
    if (admitted.size > previousCount || operation.kind === "import") {
      const checkpoint = await tx
        .update(semanticIndexRequest)
        .set({
          mailBackfillMessageIds: [...admitted],
          mailBackfillStartedAt: effectiveMailBackfillStart,
          ...(operation.kind === "import"
            ? {
                mailImportPageToken: operation.pageToken,
                mailImportPendingIds: messageIds,
              }
            : {}),
        })
        .where(scope)
        .returning({ kind: semanticIndexRequest.kind });
      if (checkpoint.length === 0) {
        throw new ORPCError("CONFLICT", {
          message: "Mail preparation changed. Try again shortly.",
        });
      }
    }
    return { admittedCount: admitted.size, messageIds };
  });

export type SemanticIndexRequestDiagnostics = {
  stages: Partial<
    Record<"authorization" | "persist", AiRequestStageMeasurement>
  >;
};

export const requestSemanticIndex = async (
  input: SemanticIndexScope & {
    onDiagnostics?: (diagnostics: SemanticIndexRequestDiagnostics) => void;
  }
) => {
  const diagnostics: SemanticIndexRequestDiagnostics = { stages: {} };
  let activeStage: {
    name: keyof SemanticIndexRequestDiagnostics["stages"];
    startedAt: number;
  } | null = null;
  const recordStage = (
    next: keyof SemanticIndexRequestDiagnostics["stages"] | null,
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
    recordStage("authorization");
    const selectedMailbox = await assertAccessibleMailbox(input);
    recordStage(null);
    const now = new Date();
    const availableAt = new Date(now.getTime() + 30_000);
    recordStage("persist");
    await db
      .insert(semanticIndexRequest)
      .values({
        availableAt,
        kind: input.kind,
        mailBackfillStartedAt: input.kind === "mail" ? now : null,
        mailboxId: input.mailboxId,
        requestedAt: now,
        userId: input.userId,
      })
      .onConflictDoUpdate({
        set: {
          availableAt: sql`case when ${semanticIndexRequest.completedAt} is not null
          and ${semanticIndexRequest.lastError} is null
          and (${semanticIndexRequest.leaseExpiresAt} is null or ${semanticIndexRequest.leaseExpiresAt} <= ${now.toISOString()}::timestamp)
          then least(${semanticIndexRequest.availableAt}, ${availableAt.toISOString()}::timestamp) else ${semanticIndexRequest.availableAt} end`,
          mailBackfillStartedAt:
            input.kind === "mail" ? effectiveMailBackfillStart : undefined,
          requestedAt: nextRequestedAt,
        },
        setWhere:
          selectedMailbox.provider === "gmail"
            ? gte(
                semanticIndexRequest.completedAt,
                semanticIndexRequest.requestedAt
              )
            : undefined,
        target: [
          semanticIndexRequest.userId,
          semanticIndexRequest.mailboxId,
          semanticIndexRequest.kind,
        ],
      });
    recordStage(null);
  } finally {
    recordStage(null, true);
    try {
      input.onDiagnostics?.(diagnostics);
    } catch {
      // Ignore diagnostic observer failures.
    }
  }
};

export const requestRecentMailSemanticIndex = async (
  input: Omit<SemanticIndexScope, "kind">
) => {
  const selectedMailbox = await assertAccessibleMailbox(input);
  if (selectedMailbox.provider !== "gmail") {
    throw new ORPCError("BAD_REQUEST", {
      message: "This mailbox already retains its messages.",
    });
  }
  await createMailboxAiBillingContext({
    externalId: `semantic-import:${crypto.randomUUID()}`,
    mailboxId: input.mailboxId,
    usageKind: "aiMemory",
    userId: input.userId,
  });
  const now = new Date();
  await db
    .insert(semanticIndexRequest)
    .values({
      ...input,
      availableAt: now,
      kind: "mail",
      mailBackfillStartedAt: now,
      mailImportRequestedAt: now,
      requestedAt: now,
    })
    .onConflictDoUpdate({
      set: {
        availableAt: sql`case when ${semanticIndexRequest.lastError} is null
        and (${semanticIndexRequest.leaseExpiresAt} is null or ${semanticIndexRequest.leaseExpiresAt} <= ${now.toISOString()}::timestamp)
        then least(${semanticIndexRequest.availableAt}, ${now.toISOString()}::timestamp) else ${semanticIndexRequest.availableAt} end`,
        mailBackfillStartedAt: effectiveMailBackfillStart,
        mailImportRequestedAt: sql`coalesce(${semanticIndexRequest.mailImportRequestedAt}, ${now.toISOString()}::timestamp)`,
        requestedAt: nextRequestedAt,
      },
      target: [
        semanticIndexRequest.userId,
        semanticIndexRequest.mailboxId,
        semanticIndexRequest.kind,
      ],
    });
  await signalGmailMailbox({ kind: "memory", mailboxId: input.mailboxId });
};
