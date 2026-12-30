import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type { DatabaseExecutor } from "@quieter/database/client";
import { consumeRateLimit } from "@quieter/database/rate-limit";
import { retryIdempotentDatabaseQuery } from "@quieter/database/retry";
import {
  bulkMailBatch,
  bulkMailJob,
  mailboxChangeHead,
} from "@quieter/database/schema";
import {
  GmailBackgroundQuotaDeferredError,
  isGmailRateLimitedError,
} from "@quieter/gmail";
import { reportError } from "@quieter/observability";
import { and, asc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";

import { classifyGmailRequestError } from "../gmail-errors";
import {
  authorizeBulkMail,
  authorizeBulkMailMcpGrant,
} from "./bulk-job-access";
import {
  applyBulkMailBatch,
  getBulkMailGmailApplyQuotaUnits,
  getBulkMailProviderBatchSize,
  getBulkMailProviderTargetLimit,
  planBulkMailPage,
  validateBulkMailPlan,
} from "./bulk-job-provider";
import type {
  BulkMailBatchOutcome,
  BulkMailBatchResult,
  BulkMailProviderContext,
  BulkMailProviderPlan,
  BulkMailTarget,
} from "./bulk-job-provider";
import { gmailPlacementPlanQuota } from "./bulk-job-provider-gmail";
import { BulkMailWriteUnavailableError } from "./bulk-job-provider-model";
import type { BulkMailJobRow } from "./bulk-job-service";
import { flushBulkMailboxRefresh } from "./bulk-mail-refresh";

const runnable = ["preparing", "queued", "running", "stopping"] as const;
const leaseTimeMs = 180_000;
const maxRetries = 5;
const terminal = ["completed", "failed", "stopped"] as const;
const manifestRetentionMs = 30 * 24 * 60 * 60_000;
/** Every selected message is stored, so the messages count and not the search. */
const dailyTargetLimit = 2_000_000;
const cleanupBatchLimit = 250;

type JobLease = BulkMailJobRow & { leaseId: string; leasedUntil: Date };

type BulkMailRun = {
  mailboxId: string;
  runGmail: <T>(
    context: { mailboxId: string; emailAddress: string; quotaUnits: number },
    execute: () => Promise<T>
  ) => Promise<T>;
};

const eligibleLease = (now: Date) =>
  or(isNull(bulkMailJob.leasedUntil), lte(bulkMailJob.leasedUntil, now));

const runnableJobs = () =>
  or(
    inArray(bulkMailJob.status, runnable),
    and(eq(bulkMailJob.status, "paused"), eq(bulkMailJob.inFlight, true))
  );

/** Finished, or left alone. Both lose their message list after a while. */
const isRestingJob = () =>
  or(
    inArray(bulkMailJob.status, [...terminal, "ready"]),
    and(eq(bulkMailJob.status, "paused"), eq(bulkMailJob.inFlight, false))
  );

const hasExpiredTargets = () =>
  and(
    isRestingJob(),
    gt(bulkMailJob.batchCount, 0),
    lte(bulkMailJob.updatedAt, new Date(Date.now() - manifestRetentionMs))
  );

const ownedLease = (job: JobLease) =>
  and(
    eq(bulkMailJob.id, job.id),
    eq(bulkMailJob.mailboxId, job.mailboxId),
    eq(bulkMailJob.leaseId, job.leaseId)
  );

const claimBulkMailJob = async (mailboxId: string): Promise<JobLease | null> =>
  await db.transaction(async (tx) => {
    const [lock] = await tx.execute<{ acquired: boolean }>(
      sql`select pg_try_advisory_xact_lock(hashtextextended(${mailboxId}, 351341)) as acquired`
    );
    if (!lock?.acquired) {
      return null;
    }
    const now = new Date();
    const [active] = await tx
      .select({ id: bulkMailJob.id })
      .from(bulkMailJob)
      .where(
        and(
          eq(bulkMailJob.mailboxId, mailboxId),
          gt(bulkMailJob.leasedUntil, now)
        )
      )
      .limit(1);
    if (active !== undefined) {
      return null;
    }
    const [candidate] = await tx
      .select({ id: bulkMailJob.id })
      .from(bulkMailJob)
      .where(
        and(
          eq(bulkMailJob.mailboxId, mailboxId),
          runnableJobs(),
          lte(bulkMailJob.nextRunAt, now),
          eligibleLease(now)
        )
      )
      .orderBy(asc(bulkMailJob.nextRunAt), asc(bulkMailJob.createdAt))
      .limit(1)
      .for("update", { skipLocked: true });
    if (candidate === undefined) {
      return null;
    }
    const leaseId = crypto.randomUUID();
    const leasedUntil = new Date(now.getTime() + leaseTimeMs);
    const [claimed] = await tx
      .update(bulkMailJob)
      .set({ leaseId, leasedUntil })
      .where(eq(bulkMailJob.id, candidate.id))
      .returning();
    return claimed === undefined ? null : { ...claimed, leaseId, leasedUntil };
  });

const getNextBulkMailWake = async (mailboxId: string) => {
  const [[wake], [refresh]] = await Promise.all([
    db
      .select({
        active: sql<Date | null>`max(${bulkMailJob.leasedUntil})`.mapWith(
          bulkMailJob.leasedUntil
        ),
        next: sql<Date | null>`min(${bulkMailJob.nextRunAt}) filter (where ${runnableJobs()})`.mapWith(
          bulkMailJob.nextRunAt
        ),
        oldestRetained:
          sql<Date | null>`min(${bulkMailJob.updatedAt}) filter (where ${isRestingJob()} and ${bulkMailJob.batchCount} > 0)`.mapWith(
            bulkMailJob.updatedAt
          ),
      })
      .from(bulkMailJob)
      .where(eq(bulkMailJob.mailboxId, mailboxId)),
    db
      .select({ dueAt: mailboxChangeHead.bulkRefreshAt })
      .from(mailboxChangeHead)
      .where(eq(mailboxChangeHead.mailboxId, mailboxId)),
  ]);
  const nextRun = wake?.next?.getTime() ?? Number.POSITIVE_INFINITY;
  const oldestRetained =
    wake?.oldestRetained?.getTime() ?? Number.POSITIVE_INFINITY;
  const next = Math.min(
    Math.max(
      Math.min(nextRun, oldestRetained + manifestRetentionMs),
      wake?.active?.getTime() ?? 0
    ),
    refresh?.dueAt?.getTime() ?? Number.POSITIVE_INFINITY
  );
  return Number.isFinite(next) ? Math.max(Date.now() + 500, next) : null;
};

const pruneBulkMailManifest = async (mailboxId: string) => {
  await db.transaction(async (tx) => {
    const [expired] = await tx
      .select({ id: bulkMailJob.id })
      .from(bulkMailJob)
      .where(and(eq(bulkMailJob.mailboxId, mailboxId), hasExpiredTargets()))
      .orderBy(asc(bulkMailJob.updatedAt))
      .limit(1)
      .for("update", { skipLocked: true });
    if (expired === undefined) {
      return;
    }
    // Nobody came back to it, and without its list it can no longer start.
    await tx
      .update(bulkMailJob)
      .set({ status: "stopped" })
      .where(
        and(
          eq(bulkMailJob.id, expired.id),
          inArray(bulkMailJob.status, ["ready", "paused"])
        )
      );
    const sequences = tx
      .select({ sequence: bulkMailBatch.sequence })
      .from(bulkMailBatch)
      .where(eq(bulkMailBatch.jobId, expired.id))
      .orderBy(asc(bulkMailBatch.sequence))
      .limit(cleanupBatchLimit);
    const removed = await tx
      .delete(bulkMailBatch)
      .where(
        and(
          eq(bulkMailBatch.jobId, expired.id),
          inArray(bulkMailBatch.sequence, sequences)
        )
      )
      .returning({ sequence: bulkMailBatch.sequence });
    if (removed.length < cleanupBatchLimit) {
      await tx
        .update(bulkMailJob)
        .set({ batchCount: 0 })
        .where(eq(bulkMailJob.id, expired.id));
    }
  });
};

export const listDueBulkMailboxes = async () => {
  const now = new Date();
  const [jobs, expired, refreshes] = await Promise.all([
    retryIdempotentDatabaseQuery(
      async () =>
        await db
          .select({ mailboxId: bulkMailJob.mailboxId })
          .from(bulkMailJob)
          .where(
            and(
              runnableJobs(),
              lte(bulkMailJob.nextRunAt, now),
              eligibleLease(now)
            )
          )
          .groupBy(bulkMailJob.mailboxId)
          .orderBy(sql`min(${bulkMailJob.nextRunAt})`)
          .limit(32)
    ),
    // A mailbox where nothing else happens has no alarm for its cleanup.
    retryIdempotentDatabaseQuery(
      async () =>
        await db
          .select({ mailboxId: bulkMailJob.mailboxId })
          .from(bulkMailJob)
          .where(hasExpiredTargets())
          .groupBy(bulkMailJob.mailboxId)
          .limit(32)
    ),
    retryIdempotentDatabaseQuery(
      async () =>
        await db
          .select({ mailboxId: mailboxChangeHead.mailboxId })
          .from(mailboxChangeHead)
          .where(lte(mailboxChangeHead.bulkRefreshAt, now))
          .orderBy(asc(mailboxChangeHead.bulkRefreshAt))
          .limit(32)
    ),
  ]);
  return [
    ...new Set(
      [...jobs, ...expired, ...refreshes].map(({ mailboxId }) => mailboxId)
    ),
  ];
};

const dismissBulkMailLease = async (
  job: JobLease,
  patch: Partial<typeof bulkMailJob.$inferInsert> = {},
  keepStopping = false
) => {
  await db
    .update(bulkMailJob)
    .set({
      ...patch,
      inFlight: false,
      leaseId: null,
      leasedUntil: null,
      status: sql`case
        when ${bulkMailJob.status} = 'stopping' then ${keepStopping ? "stopping" : "stopped"}
        when ${patch.status ?? job.status} in ('completed', 'failed') then ${patch.status ?? job.status}
        when ${bulkMailJob.status} = 'paused' then 'paused'
        else ${patch.status ?? job.status}
      end`,
      updatedAt: new Date(),
    })
    .where(ownedLease(job));
};

const uncertainBulkMailBatch = (count: number): BulkMailBatchOutcome => ({
  changed: 0,
  failed: 0,
  skipped: 0,
  uncertain: count,
});

const terminateBulkMailJob = async (
  job: JobLease,
  status: "failed" | "stopped",
  error?: string
) => {
  const partialRestore = Number(
    job.batchProgress?.restoreHistoryId !== undefined
  );
  await dismissBulkMailLease(job, {
    batchProgress: null,
    cursor: null,
    error: error ?? null,
    processed: job.processed + partialRestore,
    status,
    uncertain: job.uncertain + partialRestore,
  });
};

const finishBulkMailBatch = async (
  job: JobLease,
  outcome: BulkMailBatchOutcome,
  remaining: number
) => {
  const processed =
    outcome.changed + outcome.skipped + outcome.failed + outcome.uncertain;
  if (processed <= 0 || processed > remaining) {
    throw new Error("Bulk mail batch returned an invalid processed count.");
  }
  const batchFinished = processed === remaining;
  const nextBatch = job.nextBatch + Number(batchFinished);
  await dismissBulkMailLease(job, {
    batchProgress: batchFinished
      ? null
      : { offset: (job.batchProgress?.offset ?? 0) + processed },
    changed: job.changed + outcome.changed,
    error: null,
    failed: job.failed + outcome.failed,
    nextBatch,
    nextRunAt: new Date(),
    processed: job.processed + processed,
    retries: 0,
    skipped: job.skipped + outcome.skipped,
    status: nextBatch === job.batchCount ? "completed" : "running",
    uncertain: job.uncertain + outcome.uncertain,
  });
};

const persistBulkMailPage = async (
  job: JobLease,
  input: BulkMailProviderPlan,
  page: Awaited<ReturnType<typeof planBulkMailPage>>
) => {
  const candidates = new Map(
    page.targets.map(({ id, threadId }) => [id, threadId ?? null])
  );
  for (const id of input.scope.excludedMessageIds) {
    candidates.delete(id);
  }

  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ status: bulkMailJob.status })
      .from(bulkMailJob)
      .where(ownedLease(job))
      .for("update");
    if (current === undefined) {
      return;
    }
    const now = new Date();
    if (current.status === "stopping") {
      await tx
        .update(bulkMailJob)
        .set({
          cursor: null,
          leaseId: null,
          leasedUntil: null,
          status: "stopped",
          updatedAt: now,
        })
        .where(ownedLease(job));
      return;
    }
    const ids = [...candidates.keys()];
    if (job.batchCount > 0 && ids.length > 0) {
      const sealed = await tx
        .select({ targets: bulkMailBatch.targets })
        .from(bulkMailBatch)
        .where(
          and(
            eq(bulkMailBatch.jobId, job.id),
            sql`${bulkMailBatch.targets} ?| ARRAY[${sql.join(
              ids.map((id) => sql`${id}`),
              sql`, `
            )}]::text[]`
          )
        );
      for (const { targets } of sealed) {
        for (const id of Object.keys(targets)) {
          candidates.delete(id);
        }
      }
    }
    const unavailable = page.unavailable ?? 0;
    const matched = job.matched + candidates.size + unavailable;
    if (matched > getBulkMailProviderTargetLimit(input)) {
      throw new ORPCError("BAD_REQUEST", {
        message:
          input.scope.selection === "conversations"
            ? "This selection includes too much conversation history. Select fewer conversations."
            : "Too many messages match this action. Narrow your search.",
      });
    }
    if (candidates.size > 0) {
      const { allowed } = await consumeRateLimit(
        {
          cost: candidates.size,
          key: `bulk-mail-targets:${job.userId}`,
          limit: dailyTargetLimit,
          windowMs: 24 * 60 * 60_000,
        },
        tx
      );
      if (!allowed) {
        throw new ORPCError("TOO_MANY_REQUESTS", {
          message: "You selected very many messages today. Try again tomorrow.",
        });
      }
    }
    const batchSize = getBulkMailProviderBatchSize(input);
    let { batchCount } = job;
    if (
      input.scope.selection === "conversations" &&
      batchCount > 0 &&
      candidates.size > 0
    ) {
      const lastBatch = and(
        eq(bulkMailBatch.jobId, job.id),
        eq(bulkMailBatch.sequence, batchCount - 1)
      );
      const [last] = await tx
        .select({ targets: bulkMailBatch.targets })
        .from(bulkMailBatch)
        .where(lastBatch);
      if (last !== undefined) {
        const available = Math.max(
          0,
          batchSize - Object.keys(last.targets).length
        );
        const appended = [...candidates.entries()].slice(0, available);
        if (appended.length > 0) {
          await tx
            .update(bulkMailBatch)
            .set({
              targets: { ...last.targets, ...Object.fromEntries(appended) },
            })
            .where(lastBatch);
          for (const [id] of appended) {
            candidates.delete(id);
          }
        }
      }
    }
    const targets = [...candidates.entries()];
    const batches: (typeof bulkMailBatch.$inferInsert)[] = [];
    for (let offset = 0; offset < targets.length; offset += batchSize) {
      batches.push({
        jobId: job.id,
        sequence: batchCount,
        targets: Object.fromEntries(targets.slice(offset, offset + batchSize)),
      });
      batchCount += 1;
    }
    if (batches.length > 0) {
      await tx.insert(bulkMailBatch).values(batches);
    }
    let status: BulkMailJobRow["status"] = "preparing";
    if (page.nextCursor === null) {
      if (batchCount === 0) {
        status = "completed";
      } else {
        status =
          job.autoStart &&
          (job.autoStartLimit === null || matched <= job.autoStartLimit)
            ? "queued"
            : "ready";
      }
    }
    await tx
      .update(bulkMailJob)
      .set({
        batchCount,
        cursor: page.nextCursor,
        error: null,
        gmailHistoryId: job.gmailHistoryId ?? page.gmailHistoryId ?? null,
        leaseId: null,
        leasedUntil: null,
        matched,
        nextRunAt: now,
        processed: job.processed + unavailable,
        retries: 0,
        skipped: job.skipped + unavailable,
        status,
        updatedAt: now,
      })
      .where(ownedLease(job));
  });
};

