import { randomUUID } from "node:crypto";

import { recordedChatModelSchema } from "@quieter/ai/chat-models";
import type { AiUsageReport } from "@quieter/ai/chat-usage";
import type { AutomationMailMessage } from "@quieter/ai/classify-gmail-message";
import {
  isAiCreditAdmissionBusy,
  isTransientAiProviderError,
} from "@quieter/ai/errors";
import {
  extractMailVerificationCode,
  MailVerificationCodeTimeoutError,
  VERIFICATION_CODE_MODEL,
} from "@quieter/ai/extract-verification-code";
import { recordedMailModelSchema } from "@quieter/ai/mail-models";
import { AiProviderDeferredError } from "@quieter/ai/provider-admission";
import { reportAiUsage } from "@quieter/billing";
import { createMailboxAiBillingContext } from "@quieter/billing/ai-reservation";
import { db } from "@quieter/database/client";
import { mailboxVerificationCode } from "@quieter/database/schema";
import { GmailBackgroundQuotaDeferredError } from "@quieter/gmail";
import { reportError } from "@quieter/observability";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";

import { getMailAutomationAiBudgetStatus } from "./mail-automation/ai-budget";
import { getMailboxVerificationCodeExtraction } from "./mail-automation/settings";
import { appendMailboxChange, publishMailboxChange } from "./mailbox-changes";
import { AI_ADMISSION_RETRY_MS } from "./mailbox/automation-timing";
import { assertAccessibleMailbox } from "./mailbox/service";
import {
  decryptVerificationCode,
  encryptVerificationCode,
} from "./verification-codes/crypto";
import {
  shouldInspectIncomingVerificationCode,
  getVerificationCodeExpiry,
  isVerificationCodeExtractionRelevant,
  validateVerificationCodeCandidate,
} from "./verification-codes/validation";

export type VerificationCodeProcessingResult =
  | { status: "complete" }
  | {
      status: "retry";
      reason:
        | "admission_busy"
        | "budget"
        | "extraction_timeout"
        | "failure"
        | "in_progress"
        | "provider_quota";
      retryAt: Date;
    };

const LEASE_MS = 5 * 60_000;
const FIRST_EXTRACTION_TIMEOUT_RETRY_MS = 5000;
const RETRY_BASE_MS = 2 * 60_000;
const RETRY_MAX_MS = 30 * 60_000;
const claimSelection = {
  attemptCount: mailboxVerificationCode.attemptCount,
  cacheWriteTokens: mailboxVerificationCode.cacheWriteTokens,
  cachedTokens: mailboxVerificationCode.cachedTokens,
  completionTokens: mailboxVerificationCode.completionTokens,
  costUsd: mailboxVerificationCode.costUsd,
  id: mailboxVerificationCode.id,
  model: mailboxVerificationCode.model,
  promptTokens: mailboxVerificationCode.promptTokens,
};

const accumulateVerificationCodeUsage = (
  previous: {
    cacheWriteTokens: number | null;
    cachedTokens: number | null;
    completionTokens: number | null;
    costUsd: number | null;
    promptTokens: number | null;
  },
  usage: AiUsageReport | undefined
) => ({
  cacheWriteTokens:
    (previous.cacheWriteTokens ?? 0) + (usage?.cacheWriteTokens ?? 0),
  cachedTokens: (previous.cachedTokens ?? 0) + (usage?.cachedTokens ?? 0),
  completionTokens:
    (previous.completionTokens ?? 0) + (usage?.completionTokens ?? 0),
  costUsd:
    previous.costUsd === null && usage?.costUsd === undefined
      ? null
      : (previous.costUsd ?? 0) + (usage?.costUsd ?? 0),
  promptTokens: (previous.promptTokens ?? 0) + (usage?.promptTokens ?? 0),
});

