import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type { DatabaseExecutor } from "@quieter/database/client";
import { bulkMailJob } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import type {
  BulkMailControl,
  BulkMailJob,
  BulkMailPlacementTargets,
  BulkMailScope,
  bulkMailPrepareSchema,
} from "@quieter/mail/bulk-jobs";
import { and, desc, eq, inArray, not, or } from "drizzle-orm";
import type { z } from "zod";

import { consumeRateLimit } from "../abuse-protection";
import { enqueueMailDispatch } from "../mail-dispatch";
import { assertAccessibleMailbox } from "../mailbox/service";
import {
  authorizeBulkMail,
  authorizeBulkMailMcpGrant,
  isBulkMailQuarantine,
} from "./bulk-job-access";
import { getBulkMailGmailBaseline } from "./bulk-job-provider";

export type BulkMailJobRow = typeof bulkMailJob.$inferSelect;
type BulkMailPrepare = z.infer<typeof bulkMailPrepareSchema>;
type JobKey = {
  jobId: string;
  mailboxId: string;
  mcpClientId?: string;
  mcpConsentId?: string;
  userId: string;
};

export const bulkMailJobView = (job: BulkMailJobRow): BulkMailJob => ({
  action: job.action,
  changed: job.changed,
  createdAt: job.createdAt.toISOString(),
  cutoffAt: job.createdAt.toISOString(),
  error: job.error,
  failed: job.failed,
  id: job.id,
  inFlight: job.inFlight,
  mailboxId: job.mailboxId,
  matched: job.matched,
  processed: job.processed,
  retryAt:
    (job.status === "preparing" ||
      job.status === "queued" ||
      job.status === "running") &&
    job.nextRunAt.getTime() > Date.now()
      ? job.nextRunAt.toISOString()
      : null,
  scope: job.scope,
  skipped: job.skipped,
  status: job.status,
  uncertain: job.uncertain,
  updatedAt: job.updatedAt.toISOString(),
});

const jobOwner = ({
  jobId,
  mailboxId,
  mcpClientId,
  mcpConsentId,
  userId,
}: JobKey) =>
  and(
    eq(bulkMailJob.id, jobId),
    eq(bulkMailJob.mailboxId, mailboxId),
    eq(bulkMailJob.userId, userId),
    mcpClientId === undefined
      ? undefined
      : and(
          eq(bulkMailJob.mcpClientId, mcpClientId),
          eq(bulkMailJob.mcpConsentId, mcpConsentId ?? "")
        )
  );

const jobNotFound = () =>
  new ORPCError("NOT_FOUND", { message: "Bulk action not found." });

const enqueueBulkMail = async (tx: DatabaseExecutor, mailboxId: string) =>
  await enqueueMailDispatch(tx, {
    kind: "maintenance",
    scopeKey: mailboxId,
    task: "bulk-mail-jobs",
  });

const assertBulkJobsEnabled = () => {
  if (serverEnv.QUIETER_SELF_HOSTED === true) {
    throw new ORPCError("FORBIDDEN", {
      message: "Background bulk actions are unavailable on this installation.",
    });
  }
};

/** Jobs keep their selection, and Free accounts can start them too. */
const DAILY_BULK_SELECTION_KILOBYTES = 20_000;

export const prepareBulkMailJob = async (
  input: BulkMailPrepare & {
    maxAutoStartMatched?: number;
    mcpClientId?: string;
    mcpConsentId?: string;
    selectedThreads?: BulkMailPlacementTargets;
    userId: string;
  }
): Promise<BulkMailJob> => {
  assertBulkJobsEnabled();
  const submittedAt = new Date();
  const { action, mailboxId, mcpClientId, requestId, selectedThreads, userId } =
    input;
  let mcpConsentId: string | null = null;
  if (mcpClientId !== undefined) {
    if (input.mcpConsentId === undefined) {
      throw new ORPCError("FORBIDDEN", {
        message: "Reconnect this app to continue.",
      });
    }
    mcpConsentId = await authorizeBulkMailMcpGrant({
      action,
      mailboxId,
      mcpClientId,
      mcpConsentId: input.mcpConsentId,
      userId,
    });
  }
  const context = await authorizeBulkMail({ action, mailboxId, userId });
  if (
    selectedThreads !== undefined &&
    (context.provider !== "gmail" ||
      mcpClientId !== undefined ||
      (action.kind !== "done" && action.kind !== "return-to-inbox"))
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: "This action is unavailable for the selected conversations.",
    });
  }
  if (mcpClientId !== undefined && context.provider === "gmail") {
    throw new ORPCError("FORBIDDEN", {
      data: { kind: "mcp-gmail-bulk-unavailable", mailboxId },
      message: "Open this mailbox in Quieter to run a bulk action.",
    });
  }
  const gmailHistoryId = await getBulkMailGmailBaseline(context);
  const now = new Date();
  const autoStart = input.autoStart === true && !isBulkMailQuarantine(action);
  const scope: BulkMailScope =
    selectedThreads === undefined
      ? input.scope
      : { ...input.scope, selection: "conversations" };
  const cursor =
    selectedThreads === undefined ? null : JSON.stringify(selectedThreads);
  return await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(bulkMailJob)
      .values({
        ...context,
        action,
        autoStart,
        autoStartLimit: input.maxAutoStartMatched ?? null,
        createdAt: selectedThreads === undefined ? now : submittedAt,
        cursor,
        gmailHistoryId,
        id: requestId,
        mcpClientId,
        mcpConsentId,
        nextRunAt: now,
        scope,
        status: "preparing",
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning();
    if (created !== undefined) {
      const { allowed } = await consumeRateLimit(
        {
          cost: Math.ceil(
            (JSON.stringify(scope).length + (cursor?.length ?? 0)) / 1000
          ),
          key: `bulk-mail:${userId}`,
          limit: DAILY_BULK_SELECTION_KILOBYTES,
          windowMs: 86_400_000,
        },
        tx
      );
      if (!allowed) {
        throw new ORPCError("TOO_MANY_REQUESTS", {
          message: "You started many bulk actions today. Try again tomorrow.",
        });
      }
      await enqueueBulkMail(tx, mailboxId);
      return bulkMailJobView(created);
    }
    const [existing] = await tx
      .select()
      .from(bulkMailJob)
      .where(
        jobOwner({
          jobId: requestId,
          mailboxId,
          mcpClientId,
          mcpConsentId: mcpConsentId ?? undefined,
          userId,
        })
      )
      .limit(1);
    if (existing === undefined) {
      throw jobNotFound();
    }
    return bulkMailJobView(existing);
  });
};