const retryBulkMailJob = async (
  job: JobLease,
  retryAt?: number,
  message?: string
) => {
  const retries = job.retries + 1;
  const wait = Math.min(300_000, 2 ** retries * 1000);
  await dismissBulkMailLease(
    job,
    {
      error: message ?? null,
      nextRunAt: new Date(
        Math.max(Date.now() + wait + Math.random() * 1000, retryAt ?? 0)
      ),
      retries,
      status: job.status,
    },
    job.batchProgress?.restoreHistoryId !== undefined
  );
};

const deferBulkMailJob = async (
  job: JobLease,
  retryAt: number,
  message?: string
) => {
  await dismissBulkMailLease(
    job,
    {
      error: message ?? null,
      nextRunAt: new Date(Math.max(Date.now() + 500, retryAt)),
      status: job.status,
    },
    job.batchProgress?.restoreHistoryId !== undefined
  );
};

const applyJobStep = async (
  job: JobLease,
  plan: BulkMailProviderPlan,
  run: BulkMailRun["runGmail"]
) => {
  const [batch] = await db
    .select({ targets: bulkMailBatch.targets })
    .from(bulkMailBatch)
    .where(
      and(
        eq(bulkMailBatch.jobId, job.id),
        eq(bulkMailBatch.sequence, job.nextBatch)
      )
    )
    .limit(1);
  if (batch === undefined) {
    throw new Error("Missing sealed bulk mail batch.");
  }
  const offset = job.batchProgress?.offset ?? 0;
  const targets: BulkMailTarget[] = Object.entries(batch.targets)
    .slice(offset)
    .map(([id, threadId]) => ({
      id,
      ...(threadId === null ? {} : { threadId }),
    }));
  if (job.inFlight) {
    await finishBulkMailBatch(
      job,
      uncertainBulkMailBatch(job.batchProgress?.attemptCount ?? targets.length),
      targets.length
    );
    return;
  }

  let writeAttempted = false;
  const beforeWrite = async (
    database: DatabaseExecutor = db,
    attemptCount = targets.length
  ) => {
    const [started] = await database
      .update(bulkMailJob)
      .set({
        batchProgress: {
          ...job.batchProgress,
          attemptCount,
          offset,
        },
        inFlight: true,
        status: "running",
      })
      .where(
        and(
          ownedLease(job),
          gt(bulkMailJob.leasedUntil, new Date()),
          inArray(bulkMailJob.status, ["queued", "running"])
        )
      )
      .returning({ id: bulkMailJob.id });
    if (started === undefined) {
      throw new BulkMailWriteUnavailableError(
        "The bulk action is no longer running."
      );
    }
    writeAttempted = true;
  };

  const apply = async () =>
    await applyBulkMailBatch({
      ...plan,
      beforeWrite,
      gmailHistoryId: job.gmailHistoryId,
      leaseUntil: job.leasedUntil,
      restoreHistoryId: job.batchProgress?.restoreHistoryId,
      targets,
    });
  let outcome: BulkMailBatchResult;
  try {
    outcome =
      plan.context.provider === "gmail"
        ? await run(
            {
              ...plan.context,
              quotaUnits: getBulkMailGmailApplyQuotaUnits(plan),
            },
            apply
          )
        : await apply();
  } catch (error) {
    if (error instanceof BulkMailWriteUnavailableError) {
      await dismissBulkMailLease(
        job,
        {},
        job.batchProgress?.restoreHistoryId !== undefined
      );
      return;
    }
    if (!writeAttempted) {
      throw error;
    }

    // A hosted rollback also rolls back the write marker. Resolve a lost
    // commit response using the durable marker before deciding to retry.
    const current = await db
      .select({
        batchProgress: bulkMailJob.batchProgress,
        inFlight: bulkMailJob.inFlight,
      })
      .from(bulkMailJob)
      .where(ownedLease(job))
      .catch((readError: unknown) => {
        reportError(readError, {
          operation: "bulk-mail-job:read-write-marker",
        });
        return [];
      });
    const [durable] = current;
    if (durable === undefined) {
      return;
    }
    if (
      !durable.inFlight ||
      error instanceof GmailBackgroundQuotaDeferredError ||
      (isGmailRateLimitedError(error) && error.status < 500)
    ) {
      throw error;
    }
    reportError(error, { operation: "bulk-mail-job:apply" });
    outcome = uncertainBulkMailBatch(
      durable.batchProgress?.attemptCount ?? targets.length
    );
  }
  try {
    if ("restoreHistoryId" in outcome) {
      await dismissBulkMailLease(
        job,
        {
          batchProgress: { offset, restoreHistoryId: outcome.restoreHistoryId },
          error: null,
          nextRunAt: new Date(),
          retries: 0,
          status: "running",
        },
        true
      );
    } else {
      await finishBulkMailBatch(job, outcome, targets.length);
    }
  } catch (error) {
    // Leave the marker in place for lease recovery when saving a result fails.
    reportError(error, { operation: "bulk-mail-job:save-result" });
  }
};