export const listPendingMailboxVerificationCodeMessageIds = async (
  mailboxId: string,
  limit = 100
) => {
  const now = new Date();
  const rows = await db
    .select({ messageId: mailboxVerificationCode.messageId })
    .from(mailboxVerificationCode)
    .where(
      and(
        eq(mailboxVerificationCode.mailboxId, mailboxId),
        isNull(mailboxVerificationCode.processedAt),
        gt(
          mailboxVerificationCode.createdAt,
          new Date(now.getTime() - 2 * 60 * 60_000)
        ),
        or(
          isNull(mailboxVerificationCode.leaseUntil),
          lt(mailboxVerificationCode.leaseUntil, now)
        ),
        or(
          isNull(mailboxVerificationCode.nextAttemptAt),
          lte(mailboxVerificationCode.nextAttemptAt, now)
        )
      )
    )
    .orderBy(asc(mailboxVerificationCode.createdAt))
    .limit(Math.max(0, Math.min(limit, 100)));
  return rows.map((row) => row.messageId);
};

export const cleanupMailboxVerificationCodes = async () => {
  const now = new Date();
  await db
    .update(mailboxVerificationCode)
    .set({
      leaseToken: null,
      leaseUntil: null,
      processedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        isNull(mailboxVerificationCode.processedAt),
        lte(
          mailboxVerificationCode.createdAt,
          new Date(now.getTime() - 2 * 60 * 60_000)
        ),
        or(
          isNull(mailboxVerificationCode.leaseUntil),
          lt(mailboxVerificationCode.leaseUntil, now)
        )
      )
    );
  await db
    .delete(mailboxVerificationCode)
    .where(
      and(
        isNull(mailboxVerificationCode.encryptedCode),
        or(
          isNull(mailboxVerificationCode.costUsd),
          lte(mailboxVerificationCode.costUsd, 0),
          isNotNull(mailboxVerificationCode.usageReportedAt)
        ),
        lt(
          mailboxVerificationCode.createdAt,
          new Date(now.getTime() - 30 * 24 * 60 * 60_000)
        )
      )
    );
};

const reportVerificationCodeUsage = async (
  event: typeof mailboxVerificationCode.$inferSelect,
  userId: string
) => {
  const { model } = event;
  // Legacy rows store the pre-migration screen slug or "<screen>+<chat>" pairs.
  const legacyExtractionModel =
    model?.includes("+") === true
      ? model.slice(model.indexOf("+") + 1)
      : undefined;
  if (
    event.usageReportedAt ||
    !event.processedAt ||
    model === null ||
    (!recordedMailModelSchema.safeParse(model).success &&
      model !== "typesafe/jev-1.13" &&
      (legacyExtractionModel === undefined ||
        !recordedChatModelSchema.safeParse(legacyExtractionModel).success)) ||
    event.costUsd === null ||
    event.promptTokens === null ||
    event.completionTokens === null
  ) {
    return;
  }
  try {
    await reportAiUsage({
      completionTokens: event.completionTokens,
      costUsd: event.costUsd,
      externalId: event.id,
      mailboxId: event.mailboxId,
      model,
      promptTokens: event.promptTokens,
      promptTokensDetails: {
        cacheWriteTokens: event.cacheWriteTokens ?? 0,
        cachedTokens: event.cachedTokens ?? 0,
      },
      usageKind: "verificationCode",
      userId,
    });
    await db
      .update(mailboxVerificationCode)
      .set({ updatedAt: new Date(), usageReportedAt: new Date() })
      .where(eq(mailboxVerificationCode.id, event.id));
  } catch (error) {
    reportError(error, {
      operation: "verification-code:report-usage",
    });
  }
};

export const reportPendingMailboxVerificationCodeUsage = async (
  mailboxId: string,
  userId: string
) => {
  const events = await db
    .select()
    .from(mailboxVerificationCode)
    .where(
      and(
        eq(mailboxVerificationCode.mailboxId, mailboxId),
        isNotNull(mailboxVerificationCode.processedAt),
        isNotNull(mailboxVerificationCode.costUsd),
        isNull(mailboxVerificationCode.usageReportedAt)
      )
    )
    .orderBy(asc(mailboxVerificationCode.createdAt))
    .limit(100);
  for (const event of events) {
    await reportVerificationCodeUsage(event, userId);
  }
};

