import { ORPCError } from "@orpc/server";
import {
  isAiCreditAdmissionBusy,
  isTransientAiProviderError,
} from "@quieter/ai/errors";
import { AiProviderDeferredError } from "@quieter/ai/provider-admission";
import { createMailboxAiBillingContext } from "@quieter/billing/ai-reservation";
import { db } from "@quieter/database/client";
import { retryIdempotentDatabaseQuery } from "@quieter/database/retry";
import { semanticIndexRequest } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import {
  GmailBackgroundQuotaDeferredError,
  isGmailRateLimitedError,
} from "@quieter/gmail";
import { reportError } from "@quieter/observability";
import {
  and,
  asc,
  eq,
  getTableColumns,
  gt,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";

import { backgroundFailureTags } from "./background-failure";
import { mailboxAutomationFilter } from "./mailbox/automation-scope";
import type { MailboxAutomationScope } from "./mailbox/automation-scope";
import { AI_ADMISSION_RETRY_MS } from "./mailbox/automation-timing";
import { assertAccessibleMailbox } from "./mailbox/service";
import {
  assertSearchPayer,
  effectiveMailBackfillStart,
  initialMailRegistration,
  reserveMailBackfillMessages,
} from "./semantic-index-request";
import { advanceSemanticMailImport } from "./semantic-mail-import";
import type { MailImportPhase } from "./semantic-mail-import";
import {
  indexSemanticSources,
  SemanticSearchPreparationBusyError,
} from "./semantic-search";

export {
  enrollMailboxSearch,
  enrollMailboxSearchPage,
} from "./semantic-index-enrollment";
export {
  requestSearchPreparation,
  requestSemanticIndex,
} from "./semantic-index-request";

const activeRegistration = or(
  eq(semanticIndexRequest.kind, "memory"),
  isNotNull(semanticIndexRequest.preparationPayer)
);
const incompleteRegistration = or(
  isNull(semanticIndexRequest.completedAt),
  gt(semanticIndexRequest.requestedAt, semanticIndexRequest.completedAt)
);

export const readNextSemanticIndexWake = async (
  scope: MailboxAutomationScope
) => {
  const [wake] = await db
    .select({
      at: sql<
        number | null
      >`ceil(extract(epoch from min(greatest(${semanticIndexRequest.availableAt}, ${semanticIndexRequest.leaseExpiresAt}))) * 1000)`.mapWith(
        Number
      ),
    })
    .from(semanticIndexRequest)
    .where(
      and(
        mailboxAutomationFilter(semanticIndexRequest.mailboxId, scope),
        activeRegistration,
        incompleteRegistration
      )
    );
  return wake?.at ?? null;
};

export const processPendingSemanticIndexes = async (
  input: MailboxAutomationScope & {
    allowLocal?: boolean;
    eventDriven?: boolean;
    explicitOnly?: boolean;
    kind?: "chat" | "mail" | "memory";
    limit?: number;
    userId?: string;
  } = {}
) => {
  const options = z
    .object({
      allowLocal: z.boolean().default(false),
      eventDriven: z.boolean().default(false),
      explicitOnly: z.boolean().default(false),
      kind: z.enum(["chat", "mail", "memory"]).optional(),
      limit: z.number().int().min(1).max(10).default(3),
      mailboxId: z.string().min(1).optional(),
      provider: z.enum(["gmail", "managed"]).optional(),
      userId: z.string().min(1).optional(),
    })
    .parse(input);
  if (
    options.allowLocal &&
    (options.userId === undefined || options.mailboxId === undefined)
  ) {
    throw new Error("Choose one local user and mailbox to prepare search.");
  }
  const eventDriven = options.eventDriven || options.provider === "gmail";
  const result = { cancelled: 0, failed: 0, processed: 0 };
  if (serverEnv.QUIETER_DEPLOYMENT_ENV === "local" && !options.allowLocal) {
    return result;
  }
  const now = new Date();
  const eligible = and(
    options.kind === undefined
      ? undefined
      : eq(semanticIndexRequest.kind, options.kind),
    options.allowLocal
      ? or(
          lte(semanticIndexRequest.availableAt, now),
          and(
            eq(semanticIndexRequest.attemptCount, 0),
            isNull(semanticIndexRequest.lastError)
          )
        )
      : lte(semanticIndexRequest.availableAt, now),
    or(
      isNull(semanticIndexRequest.leaseExpiresAt),
      lte(semanticIndexRequest.leaseExpiresAt, now)
    ),
    options.userId === undefined
      ? undefined
      : eq(semanticIndexRequest.userId, options.userId),
    mailboxAutomationFilter(semanticIndexRequest.mailboxId, options),
    options.explicitOnly
      ? isNotNull(semanticIndexRequest.preparationPayer)
      : activeRegistration,
    or(
      eventDriven || options.explicitOnly
        ? undefined
        : eq(semanticIndexRequest.kind, "memory"),
      incompleteRegistration
    )
  );
  const pending = await retryIdempotentDatabaseQuery(
    async () =>
      await db
        .select({
          kind: semanticIndexRequest.kind,
          mailboxId: semanticIndexRequest.mailboxId,
          userId: semanticIndexRequest.userId,
        })
        .from(semanticIndexRequest)
        .where(eligible)
        .orderBy(
          asc(semanticIndexRequest.availableAt),
          asc(semanticIndexRequest.requestedAt),
          asc(semanticIndexRequest.userId),
          asc(semanticIndexRequest.mailboxId),
          asc(semanticIndexRequest.kind)
        )
        .limit(options.limit)
  );
  const deadline = Date.now() + 55_000;
  const indexBudgetMs = 30_000;
  for (const request of pending) {
    if (deadline - Date.now() < indexBudgetMs) {
      break;
    }
    const leaseToken = crypto.randomUUID();
    const identity = and(
      eq(semanticIndexRequest.userId, request.userId),
      eq(semanticIndexRequest.mailboxId, request.mailboxId),
      eq(semanticIndexRequest.kind, request.kind)
    );
    const [claimed] = await db
      .update(semanticIndexRequest)
      .set({
        leaseExpiresAt: new Date(Date.now() + 120_000),
        leaseToken,
        mailBackfillStartedAt:
          request.kind === "mail" ? effectiveMailBackfillStart : undefined,
        ...(request.kind === "mail"
          ? {
              mailBackfillMessageIds: sql`case when ${initialMailRegistration} then ${semanticIndexRequest.mailBackfillMessageIds} end`,
              mailImportPageToken: sql`case when ${initialMailRegistration} then ${semanticIndexRequest.mailImportPageToken} end`,
              mailImportPendingIds: sql`case when ${initialMailRegistration} then ${semanticIndexRequest.mailImportPendingIds} else '[]'::jsonb end`,
              mailImportRequestedAt: sql`case when ${initialMailRegistration} then ${semanticIndexRequest.mailImportRequestedAt} end`,
              mailLiveSince: sql`coalesce(${semanticIndexRequest.mailLiveSince}, greatest(
                ${effectiveMailBackfillStart} + interval '1 millisecond',
                coalesce(${semanticIndexRequest.completedAt}, ${now.toISOString()}::timestamp),
                ${now.toISOString()}::timestamp - interval '5 minutes',
                ${semanticIndexRequest.requestedAt} - interval '90 seconds'
              ))`,
            }
          : {}),
      })
      .where(and(identity, eligible))
      .returning({
        ...getTableColumns(semanticIndexRequest),
        // Date would truncate the database timestamp to milliseconds.
        requestedAt: sql<string>`${semanticIndexRequest.requestedAt}::text`,
      });
    if (claimed === undefined) {
      continue;
    }
    const ownedLease = and(
      identity,
      eq(semanticIndexRequest.leaseToken, leaseToken),
      gt(
        semanticIndexRequest.leaseExpiresAt,
        sql`timezone('UTC', clock_timestamp())`
      )
    );
    let stage: "import" | "index" | "complete" = "import";
    let mailImportPendingIds: string[] | undefined;
    const startedAt = performance.now();
    let indexPhase: string | undefined;
    let phase: MailImportPhase | "billing" | "checkpoint" | undefined;
    let phaseAt = startedAt;
    let readMs = 0;
    let captureMs = 0;
    const recordPhase = (next?: typeof phase) => {
      const timestamp = performance.now();
      if (phase === "read" || phase === "list") {
        readMs += timestamp - phaseAt;
      } else if (phase === "capture") {
        captureMs += timestamp - phaseAt;
      }
      phase = next;
      phaseAt = timestamp;
    };
    let signal = AbortSignal.timeout(indexBudgetMs);
    try {
      const mailImportStartedAt =
        request.kind === "mail" && claimed.mailImportedAt === null
          ? claimed.mailImportRequestedAt
          : null;
      let imported = mailImportStartedAt === null;
      if (mailImportStartedAt !== null) {
        if (claimed.preparationPayer === null) {
          continue;
        }
        recordPhase("billing");
        const billing = await createMailboxAiBillingContext({
          externalId: `semantic-import:${crypto.randomUUID()}`,
          includedOnly: true,
          mailboxId: request.mailboxId,
          usageKind: "searchPreparation",
          userId: request.userId,
        });
        assertSearchPayer(billing, claimed.preparationPayer);
        const progress = await advanceSemanticMailImport({
          admittedCount: claimed.mailBackfillMessageIds?.length ?? 0,
          mailboxId: request.mailboxId,
          onInterrupted: (pendingIds) => {
            mailImportPendingIds = pendingIds;
          },
          onPhase: recordPhase,
          pageToken: claimed.mailImportPageToken,
          pendingIds: claimed.mailImportPendingIds,
          reservePage: async (page) => {
            const reserved = await reserveMailBackfillMessages({
              mailboxId: request.mailboxId,
              messageIds: page.pendingIds,
              operation: {
                kind: "import",
                leaseToken,
                pageToken: page.pageToken,
              },
              userId: request.userId,
            });
            return {
              admittedCount: reserved.admittedCount,
              pendingIds: reserved.messageIds,
            };
          },
          signal,
          startedAt: mailImportStartedAt,
          userId: request.userId,
        });
        if (!signal.aborted) {
          recordPhase("checkpoint");
        }
        const yieldAfterImport = deadline - Date.now() < indexBudgetMs;
        const checkpoint = await db
          .update(semanticIndexRequest)
          .set({
            ...(yieldAfterImport
              ? {
                  attemptCount: 0,
                  availableAt: new Date(),
                  lastError: null,
                  leaseExpiresAt: null,
                  leaseToken: null,
                }
              : {}),
            mailImportPageToken: progress.pageToken,
            mailImportPendingIds: progress.pendingIds,
            mailImportedAt: progress.complete ? new Date() : null,
          })
          .where(ownedLease)
          .returning({ kind: semanticIndexRequest.kind });
        if (checkpoint.length === 0) {
          continue;
        }
        if (yieldAfterImport) {
          result.processed += checkpoint.length;
          continue;
        }
        imported = progress.complete;
        signal = AbortSignal.timeout(indexBudgetMs);
      }
      signal.throwIfAborted();
      recordPhase();
      stage = "index";
      const [active] = await retryIdempotentDatabaseQuery(
        async () =>
          await db
            .select({ payer: semanticIndexRequest.preparationPayer })
            .from(semanticIndexRequest)
            .where(ownedLease)
      );
      if (
        active === undefined ||
        (request.kind !== "memory" && active.payer === null)
      ) {
        continue;
      }
      const coverage = await indexSemanticSources({
        kind: request.kind,
        leaseToken,
        mailboxId: request.mailboxId,
        onDiagnostics: ({ stages }) => {
          indexPhase = Object.entries(stages).find(
            ([, measurement]) => measurement.state === "failed"
          )?.[0];
        },
        payer: active.payer,
        signal,
        userId: request.userId,
      });
      stage = "complete";
      const complete = coverage.complete && imported;
      const finishedAt = new Date();
      const unchanged = sql`${semanticIndexRequest.requestedAt} = ${claimed.requestedAt}::timestamp`;
      const completed = await db
        .update(semanticIndexRequest)
        .set({
          attemptCount: 0,
          availableAt:
            complete && !eventDriven
              ? sql`case when ${unchanged} then ${finishedAt.toISOString()}::timestamp + interval '5 minutes'
                else ${finishedAt.toISOString()}::timestamp end`
              : finishedAt,
          completedAt: complete
            ? sql`case when ${unchanged}
                then greatest(${semanticIndexRequest.requestedAt}, ${finishedAt.toISOString()}::timestamp) end`
            : null,
          indexedSources: coverage.indexedSources,
          lastError: null,
          leaseExpiresAt: null,
          leaseToken: null,
          totalSources: coverage.totalSources,
        })
        .where(ownedLease)
        .returning({ kind: semanticIndexRequest.kind });
      result.processed += completed.length;
    } catch (error) {
      const failedPhase = phase;
      recordPhase();
      if (
        stage === "import" &&
        signal.aborted &&
        error === signal.reason &&
        mailImportPendingIds !== undefined
      ) {
        const resumed = await db
          .update(semanticIndexRequest)
          .set({
            attemptCount: 0,
            availableAt: new Date(),
            lastError: null,
            leaseExpiresAt: null,
            leaseToken: null,
            mailImportPendingIds,
          })
          .where(ownedLease)
          .returning({ kind: semanticIndexRequest.kind });
        result.processed += resumed.length;
        continue;
      }
      const failure = backgroundFailureTags(error, startedAt);
      let deferredUntil: number | undefined;
      if (
        error instanceof AiProviderDeferredError ||
        error instanceof GmailBackgroundQuotaDeferredError
      ) {
        deferredUntil = error.retryAt;
      } else if (
        !(error instanceof ORPCError) &&
        isGmailRateLimitedError(error)
      ) {
        deferredUntil =
          Date.now() + Math.max(1000, error.retryAfterMs ?? 60_000);
      } else if (
        isAiCreditAdmissionBusy(error) ||
        error instanceof SemanticSearchPreparationBusyError
      ) {
        deferredUntil = Date.now() + AI_ADMISSION_RETRY_MS;
      }
      if (deferredUntil !== undefined) {
        await db
          .update(semanticIndexRequest)
          .set({
            availableAt: new Date(deferredUntil),
            lastError: "Search preparation is waiting for capacity.",
            leaseExpiresAt: null,
            leaseToken: null,
            mailImportPendingIds,
          })
          .where(ownedLease);
        continue;
      }
      let accessRevoked = false;
      try {
        await assertAccessibleMailbox(request);
      } catch (accessError) {
        if (
          accessError instanceof ORPCError &&
          [401, 403, 404].includes(accessError.status)
        ) {
          accessRevoked = true;
        }
      }
      if (accessRevoked) {
        const cancelled = await db
          .delete(semanticIndexRequest)
          .where(ownedLease)
          .returning({ kind: semanticIndexRequest.kind });
        result.cancelled += cancelled.length;
        continue;
      }
      const expected =
        isTransientAiProviderError(error) ||
        (error instanceof ORPCError && error.status < 500);
      const delay = Math.min(
        3_600_000,
        30_000 * 2 ** Math.min(7, claimed.attemptCount)
      );
      const failed = await db
        .update(semanticIndexRequest)
        .set({
          attemptCount: sql`${semanticIndexRequest.attemptCount} + 1`,
          availableAt: new Date(Date.now() + delay),
          lastError: expected
            ? "Search preparation is waiting for access or available usage."
            : "Search preparation could not finish. It will retry.",
          leaseExpiresAt: null,
          leaseToken: null,
          mailImportPendingIds,
        })
        .where(ownedLease)
        .returning({ kind: semanticIndexRequest.kind });
      if (!expected) {
        reportError(new Error("Pending search preparation failed."), {
          ...failure,
          budgetSeconds: Math.ceil(indexBudgetMs / 1000),
          captureSeconds: Math.min(120, Math.floor(captureMs / 1000)),
          indexKind: request.kind,
          operation: "semantic-index:process-pending",
          phase: indexPhase ?? failedPhase,
          readSeconds: Math.min(120, Math.floor(readMs / 1000)),
          stage,
        });
      }
      result.failed += failed.length;
    }
  }
  return result;
};