const runClaimedJob = async (job: JobLease, run: BulkMailRun["runGmail"]) => {
  try {
    if (job.status === "stopping" && !job.inFlight) {
      await terminateBulkMailJob(job, "stopped");
      return;
    }
    if (job.mcpClientId !== null && job.mcpConsentId !== null) {
      await authorizeBulkMailMcpGrant({
        action: job.action,
        mailboxId: job.mailboxId,
        mcpClientId: job.mcpClientId,
        mcpConsentId: job.mcpConsentId,
        userId: job.userId,
      });
    }
    const context: BulkMailProviderContext = await authorizeBulkMail(job);
    if (
      context.provider !== job.provider ||
      context.emailAddress !== job.emailAddress
    ) {
      throw new ORPCError("CONFLICT", {
        message: "The mailbox changed. Start a new bulk action.",
      });
    }
    const plan = {
      action: job.action,
      context,
      cutoffAt: job.createdAt,
      scope: job.scope,
    };
    if (job.status !== "preparing") {
      await applyJobStep(job, plan, run);
      return;
    }
    const prepare = async () => {
      if (job.cursor === null) {
        await validateBulkMailPlan(plan);
      }
      return await planBulkMailPage({ ...plan, cursor: job.cursor });
    };
    const page =
      context.provider === "gmail"
        ? await run(
            {
              ...context,
              quotaUnits:
                plan.scope.selection === "conversations"
                  ? gmailPlacementPlanQuota
                  : 90,
            },
            prepare
          )
        : await prepare();
    await persistBulkMailPage(job, plan, page);
  } catch (error) {
    if (error instanceof GmailBackgroundQuotaDeferredError) {
      await deferBulkMailJob(job, error.retryAt);
      return;
    }
    if (
      isGmailRateLimitedError(error) &&
      (job.status === "preparing" || error.status < 500)
    ) {
      const failure = classifyGmailRequestError(error, {
        automaticRetry: true,
      });
      await deferBulkMailJob(
        job,
        Date.now() + (error.retryAfterMs ?? 60_000),
        failure?.message
      );
      return;
    }
    if (error instanceof ORPCError) {
      if (error.code === "MAILBOX_SCOPE_REPAIR_REQUIRED") {
        await retryBulkMailJob(job, Date.now() + 60_000, error.message);
        return;
      }
      await terminateBulkMailJob(job, "failed", error.message);
      return;
    }
    reportError(error, { operation: "bulk-mail-job:step" });
    const failure = classifyGmailRequestError(error, { automaticRetry: true });
    const outage =
      failure?.code === "MAIL_PROVIDER_UNAVAILABLE" ? failure : undefined;
    if (job.retries < maxRetries) {
      const delay = outage?.data.retryAfter;
      await retryBulkMailJob(
        job,
        delay === undefined ? undefined : Date.now() + delay * 1000,
        outage?.message
      );
      return;
    }
    let message = "This bulk action could not continue.";
    if (outage !== undefined) {
      message = "Gmail was temporarily unavailable. The bulk action stopped.";
    } else if (failure?.code === "FORBIDDEN") {
      ({ message } = failure);
    }
    await terminateBulkMailJob(job, "failed", message);
  }
};

export const runBulkMailJobPage = async ({
  mailboxId,
  runGmail,
}: BulkMailRun) => {
  await flushBulkMailboxRefresh(mailboxId);
  const job = await claimBulkMailJob(mailboxId);
  if (job === null) {
    await pruneBulkMailManifest(mailboxId);
  } else {
    await runClaimedJob(job, runGmail);
  }
  return { nextWakeAt: await getNextBulkMailWake(mailboxId) };
};