export const listVerificationCodes = async ({
  mailboxId,
  scope,
  userId,
}: {
  mailboxId: string;
  scope:
    | { mode: "threads"; threadIds: string[] }
    | { mode: "messages"; messageIds: string[] };
  userId: string;
}) => {
  await assertAccessibleMailbox({ mailboxId, userId });
  const ids = scope.mode === "threads" ? scope.threadIds : scope.messageIds;
  if (ids.length === 0) {
    return { items: [] };
  }
  if (ids.length > 100) {
    throw new Error("Too many verification code identifiers.");
  }

  const selection = {
    encryptedCode: mailboxVerificationCode.encryptedCode,
    expiresAt: mailboxVerificationCode.expiresAt,
    messageId: mailboxVerificationCode.messageId,
    service: mailboxVerificationCode.service,
    threadId: mailboxVerificationCode.threadId,
  };
  const rows =
    scope.mode === "threads"
      ? await db
          .selectDistinctOn([mailboxVerificationCode.threadId], selection)
          .from(mailboxVerificationCode)
          .where(
            and(
              eq(mailboxVerificationCode.mailboxId, mailboxId),
              inArray(mailboxVerificationCode.threadId, ids),
              isNotNull(mailboxVerificationCode.encryptedCode),
              gt(mailboxVerificationCode.expiresAt, sql`now()`)
            )
          )
          .orderBy(
            mailboxVerificationCode.threadId,
            desc(
              sql`coalesce(${mailboxVerificationCode.receivedAt}, ${mailboxVerificationCode.createdAt})`
            ),
            desc(mailboxVerificationCode.id)
          )
          .limit(100)
      : await db
          .select(selection)
          .from(mailboxVerificationCode)
          .where(
            and(
              eq(mailboxVerificationCode.mailboxId, mailboxId),
              inArray(mailboxVerificationCode.messageId, ids),
              isNotNull(mailboxVerificationCode.encryptedCode),
              gt(mailboxVerificationCode.expiresAt, sql`now()`)
            )
          )
          .limit(100);

  return {
    items: rows.flatMap((row) =>
      row.encryptedCode && row.expiresAt && row.threadId
        ? [
            {
              code: decryptVerificationCode(row.encryptedCode),
              expiresAt: row.expiresAt,
              messageId: row.messageId,
              service: row.service,
              threadId: row.threadId,
            },
          ]
        : []
    ),
  };
};

