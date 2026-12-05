import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type { DatabaseExecutor } from "@quieter/database/client";
import { bulkMailBatch, bulkMailJob } from "@quieter/database/schema";
import {
  GmailBackgroundQuotaDeferredError,
  isGmailRateLimitedError,
} from "@quieter/gmail";
import { reportError } from "@quieter/observability";
import { and, asc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";

import {
  authorizeBulkMail,
  authorizeBulkMailMcpGrant,
} from "./bulk-job-access";
import {
  applyBulkMailBatch,
  getBulkMailProviderBatchSize,
  getBulkMailProviderTargetLimit,
  planBulkMailPage,
  validateBulkMailPlan,
} from "./bulk-job-provider";
import type {
  BulkMailBatchOutcome,
  BulkMailProviderContext,
  BulkMailProviderPlan,
  BulkMailTarget,
} from "./bulk-job-provider";
import type { BulkMailJobRow } from "./bulk-job-service";

const runnable = ["preparing", "queued", "running", "stopping"] as const;
const leaseTimeMs = 180_000;
const maxRetries = 5;
const terminal = ["completed", "failed", "stopped"] as const;
const manifestRetentionMs = 30 * 24 * 60 * 60_000;
const cleanupBatchLimit = 250;

type JobLease = BulkMailJobRow & { leaseId: string };

class BulkMailLeaseUnavailableError extends Error {
  override name = "BulkMailLeaseUnavailableError";
}

type BulkMailRun = {
  mailboxId: string;
  runGmail: <T>(
    context: { mailboxId: string; emailAddress: string },
    execute: () => Promise<T>
  ) => Promise<T>;
};

const eligibleLease = (now: Date) =>
  or(isNull(bulkMailJob.leasedUntil), lte(bulkMailJob.leasedUntil, now));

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
          inArray(bulkMailJob.status, runnable),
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
    const [claimed] = await tx
      .update(bulkMailJob)
      .set({ leaseId, leasedUntil: new Date(now.getTime() + leaseTimeMs) })
      .where(eq(bulkMailJob.id, candidate.id))
      .returning();
    return claimed === undefined ? null : { ...claimed, leaseId };
  });

const getNextBulkMailWake = async (mailboxId: string) => {
  const [wake] = await db
    .select({
      active: sql<Date | null>`max(${bulkMailJob.leasedUntil})`.mapWith(
        bulkMailJob.leasedUntil
      ),
      next: sql<Date | null>`min(${bulkMailJob.nextRunAt}) filter (where ${bulkMailJob.status} in ('preparing','queued','running','stopping'))`.mapWith(
        bulkMailJob.nextRunAt
      ),
      oldestRetained:
        sql<Date | null>`min(${bulkMailJob.updatedAt}) filter (where ${inArray(bulkMailJob.status, terminal)} and ${bulkMailJob.batchCount} > 0)`.mapWith(
          bulkMailJob.updatedAt
        ),
    })
    .from(bulkMailJob)
    .where(eq(bulkMailJob.mailboxId, mailboxId));
  const nextRun = wake?.next?.getTime() ?? Number.POSITIVE_INFINITY;
  const oldestRetained =
    wake?.oldestRetained?.getTime() ?? Number.POSITIVE_INFINITY;
  const next = Math.min(nextRun, oldestRetained + manifestRetentionMs);
  return Number.isFinite(next)
    ? Math.max(Date.now() + 500, next, wake?.active?.getTime() ?? 0)
    : null;
};

