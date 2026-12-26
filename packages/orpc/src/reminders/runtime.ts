import { ORPCError } from "@orpc/server";
import type { AiUsageReport } from "@quieter/ai/chat-usage";
import { isAiCreditAdmissionBusy } from "@quieter/ai/errors";
import { resolveBackgroundModel } from "@quieter/ai/model-config";
import { evaluateReminderCondition } from "@quieter/ai/reminders";
import { reportAiUsage } from "@quieter/billing";
import { createMailboxAiBillingContext } from "@quieter/billing/ai-reservation";
import { db } from "@quieter/database/client";
import {
  mailReminder,
  mailReminderJob,
  gmailComposeOperation,
  mailbox,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { extractMailAddress } from "@quieter/mail/compose/schema";
import { reportError } from "@quieter/observability";
import {
  and,
  eq,
  exists,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { convert } from "html-to-text";

import { assertCanUseAi } from "../ai-access";
import { getMailAutomationAiBudgetStatus } from "../mail-automation/ai-budget";
import { publishMailUpdate } from "../mail-updates";
import { queriesMailOperations } from "../mail/queries";
import { mailboxAutomationFilter } from "../mailbox/automation-scope";
import type { MailboxAutomationScope } from "../mailbox/automation-scope";
import { SENT_REMINDER_RETRY_MS } from "../mailbox/automation-timing";
import { hashRequest } from "../request-hash";
import { assertReminderScopeAccess } from "./clock";
import { claimReminderJob, finishReminderJob } from "./persistence";
import { materializeSentReminder } from "./sent";
import { processReminderSuggestions } from "./suggestions";

export { reportPendingReminderSuggestionUsage } from "./suggestions";
export { advanceReminderScope, reconcileReminderSchedules } from "./clock";

const applyReminderEvaluation = async (input: {
  evaluationVersion: number;
  jobId: string;
  token: string;
  reminderId: string;
  status: "unfulfilled" | "uncertain" | "fulfilled" | "failed";
  summary: string;
}) => {
  const changed = await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ id: mailReminder.id })
      .from(mailReminder)
      .where(
        and(
          eq(mailReminder.id, input.reminderId),
          eq(mailReminder.evaluationVersion, input.evaluationVersion),
          eq(mailReminder.status, "active")
        )
      )
      .for("update");
    if (current === undefined) {
      return null;
    }
    const [lease] = await tx
      .select()
      .from(mailReminderJob)
      .where(
        and(
          eq(mailReminderJob.id, input.jobId),
          eq(mailReminderJob.leaseToken, input.token),
          sql`${mailReminderJob.leaseUntil} > now()`
        )
      )
      .for("update");
    if (lease === undefined) {
      return null;
    }
    const [updated] = await tx
      .update(mailReminder)
      .set({
        evaluationStatus: input.status,
        evaluationSummary: input.summary,
        updatedAt: new Date(),
        ...(input.status === "fulfilled"
          ? {
              resolution: "fulfilled",
              status: "completed",
              version: sql`${mailReminder.version} + 1`,
            }
          : {}),
      })
      .where(eq(mailReminder.id, current.id))
      .returning({
        id: mailReminder.id,
        mailboxId: mailReminder.mailboxId,
        scheduleVersion: mailReminder.scheduleVersion,
        userId: mailReminder.userId,
      });
    return updated ?? null;
  });
  if (changed === null) {
    return false;
  }
  await publishMailUpdate(
    {
      mailboxId: changed.mailboxId,
      reminderId: changed.id,
      scheduleVersion: changed.scheduleVersion,
      type: "reminders.changed",
    },
    { recipientUserIds: [changed.userId] }
  );
  return true;
};