export const processMailVerificationCode = async ({
  assertWorkActive,
  loadMessage,
  mailboxId,
  messageId,
  organizationId,
  userId,
}: {
  assertWorkActive?: () => Promise<void>;
  loadMessage: () => Promise<AutomationMailMessage | null>;
  mailboxId: string;
  messageId: string;
  organizationId?: string | null;
  userId: string;
}): Promise<VerificationCodeProcessingResult> => {
  const now = new Date();
  const leaseToken = randomUUID();
  const leaseUntil = new Date(now.getTime() + LEASE_MS);
  const [created] = await db
    .insert(mailboxVerificationCode)
    .values({
      attemptCount: 0,
      createdAt: now,
      id: randomUUID(),
      leaseToken,
      leaseUntil,
      mailboxId,
      messageId,
      updatedAt: now,
    })
    .onConflictDoNothing({
      target: [
        mailboxVerificationCode.mailboxId,
        mailboxVerificationCode.messageId,
      ],
    })
    .returning(claimSelection);
  const [claimed] =
    created === undefined
      ? await db
          .update(mailboxVerificationCode)
          .set({ leaseToken, leaseUntil, updatedAt: now })
          .where(
            and(
              eq(mailboxVerificationCode.mailboxId, mailboxId),
              eq(mailboxVerificationCode.messageId, messageId),
              isNull(mailboxVerificationCode.processedAt),
              or(
                isNull(mailboxVerificationCode.leaseUntil),
                lt(mailboxVerificationCode.leaseUntil, now)
              ),
              or(
                isNull(mailboxVerificationCode.nextAttemptAt),
                lte(mailboxVerificationCode.nextAttemptAt, now)
              )
            )
          )
          .returning(claimSelection)
      : [created];
  if (claimed === undefined) {
    const [pendingUsage] = await db
      .select()
      .from(mailboxVerificationCode)
      .where(
        and(
          eq(mailboxVerificationCode.mailboxId, mailboxId),
          eq(mailboxVerificationCode.messageId, messageId)
        )
      )
      .limit(1);
    if (pendingUsage !== undefined) {
      await reportVerificationCodeUsage(pendingUsage, userId);
    }
    if (pendingUsage?.processedAt) {
      return { status: "complete" };
    }
    return {
      reason: "in_progress",
      retryAt: new Date(
        Math.max(
          Date.now() + AI_ADMISSION_RETRY_MS,
          pendingUsage?.nextAttemptAt?.getTime() ?? 0,
          pendingUsage?.leaseUntil?.getTime() ?? 0
        )
      ),
      status: "retry",
    };
  }

  let extractionUsage: AiUsageReport | undefined;
  let phase: "load" | "extract" = "load";
  try {
    const message = await loadMessage();
    phase = "extract";
    if (message && message.id !== messageId) {
      throw new Error("Verification code message identity mismatch.");
    }
    if (!message?.threadId) {
      const finishedAt = new Date();
      const retryAt = new Date(finishedAt.getTime() + RETRY_BASE_MS);
      await db
        .update(mailboxVerificationCode)
        .set({
          leaseToken: null,
          leaseUntil: null,
          ...(message === null
            ? { processedAt: finishedAt }
            : { nextAttemptAt: retryAt }),
          updatedAt: finishedAt,
        })
        .where(
          and(
            eq(mailboxVerificationCode.id, claimed.id),
            eq(mailboxVerificationCode.leaseToken, leaseToken)
          )
        );
      return message === null
        ? { status: "complete" }
        : {
            reason: "failure",
            retryAt,
            status: "retry",
          };
    }
    if (!shouldInspectIncomingVerificationCode(message, new Date())) {
      await db
        .update(mailboxVerificationCode)
        .set({
          leaseToken: null,
          leaseUntil: null,
          processedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(mailboxVerificationCode.id, claimed.id),
            eq(mailboxVerificationCode.leaseToken, leaseToken)
          )
        );
      return { status: "complete" };
    }

    let { model } = claimed;
    let detail: ReturnType<typeof validateVerificationCodeCandidate> = null;
    if (message.otpToken) {
      detail = {
        code: message.otpToken.code,
        expiresAt: getVerificationCodeExpiry(message, new Date()),
        service: message.otpToken.origin,
      };
    } else if (isVerificationCodeExtractionRelevant(message)) {
      const { enabled } = await getMailboxVerificationCodeExtraction(mailboxId);
      const budget = enabled
        ? await getMailAutomationAiBudgetStatus({ organizationId, userId })
        : undefined;
      if (budget && !budget.allowed && budget.reason !== "plan_ineligible") {
        const deferredAt = new Date();
        const retryAt = new Date(deferredAt.getTime() + RETRY_MAX_MS);
        await db
          .update(mailboxVerificationCode)
          .set({
            leaseToken: null,
            leaseUntil: null,
            nextAttemptAt: retryAt,
            updatedAt: deferredAt,
          })
          .where(
            and(
              eq(mailboxVerificationCode.id, claimed.id),
              eq(mailboxVerificationCode.leaseToken, leaseToken)
            )
          );
        return { reason: "budget", retryAt, status: "retry" };
      }

      if (budget?.allowed === true) {
        await assertWorkActive?.();
        const candidate = await extractMailVerificationCode({
          billing: await createMailboxAiBillingContext({
            externalId: claimed.id,
            mailboxId,
            usageKind: "verificationCode",
            userId,
          }),
          message,
          onUsage: (reported) => {
            extractionUsage = reported;
          },
        });
        model = VERIFICATION_CODE_MODEL;
        detail = validateVerificationCodeCandidate({
          candidate,
          message,
          now: new Date(),
        });
      }
    }
    const usage = accumulateVerificationCodeUsage(claimed, extractionUsage);
    const internalDate = Number(message.internalDate);
    const receivedAt = new Date(
      Number.isFinite(internalDate) && internalDate > 0
        ? internalDate
        : Date.parse(message.date ?? "")
    );
    const finishedAt = new Date();
    const result = await db.transaction(async (tx) => {
      const [saved] = await tx
        .update(mailboxVerificationCode)
        .set({
          cacheWriteTokens: usage.cacheWriteTokens,
          cachedTokens: usage.cachedTokens,
          completionTokens: usage.completionTokens,
          costUsd: usage.costUsd,
          encryptedCode: detail ? encryptVerificationCode(detail.code) : null,
          expiresAt: detail?.expiresAt ?? null,
          leaseToken: null,
          leaseUntil: null,
          model,
          nextAttemptAt: null,
          processedAt: finishedAt,
          promptTokens: usage.promptTokens,
          receivedAt: detail ? receivedAt : null,
          service: detail?.service ?? null,
          threadId: detail ? message.threadId : null,
          updatedAt: finishedAt,
          usageReportedAt: usage.costUsd === null ? finishedAt : null,
        })
        .where(
          and(
            eq(mailboxVerificationCode.id, claimed.id),
            eq(mailboxVerificationCode.leaseToken, leaseToken)
          )
        )
        .returning({ id: mailboxVerificationCode.id });
      if (saved === undefined) {
        return null;
      }
      const change = detail
        ? await appendMailboxChange(tx, {
            changes: [
              {
                kind: "verification-code.available",
                threadId: message.threadId ?? undefined,
              },
            ],
            mailboxId,
          })
        : undefined;
      return { change };
    });
    if (result === null) {
      return {
        reason: "in_progress",
        retryAt: new Date(Date.now() + AI_ADMISSION_RETRY_MS),
        status: "retry",
      };
    }
    await publishMailboxChange(result.change);
    if (usage.costUsd !== null) {
      const [event] = await db
        .select()
        .from(mailboxVerificationCode)
        .where(eq(mailboxVerificationCode.id, claimed.id))
        .limit(1);
      if (event !== undefined) {
        await reportVerificationCodeUsage(event, userId);
      }
    }
    return { status: "complete" };
  } catch (error) {
    if (
      error instanceof AiProviderDeferredError ||
      error instanceof GmailBackgroundQuotaDeferredError
    ) {
      const retryAt = new Date(error.retryAt);
      await db
        .update(mailboxVerificationCode)
        .set({
          leaseToken: null,
          leaseUntil: null,
          nextAttemptAt: retryAt,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(mailboxVerificationCode.id, claimed.id),
            eq(mailboxVerificationCode.leaseToken, leaseToken)
          )
        );
      return { reason: "provider_quota", retryAt, status: "retry" };
    }
    const extractionTimedOut =
      error instanceof MailVerificationCodeTimeoutError;
    const failureReason = extractionTimedOut ? "extraction_timeout" : "failure";
    const reason = isAiCreditAdmissionBusy(error)
      ? "admission_busy"
      : failureReason;
    if (
      phase === "extract" &&
      reason !== "admission_busy" &&
      !isTransientAiProviderError(error)
    ) {
      reportError(extractionTimedOut ? error.cause : error, {
        operation: "verification-code:extract",
      });
    }
    const usage = accumulateVerificationCodeUsage(claimed, extractionUsage);
    const failedAt = new Date();
    const attemptCount =
      (claimed.attemptCount ?? 0) + (reason === "admission_busy" ? 0 : 1);
    let retryDelayMs = Math.min(
      RETRY_MAX_MS,
      RETRY_BASE_MS * 2 ** Math.min(attemptCount - 1, 20)
    );
    if (reason === "admission_busy") {
      retryDelayMs = AI_ADMISSION_RETRY_MS;
    } else if (reason === "extraction_timeout" && attemptCount === 1) {
      retryDelayMs = FIRST_EXTRACTION_TIMEOUT_RETRY_MS;
    }
    const retryAt = new Date(failedAt.getTime() + retryDelayMs);
    await db
      .update(mailboxVerificationCode)
      .set({
        ...(extractionUsage === undefined
          ? {}
          : {
              ...usage,
              model: VERIFICATION_CODE_MODEL,
            }),
        attemptCount,
        leaseToken: null,
        leaseUntil: null,
        nextAttemptAt: retryAt,
        updatedAt: failedAt,
      })
      .where(
        and(
          eq(mailboxVerificationCode.id, claimed.id),
          eq(mailboxVerificationCode.leaseToken, leaseToken)
        )
      );
    if (phase === "load") {
      throw error;
    }
    return {
      reason,
      retryAt,
      status: "retry",
    };
  }
};