const pruneBulkMailManifest = async (mailboxId: string) => {
  await db.transaction(async (tx) => {
    const [expired] = await tx
      .select({ id: bulkMailJob.id })
      .from(bulkMailJob)
      .where(
        and(
          eq(bulkMailJob.mailboxId, mailboxId),
          inArray(bulkMailJob.status, terminal),
          gt(bulkMailJob.batchCount, 0),
          lte(bulkMailJob.updatedAt, new Date(Date.now() - manifestRetentionMs))
        )
      )
      .orderBy(asc(bulkMailJob.updatedAt))
      .limit(1)
      .for("update", { skipLocked: true });
    if (expired === undefined) {
      return;
    }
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
  const due = await db
    .select({ mailboxId: bulkMailJob.mailboxId })
    .from(bulkMailJob)
    .where(
      and(
        inArray(bulkMailJob.status, runnable),
        lte(bulkMailJob.nextRunAt, now),
        eligibleLease(now)
      )
    )
    .groupBy(bulkMailJob.mailboxId)
    .orderBy(sql`min(${bulkMailJob.nextRunAt})`)
    .limit(32);
  return due.map(({ mailboxId }) => mailboxId);
};

const dismissBulkMailLease = async (
  job: JobLease,
  patch: Partial<typeof bulkMailJob.$inferInsert> = {}
) => {
  await db
    .update(bulkMailJob)
    .set({
      ...patch,
      inFlight: false,
      leaseId: null,
      leasedUntil: null,
      status: sql`case
        when ${bulkMailJob.status} = 'stopping' then 'stopped'
        when ${patch.status ?? job.status} = 'completed' then 'completed'
        when ${bulkMailJob.status} = 'paused' then 'paused'
        else ${patch.status ?? job.status}
      end`,
      updatedAt: new Date(),
    })
    .where(ownedLease(job));
};

const finishBulkMailBatch = async (
  job: JobLease,
  outcome: BulkMailBatchOutcome
) => {
  const nextBatch = job.nextBatch + 1;
  await dismissBulkMailLease(job, {
    changed: job.changed + outcome.changed,
    error: null,
    failed: job.failed + outcome.failed,
    nextBatch,
    nextRunAt: new Date(),
    processed:
      job.processed +
      outcome.changed +
      outcome.skipped +
      outcome.failed +
      outcome.uncertain,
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
    const matched = job.matched + candidates.size;
    if (matched > getBulkMailProviderTargetLimit(input)) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Too many messages match this action. Narrow your search.",
      });
    }
    const targets = [...candidates.entries()];
    const batchSize = getBulkMailProviderBatchSize(input);
    let { batchCount } = job;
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
      if (matched === 0) {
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
        retries: 0,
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
  await dismissBulkMailLease(job, {
    error: message ?? null,
    nextRunAt: new Date(
      Math.max(Date.now() + wait + Math.random() * 1000, retryAt ?? 0)
    ),
    retries,
    status: job.status,
  });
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
  const targets: BulkMailTarget[] = Object.entries(batch.targets).map(
    ([id, threadId]) => ({ id, ...(threadId === null ? {} : { threadId }) })
  );
  const uncertain = {
    changed: 0,
    failed: 0,
    skipped: 0,
    uncertain: targets.length,
  };
  if (job.inFlight) {
    await finishBulkMailBatch(job, uncertain);
    return;
  }
  if (job.status === "stopping") {
    await dismissBulkMailLease(job);
    return;
  }

  let writeAttempted = false;
  const beforeWrite = async (database: DatabaseExecutor = db) => {
    const [started] = await database
      .update(bulkMailJob)
      .set({ inFlight: true, status: "running" })
      .where(
        and(
          ownedLease(job),
          gt(bulkMailJob.leasedUntil, new Date()),
          inArray(bulkMailJob.status, ["queued", "running"])
        )
      )
      .returning({ id: bulkMailJob.id });
    if (started === undefined) {
      throw new BulkMailLeaseUnavailableError(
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
      targets,
    });
  try {
    const outcome =
      plan.context.provider === "gmail"
        ? await run(plan.context, apply)
        : await apply();
    await finishBulkMailBatch(job, outcome);
  } catch (error) {
    if (error instanceof BulkMailLeaseUnavailableError) {
      if (writeAttempted) {
        await finishBulkMailBatch(job, uncertain);
      } else {
        await dismissBulkMailLease(job);
      }
      return;
    }
    if (
      !writeAttempted ||
      error instanceof GmailBackgroundQuotaDeferredError ||
      (isGmailRateLimitedError(error) && error.status < 500)
    ) {
      throw error;
    }
    reportError(error, { operation: "bulk-mail-job:apply" });
    await finishBulkMailBatch(job, uncertain);
  }
};

const runClaimedJob = async (job: JobLease, run: BulkMailRun["runGmail"]) => {
  try {
    if (job.status === "stopping" && !job.inFlight) {
      await dismissBulkMailLease(job);
      return;
    }
    if (job.mcpClientId !== null && job.mcpConsentId !== null) {
      await authorizeBulkMailMcpGrant({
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
        ? await run(context, prepare)
        : await prepare();
    await persistBulkMailPage(job, plan, page);
  } catch (error) {
    if (error instanceof GmailBackgroundQuotaDeferredError) {
      await retryBulkMailJob(job, error.retryAt);
      return;
    }
    if (
      isGmailRateLimitedError(error) &&
      (job.status === "preparing" || error.status < 500)
    ) {
      await retryBulkMailJob(job, Date.now() + (error.retryAfterMs ?? 60_000));
      return;
    }
    if (error instanceof ORPCError) {
      if (error.code === "MAILBOX_SCOPE_REPAIR_REQUIRED") {
        await retryBulkMailJob(job, Date.now() + 60_000, error.message);
        return;
      }
      await dismissBulkMailLease(job, {
        error: error.message,
        status: "failed",
      });
      return;
    }
    reportError(error, { operation: "bulk-mail-job:step" });
    if (job.retries < maxRetries) {
      await retryBulkMailJob(job);
      return;
    }
    await dismissBulkMailLease(job, {
      error: "This bulk action could not continue.",
      status: "failed",
    });
  }
};

export const runBulkMailJobPage = async ({
  mailboxId,
  runGmail,
}: BulkMailRun) => {
  const job = await claimBulkMailJob(mailboxId);
  if (job === null) {
    await pruneBulkMailManifest(mailboxId);
  } else {
    await runClaimedJob(job, runGmail);
  }
  return { nextWakeAt: await getNextBulkMailWake(mailboxId) };
};