const reserveReminderEvaluation = async (input: {
  fingerprint: string;
  job: typeof mailReminderJob.$inferSelect;
  reminder: typeof mailReminder.$inferSelect;
  token: string;
}) =>
  await db.transaction(async (tx) => {
    const { fingerprint, job, reminder, token } = input;
    // Serialize fingerprint claims for this reminder without holding a lock during AI work.
    const [current] = await tx
      .select({ id: mailReminder.id })
      .from(mailReminder)
      .where(
        and(
          eq(mailReminder.id, reminder.id),
          eq(mailReminder.evaluationVersion, reminder.evaluationVersion),
          eq(mailReminder.status, "active")
        )
      )
      .for("update");
    if (current === undefined) {
      return { kind: "stale" } as const;
    }
    if (job.evaluationFingerprint === fingerprint && job.usage?.result) {
      return { decision: job.usage.result, kind: "cached" } as const;
    }
    const [previous] = await tx
      .select({
        running: sql<boolean>`coalesce(${mailReminderJob.leaseUntil} > now(), false)`,
        usage: mailReminderJob.usage,
      })
      .from(mailReminderJob)
      .where(
        and(
          eq(mailReminderJob.reminderId, reminder.id),
          eq(mailReminderJob.evaluationFingerprint, fingerprint),
          ne(mailReminderJob.id, job.id),
          or(
            isNotNull(mailReminderJob.usageModel),
            sql`${mailReminderJob.leaseUntil} > now()`
          )
        )
      )
      .orderBy(sql`(${mailReminderJob.usage}->'result' is not null) desc`)
      .limit(1);
    if (previous?.usage?.result) {
      return { decision: previous.usage.result, kind: "cached" } as const;
    }
    if (previous?.running) {
      return { kind: "covered" } as const;
    }
    if (previous !== undefined || job.usageModel !== null) {
      return { kind: "interrupted" } as const;
    }
    const [reserved] = await tx
      .update(mailReminderJob)
      .set({ evaluationFingerprint: fingerprint })
      .where(
        and(
          eq(mailReminderJob.id, job.id),
          eq(mailReminderJob.leaseToken, token),
          sql`${mailReminderJob.leaseUntil} > now()`
        )
      )
      .returning({ id: mailReminderJob.id });
    return { kind: reserved === undefined ? "stale" : "submit" } as const;
  });

export const reportPendingReminderUsage = async (
  input: MailboxAutomationScope = {}
) => {
  const rows = await db
    .select({ job: mailReminderJob, reminder: mailReminder })
    .from(mailReminderJob)
    .innerJoin(mailReminder, eq(mailReminder.id, mailReminderJob.reminderId))
    .where(
      and(
        mailboxAutomationFilter(mailReminder.mailboxId, input),
        isNotNull(mailReminderJob.usage),
        isNull(mailReminderJob.usageReportedAt)
      )
    )
    .limit(50);
  for (const { job, reminder } of rows) {
    if (!job.usage || !job.usageModel) {
      continue;
    }
    try {
      await reportAiUsage({
        ...job.usage,
        costUsd: job.usage.costUsd,
        externalId: `reminder:${job.id}`,
        mailboxId: reminder.mailboxId,
        model: job.usageModel,
        promptTokensDetails: {
          cacheWriteTokens: job.usage.cacheWriteTokens,
          cachedTokens: job.usage.cachedTokens,
        },
        usageKind: "mailAction",
        userId: reminder.userId,
      });
      await db
        .update(mailReminderJob)
        .set({ usageReportedAt: new Date() })
        .where(eq(mailReminderJob.id, job.id));
    } catch {
      reportError(new Error("Reminder usage reporting failed."), {
        operation: "reminder-usage",
      });
    }
  }
};

export const recoverSentReminderIntents = async (
  input: MailboxAutomationScope & { limit?: number } = {}
) => {
  const cutoff = new Date(Date.now() - SENT_REMINDER_RETRY_MS);
  const operations = await db
    .select()
    .from(gmailComposeOperation)
    .where(
      and(
        mailboxAutomationFilter(gmailComposeOperation.mailboxId, input),
        input.mailboxId === undefined
          ? undefined
          : lte(gmailComposeOperation.updatedAt, cutoff),
        eq(gmailComposeOperation.kind, "send"),
        eq(gmailComposeOperation.status, "accepted"),
        isNotNull(gmailComposeOperation.followUpReminder)
      )
    )
    .orderBy(gmailComposeOperation.updatedAt, gmailComposeOperation.id)
    .limit(Math.min(input.limit ?? 20, 50));
  for (const operation of operations) {
    if (!operation.followUpReminder) {
      continue;
    }
    if (!operation.response?.threadId) {
      await db
        .update(gmailComposeOperation)
        .set({ followUpReminder: null })
        .where(
          and(
            eq(gmailComposeOperation.id, operation.id),
            eq(gmailComposeOperation.kind, "send"),
            eq(gmailComposeOperation.status, "accepted"),
            sql`nullif(${gmailComposeOperation.response}->>'threadId', '') is null`
          )
        );
      continue;
    }
    const attemptedAt = new Date();
    const [claimed] = await db
      .update(gmailComposeOperation)
      .set({ updatedAt: attemptedAt })
      .where(
        and(
          eq(gmailComposeOperation.id, operation.id),
          eq(gmailComposeOperation.updatedAt, operation.updatedAt),
          eq(gmailComposeOperation.status, "accepted"),
          isNotNull(gmailComposeOperation.followUpReminder)
        )
      )
      .returning({ id: gmailComposeOperation.id });
    if (claimed === undefined) {
      continue;
    }
    try {
      await materializeSentReminder({
        ...operation.followUpReminder,
        mailboxId: operation.mailboxId,
        messageId: operation.response.id,
        threadId: operation.response.threadId,
      });
      await db
        .update(gmailComposeOperation)
        .set({ followUpReminder: null })
        .where(
          and(
            eq(gmailComposeOperation.id, operation.id),
            eq(gmailComposeOperation.updatedAt, attemptedAt)
          )
        );
    } catch {
      reportError(new Error("Sent reminder recovery failed."), {
        operation: "reminder-send-recovery",
      });
    }
  }
  return operations.length;
};