export const listBulkMailJobs = async (input: {
  mailboxId: string;
  userId: string;
}) => {
  await assertAccessibleMailbox(input);
  const owner = and(
    eq(bulkMailJob.mailboxId, input.mailboxId),
    eq(bulkMailJob.userId, input.userId)
  );
  const isTerminal = inArray(bulkMailJob.status, [
    "completed",
    "failed",
    "stopped",
  ]);
  const newestFirst = [desc(bulkMailJob.createdAt), desc(bulkMailJob.id)];
  const recentHistoryIds = db
    .select({ id: bulkMailJob.id })
    .from(bulkMailJob)
    .where(and(owner, isTerminal))
    .orderBy(...newestFirst)
    .limit(30);
  const rows = await db
    .select()
    .from(bulkMailJob)
    .where(
      and(owner, or(not(isTerminal), inArray(bulkMailJob.id, recentHistoryIds)))
    )
    .orderBy(...newestFirst);
  return rows.map(bulkMailJobView);
};

export const getBulkMailJob = async (input: JobKey) => {
  if (input.mcpClientId !== undefined && input.mcpConsentId !== undefined) {
    await authorizeBulkMailMcpGrant({
      mailboxId: input.mailboxId,
      mcpClientId: input.mcpClientId,
      mcpConsentId: input.mcpConsentId,
      userId: input.userId,
    });
  }
  await assertAccessibleMailbox(input);
  const [job] = await db.select().from(bulkMailJob).where(jobOwner(input));
  if (job === undefined) {
    throw jobNotFound();
  }
  return bulkMailJobView(job);
};

const operations = {
  pause: { queued: "paused", running: "paused" },
  resume: { paused: "queued" },
  start: { ready: "queued" },
  stop: {
    paused: "stopping",
    preparing: "stopping",
    queued: "stopping",
    ready: "stopping",
    running: "stopping",
  },
} satisfies Record<
  BulkMailControl["operation"],
  Partial<Record<BulkMailJobRow["status"], BulkMailJobRow["status"]>>
>;

export const controlBulkMailJob = async (
  input: BulkMailControl & {
    mcpClientId?: string;
    mcpConsentId?: string;
    userId: string;
  }
) => {
  assertBulkJobsEnabled();
  if (input.mcpClientId !== undefined && input.operation !== "stop") {
    throw new ORPCError("FORBIDDEN", {
      message: "Open this bulk action in Quieter to continue.",
    });
  }
  const current = await getBulkMailJob(input);
  if (input.operation === "start" || input.operation === "resume") {
    await authorizeBulkMail({ ...input, action: current.action });
  }
  return await db.transaction(async (tx) => {
    const [job] = await tx
      .select()
      .from(bulkMailJob)
      .where(jobOwner(input))
      .for("update");
    if (job === undefined) {
      throw jobNotFound();
    }
    const transitions: Partial<
      Record<BulkMailJobRow["status"], BulkMailJobRow["status"]>
    > = operations[input.operation];
    const status = transitions[job.status];
    if (status === undefined) {
      return bulkMailJobView(job);
    }
    const now = new Date();
    const [updated] = await tx
      .update(bulkMailJob)
      .set({ error: null, nextRunAt: now, retries: 0, status, updatedAt: now })
      .where(jobOwner(input))
      .returning();
    if (updated === undefined) {
      throw jobNotFound();
    }
    if (status !== "paused") {
      await enqueueBulkMail(tx, input.mailboxId);
    }
    return bulkMailJobView(updated);
  });
};