export const processReminderJobs = async (
  input: MailboxAutomationScope & {
    limit?: number;
    allowLocal?: boolean;
    manualOnly?: boolean;
  } = {}
) => {
  await recoverSentReminderIntents(input);
  await reportPendingReminderUsage(input);
  let count = 0;
  for (; count < Math.min(input.limit ?? 4, 20); count += 1) {
    const claimed = await claimReminderJob({ kind: "evaluate", scope: input });
    if (!claimed) {
      break;
    }
    const { job, reminder: row, token } = claimed;
    let usage: AiUsageReport | undefined;
    let submitted = job.usageModel !== null;
    let result:
      | Awaited<ReturnType<typeof evaluateReminderCondition>>
      | undefined;
    try {
      if (
        row.status !== "active" ||
        job.reminderVersion !==
          (job.operationKey.startsWith(`${row.id}:evaluate:revision:`)
            ? row.evaluationVersion
            : row.version) ||
        row.target.kind !== "thread" ||
        !row.target.condition
      ) {
        await finishReminderJob({ id: job.id, token });
        continue;
      }
      const access = await assertReminderScopeAccess(row);
      if (!access) {
        await finishReminderJob({ id: job.id, token });
        continue;
      }
      const thread = await queriesMailOperations.getThread({
        context: { userId: row.userId },
        input: { mailboxId: row.mailboxId, threadId: row.target.threadId },
      });
      const anchorId = row.target.anchorMessageId;
      const messages = thread.messages.filter(
        (message) =>
          !message.draftId && message.labelIds?.includes("DRAFT") !== true
      );
      const anchorIndex = messages.findIndex(
        (message) => message.id === anchorId
      );
      const anchor = messages[anchorIndex];
      if (anchor === undefined || thread.threadId !== row.target.threadId) {
        throw new Error("The original message is unavailable.");
      }
      const anchorTime =
        Number(anchor.internalDate) || Date.parse(anchor.date ?? "");
      if (!Number.isFinite(anchorTime)) {
        throw new TypeError("The original message timestamp is unavailable.");
      }
      const [identity] = await db
        .select({ email: mailbox.emailAddress })
        .from(mailbox)
        .where(eq(mailbox.id, row.mailboxId))
        .limit(1);
      if (identity === undefined) {
        throw new Error("Mailbox unavailable.");
      }
      const evidence = messages
        .slice(anchorIndex + 1)
        .filter(
          (message) =>
            (Number(message.internalDate) || Date.parse(message.date ?? "")) >=
              anchorTime &&
            message.labelIds?.includes("SENT") !== true &&
            extractMailAddress(message.from ?? "").toLowerCase() !==
              identity.email.toLowerCase()
        )
        .slice(-12);
      if (!evidence.length) {
        await applyReminderEvaluation({
          evaluationVersion: row.evaluationVersion,
          jobId: job.id,
          reminderId: row.id,
          status: "unfulfilled",
          summary: "No subsequent reply is available.",
          token,
        });
        await finishReminderJob({ id: job.id, token });
        continue;
      }
      const evaluation = {
        anchor: {
          bodyText: (
            anchor.bodyText ||
            convert((anchor.bodyHtml ?? "").slice(0, 20_000)) ||
            anchor.snippet ||
            ""
          ).slice(0, 6000),
          date: anchor.date,
          from: anchor.from,
          id: anchor.id,
        },
        condition: row.target.condition,
        messages: evidence.map((message) => ({
          attachments:
            message.attachments
              ?.slice(0, 20)
              .map((attachment) => ({ name: attachment.fileName })) ?? [],
          bodyText: (
            message.bodyText ||
            convert((message.bodyHtml ?? "").slice(0, 20_000)) ||
            message.snippet ||
            ""
          ).slice(0, 6000),
          date: message.date,
          from: message.from,
          id: message.id,
        })),
      };
      const reservation = await reserveReminderEvaluation({
        fingerprint: hashRequest({
          ...evaluation,
          evaluationVersion: row.evaluationVersion,
          threadId: row.target.threadId,
        }),
        job,
        reminder: row,
        token,
      });
      if (reservation.kind === "stale" || reservation.kind === "covered") {
        await finishReminderJob({ id: job.id, token });
        continue;
      }
      if (reservation.kind === "interrupted") {
        await applyReminderEvaluation({
          evaluationVersion: row.evaluationVersion,
          jobId: job.id,
          reminderId: row.id,
          status: "failed",
          summary:
            "A reply check was interrupted. Your reminder remains active.",
          token,
        });
        await finishReminderJob({ id: job.id, token });
        continue;
      }
      let decision: Awaited<ReturnType<typeof evaluateReminderCondition>>;
      if (reservation.kind === "cached") {
        ({ decision } = reservation);
      } else {
        const budget = await getMailAutomationAiBudgetStatus({
          organizationId: access.organizationId,
          userId: row.userId,
        });
        if (
          !budget.allowed &&
          !(
            budget.reason === "environment_disabled" &&
            input.allowLocal === true &&
            serverEnv.QUIETER_DEPLOYMENT_ENV === "local"
          )
        ) {
          await applyReminderEvaluation({
            evaluationVersion: row.evaluationVersion,
            jobId: job.id,
            reminderId: row.id,
            status: "failed",
            summary:
              "The reply check is unavailable. Your reminder remains active.",
            token,
          });
          await finishReminderJob({ id: job.id, token });
          continue;
        }
        await assertCanUseAi({
          organizationId: access.organizationId,
          userId: row.userId,
        });
        const billing = await createMailboxAiBillingContext({
          externalId: `reminder:${job.id}`,
          mailboxId: row.mailboxId,
          usageKind: "mailAction",
          userId: row.userId,
        });
        const [submission] = await db
          .update(mailReminderJob)
          .set({ usageModel: resolveBackgroundModel() })
          .where(
            and(
              eq(mailReminderJob.id, job.id),
              eq(mailReminderJob.leaseToken, token),
              sql`${mailReminderJob.leaseUntil} > now()`,
              exists(
                db
                  .select({ id: mailReminder.id })
                  .from(mailReminder)
                  .where(
                    and(
                      eq(mailReminder.id, row.id),
                      eq(mailReminder.evaluationVersion, row.evaluationVersion),
                      eq(mailReminder.status, "active")
                    )
                  )
              )
            )
          )
          .returning({ id: mailReminderJob.id });
        if (submission === undefined) {
          await finishReminderJob({ id: job.id, token });
          continue;
        }
        submitted = true;
        decision = await evaluateReminderCondition({
          ...evaluation,
          billing,
          onUsage: (report) => {
            usage = report;
          },
        });
      }
      const evidenceIds = new Set(evidence.map((message) => message.id));
      if (
        decision.kind === "fulfilled" &&
        (!decision.evidenceMessageIds.length ||
          decision.evidenceMessageIds.some((id) => !evidenceIds.has(id)))
      ) {
        throw new Error("Reply evidence could not be verified.");
      }
      result = decision;
      if (usage) {
        await db
          .update(mailReminderJob)
          .set({
            usage: { ...usage, result: decision },
            usageModel: resolveBackgroundModel(),
          })
          .where(
            and(
              eq(mailReminderJob.id, job.id),
              eq(mailReminderJob.leaseToken, token)
            )
          );
      }
      if (!(await assertReminderScopeAccess(row))) {
        await finishReminderJob({ id: job.id, token });
        continue;
      }
      await applyReminderEvaluation({
        evaluationVersion: row.evaluationVersion,
        jobId: job.id,
        reminderId: row.id,
        status: decision.kind,
        summary: decision.explanation,
        token,
      });
      await finishReminderJob({ id: job.id, token });
    } catch (error) {
      const admissionBusy =
        job.usageModel === null &&
        usage === undefined &&
        isAiCreditAdmissionBusy(error);
      if (
        !(error instanceof ORPCError && error.status < 500) &&
        !admissionBusy
      ) {
        reportError(new Error("Reminder reply check failed."), {
          operation: "reminder-evaluation",
        });
      }
      if (admissionBusy) {
        await db
          .update(mailReminderJob)
          .set({ usageModel: null })
          .where(
            and(
              eq(mailReminderJob.id, job.id),
              eq(mailReminderJob.leaseToken, token),
              sql`${mailReminderJob.leaseUntil} > now()`
            )
          );
      }
      await applyReminderEvaluation({
        evaluationVersion: row.evaluationVersion,
        jobId: job.id,
        reminderId: job.reminderId,
        status: "failed",
        summary:
          "The reply check could not finish. Your reminder remains active.",
        token,
      });
      await finishReminderJob({
        id: job.id,
        retry:
          (!submitted || admissionBusy) &&
          usage === undefined &&
          job.attempts < 3,
        token,
      });
    } finally {
      if (usage) {
        await db
          .update(mailReminderJob)
          .set({
            usage: { ...usage, ...(result ? { result } : {}) },
            usageModel: resolveBackgroundModel(),
          })
          .where(
            and(
              eq(mailReminderJob.id, job.id),
              eq(mailReminderJob.attempts, job.attempts)
            )
          );
      }
    }
  }
  await reportPendingReminderUsage(input);
  const suggestions =
    input.manualOnly === true ? 0 : await processReminderSuggestions(input);
  return { count, suggestions };
};
