import { ORPCError } from "@orpc/server";
import type { AiUsageReport } from "@quieter/ai/chat-usage";
import { classifyMailMessage } from "@quieter/ai/classify-gmail-message";
import type { MailAutoLabelCandidate } from "@quieter/ai/classify-gmail-message";
import {
  isAiCreditAdmissionBusy,
  shouldReportAiTaskFailure,
} from "@quieter/ai/errors";
import { AiProviderDeferredError } from "@quieter/ai/provider-admission";
import { AI_CREDIT_ADMISSION_BUSY_MESSAGE } from "@quieter/billing/ai-credit-errors";
import { createMailboxAiBillingContext } from "@quieter/billing/ai-reservation";
import { db } from "@quieter/database/client";
import {
  gmailAutoLabelEvent,
  gmailSenderRule,
  mailboxVerificationCode,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import {
  getMessageWithDetails,
  GmailBackgroundQuotaDeferredError,
  isGmailServiceError,
  isGmailRateLimitedError,
  mutateGmailMessage,
} from "@quieter/gmail";
import type { GmailServiceError } from "@quieter/gmail";
import { partitionAutoLabelCandidates } from "@quieter/mail/auto-label-matching";
import type { CapturedMailSnapshot } from "@quieter/mail/capture";
import { MAILBOX_LABELS } from "@quieter/mail/messages";
import { parseIncomingSenderAddress } from "@quieter/mail/raw-message";
import { reportError } from "@quieter/observability";
import { and, eq, isNull, lt } from "drizzle-orm";

import {
  buildMailMemoryQuery,
  loadAiAgentContext,
  serializeAiAgentContext,
} from "../ai-memory";
import type {
  AiAgentMemoryCandidates,
  AiMemoryDiagnostics,
} from "../ai-memory";
import { captureMailboxMessageMemory } from "../ai-memory-capture";
import { enqueueMailAgentMessage } from "../mail-agent/inbox";
import type { getMailAutomationAiBudgetStatus } from "../mail-automation/ai-budget";
import {
  deferAutoLabelAutomation,
  excludeRemovedLabels,
  getOrCreateAutoLabelEvent,
} from "../mail-automation/auto-label-events";
import { loadMailAutoLabelHistory } from "../mail-automation/history";
import { reportAutoLabelUsage } from "../mail-automation/usage";
import { writeGmailCapturedMessage } from "../mail-capture";
import { runReceiveStage } from "../mail-receive";
import type { ReceiveStageOutcome } from "../mail-receive";
import { AI_ADMISSION_RETRY_MS } from "../mailbox/automation-timing";
import { observeReminderMail } from "../reminders/service";
import { handleSnoozeInbound } from "../snooze/service";
import { processMailVerificationCode } from "../verification-codes";

const AUTO_LABEL_RETRY_BASE_MS = 1000 * 60 * 5;
const AUTO_LABEL_RETRY_MAX_MS = 1000 * 60 * 60 * 24;
const MAILBOX_RATE_LIMIT_RETRY_MS = 60_000;
const RECOVERY_ACTION_MAX_AGE_MS = 24 * 60 * 60_000;
const RECOVERY_LABEL_MAX_AGE_MS = 48 * 60 * 60_000;
const RECOVERY_CODE_MAX_AGE_MS = 2 * 60 * 60_000;
const AUTO_LABEL_EXCLUDED_LABELS = new Set<string>([
  MAILBOX_LABELS.drafts,
  MAILBOX_LABELS.sent,
  MAILBOX_LABELS.spam,
  MAILBOX_LABELS.trash,
]);

export type AutoLabelContext = {
  availableLabelIds: Set<string>;
  historyLabels: Pick<MailAutoLabelCandidate, "id" | "name">[];
  labels: MailAutoLabelCandidate[];
  getMemoryCandidates: () => Promise<AiAgentMemoryCandidates | null>;
  model: string;
};
type MailAutomationBudgetStatus = Awaited<
  ReturnType<typeof getMailAutomationAiBudgetStatus>
>;
export type MailAutomationRuntime = {
  getAutoLabelContext: () => Promise<AutoLabelContext>;
  getBudgetStatus: () => Promise<MailAutomationBudgetStatus>;
};
export type AutoLabelProcessingResult = Exclude<
  ReceiveStageOutcome<"auto_label">,
  { status: "skipped" }
>;

type AutoLabelStage =
  | "event"
  | "context"
  | "message"
  | "budget"
  | "history"
  | "memory"
  | "classificationBillingContext"
  | "classifier"
  | "saveClassification"
  | "apply"
  | "saveApplication"
  | "report"
  | "saveRetry";
type AutoLabelAttempt = {
  outcome: AutoLabelProcessingResult["status"] | "disabled" | "error";
  path:
    | "unresolved"
    | "disabled"
    | "already_applied"
    | "scheduled_retry"
    | "no_labels"
    | "message_missing"
    | "ineligible"
    | "new_classification"
    | "recovered_classification";
  application: "not_reached" | "observation" | "saved";
  stages: Partial<
    Record<
      AutoLabelStage,
      { calls: number; ms: number; state: "returned" | "failed" }
    >
  >;
  failedStage: AutoLabelStage | null;
  retryReason:
    | Extract<AutoLabelProcessingResult, { status: "retry" }>["reason"]
    | null;
  aiLabelCount?: number;
  deterministicLabelCount?: number;
  selectedLabelCount?: number;
  memory?: AiMemoryDiagnostics;
  providerMutationCount: number;
};
export type GmailMessageAttempt = {
  autoLabel: AutoLabelAttempt;
  autoLabelMs: number;
  criticalMs?: number;
  followUpMs?: number;
  messageFetchCount: number;
  messageFetchMs?: number;
  outcome: "complete" | "retry" | "error";
  totalMs: number;
  verificationCodeMs: number;
  verificationCodeOutcome:
    | Awaited<ReturnType<typeof processMailVerificationCode>>["status"]
    | "disabled"
    | "error";
  verificationCodeRetryReason:
    | Extract<
        Awaited<ReturnType<typeof processMailVerificationCode>>,
        { status: "retry" }
      >["reason"]
    | null;
};

const getErrorMessage = (error: unknown) =>
  error instanceof Error
    ? error.message.slice(0, 2000)
    : "Unknown Gmail update error.";

const isAutoLabelCandidate = (labelIds: string[] | undefined) =>
  labelIds?.includes(MAILBOX_LABELS.inbox) === true &&
  !labelIds.some((labelId) => AUTO_LABEL_EXCLUDED_LABELS.has(labelId));

export const processAutoLabelMessage = async ({
  mailHistoryLeaseToken,
  mailHistoryRunId,
  accessToken,
  assertWorkActive,
  attempt,
  getAutoLabelContext,
  getBudgetStatus,
  gmailMessageId,
  loadMessage,
  mailboxId,
  userId,
}: {
  mailHistoryLeaseToken?: string;
  mailHistoryRunId?: string;
  accessToken: string;
  assertWorkActive?: () => Promise<void>;
  attempt: AutoLabelAttempt;
  getAutoLabelContext: () => Promise<AutoLabelContext>;
  getBudgetStatus: () => Promise<MailAutomationBudgetStatus>;
  gmailMessageId: string;
  loadMessage: () => Promise<Awaited<
    ReturnType<typeof getMessageWithDetails>
  > | null>;
  mailboxId: string;
  userId: string;
}): Promise<AutoLabelProcessingResult> => {
  let activeStage: { name: AutoLabelStage; startedAt: number } | null = null;
  const recordStage = (next: AutoLabelStage | null, failed = false) => {
    if (activeStage !== null) {
      const previous = attempt.stages[activeStage.name];
      attempt.stages[activeStage.name] = {
        calls: (previous?.calls ?? 0) + 1,
        ms: (previous?.ms ?? 0) + performance.now() - activeStage.startedAt,
        state: failed || previous?.state === "failed" ? "failed" : "returned",
      };
      if (failed) {
        attempt.failedStage = activeStage.name;
      }
    }
    activeStage =
      next === null ? null : { name: next, startedAt: performance.now() };
  };
  try {
    recordStage("event");
    let event = await getOrCreateAutoLabelEvent(
      mailboxId,
      gmailMessageId,
      mailHistoryRunId
    );
    recordStage(null);

    if (event === null) {
      attempt.path = "already_applied";
      attempt.outcome = "complete";
      return { status: "complete" };
    }
    const owned = and(
      eq(gmailAutoLabelEvent.mailboxId, mailboxId),
      eq(gmailAutoLabelEvent.id, event.id),
      mailHistoryRunId === undefined
        ? isNull(gmailAutoLabelEvent.mailHistoryRunId)
        : eq(gmailAutoLabelEvent.mailHistoryRunId, mailHistoryRunId)
    );
    if (event.appliedAt) {
      attempt.path = "already_applied";
      recordStage("report");
      await reportAutoLabelUsage({ ...event, userId });
      recordStage(null);
      attempt.outcome = "complete";
      return { status: "complete" };
    }
    attempt.path =
      event.labelIds === null || event.labelIds === undefined
        ? "new_classification"
        : "recovered_classification";

    try {
      let budgetStatus: MailAutomationBudgetStatus | undefined;
      if (event.nextAttemptAt && event.nextAttemptAt.getTime() > Date.now()) {
        let reason: "admission_busy" | "budget" | "failure" = "failure";
        if (event.lastError === AI_CREDIT_ADMISSION_BUSY_MESSAGE) {
          reason = "admission_busy";
        } else if (
          event.attemptCount === 0 &&
          event.labelIds === null &&
          event.lastError !== null
        ) {
          reason = "budget";
        }
        if (reason !== "budget") {
          attempt.path = "scheduled_retry";
          attempt.outcome = "retry";
          attempt.retryReason = reason;
          return { reason, retryAt: event.nextAttemptAt, status: "retry" };
        }
        recordStage("budget");
        budgetStatus = await getBudgetStatus();
        recordStage(null);
        if (
          !budgetStatus.allowed &&
          budgetStatus.reason !== "plan_ineligible"
        ) {
          attempt.path = "scheduled_retry";
          attempt.outcome = "retry";
          attempt.retryReason = reason;
          return { reason, retryAt: event.nextAttemptAt, status: "retry" };
        }
      }
      recordStage("context");
      const autoLabelContext = await getAutoLabelContext();
      recordStage(null);
      if (event.labelIds === null || event.labelIds === undefined) {
        if (autoLabelContext.labels.length === 0) {
          attempt.path = "no_labels";
          const now = new Date();
          recordStage("saveApplication");
          await db
            .update(gmailAutoLabelEvent)
            .set({
              appliedAt: now,
              labelIds: [],
              lastError: null,
              nextAttemptAt: null,
              updatedAt: now,
              usageReportedAt: now,
            })
            .where(owned);
          recordStage(null);
          attempt.application = "saved";
          attempt.outcome = "complete";
          return { status: "complete" };
        }

        recordStage("message");
        const message = await loadMessage();
        recordStage(null);
        if (!message) {
          attempt.path = "message_missing";
          const now = new Date();
          recordStage("saveApplication");
          await db
            .update(gmailAutoLabelEvent)
            .set({
              appliedAt: now,
              labelIds: [],
              lastError: null,
              nextAttemptAt: null,
              updatedAt: now,
              usageReportedAt: now,
            })
            .where(owned);
          recordStage(null);
          attempt.application = "saved";
          attempt.outcome = "complete";
          return { status: "complete" };
        }

        if (!isAutoLabelCandidate(message.labelIds)) {
          attempt.path = "ineligible";
          const now = new Date();
          recordStage("saveApplication");
          await db
            .update(gmailAutoLabelEvent)
            .set({
              appliedAt: now,
              labelIds: [],
              lastError: null,
              nextAttemptAt: null,
              updatedAt: now,
              usageReportedAt: now,
            })
            .where(owned);
          recordStage(null);
          attempt.application = "saved";
          attempt.outcome = "complete";
          return { status: "complete" };
        }

        let usage: AiUsageReport = {
          cacheWriteTokens: 0,
          cachedTokens: 0,
          completionTokens: 0,
          costUsd: undefined,
          promptTokens: 0,
        };
        const { aiLabels: modelCandidates, deterministicLabelIds } =
          partitionAutoLabelCandidates(autoLabelContext.labels, message);
        let aiLabels = modelCandidates;
        attempt.aiLabelCount = aiLabels.length;
        attempt.deterministicLabelCount = deterministicLabelIds.length;
        if (aiLabels.length > 0 && mailHistoryRunId === undefined) {
          if (budgetStatus === undefined) {
            recordStage("budget");
            budgetStatus = await getBudgetStatus();
            recordStage(null);
          }
          if (
            !budgetStatus.allowed &&
            budgetStatus.reason === "plan_ineligible"
          ) {
            aiLabels = [];
          } else if (!budgetStatus.allowed) {
            if (
              deterministicLabelIds.length > 0 &&
              (serverEnv.QUIETER_DEPLOYMENT_ENV !== "local" ||
                serverEnv.QUIETER_LOCAL_PROVIDER_MODE === "write")
            ) {
              recordStage("apply");
              attempt.providerMutationCount += 1;
              await assertWorkActive?.();
              await mutateGmailMessage(accessToken, gmailMessageId, {
                addLabelIds: deterministicLabelIds,
              });
              recordStage(null);
            }
            recordStage("saveRetry");
            const retryAt = await deferAutoLabelAutomation(
              event.id,
              budgetStatus.message
            );
            recordStage(null);
            attempt.outcome = "retry";
            attempt.retryReason = "budget";
            return {
              reason: "budget",
              retryAt,
              status: "retry",
            };
          }
        }

        if (aiLabels.length > 0) {
          recordStage("history");
        }
        const labelHistory =
          aiLabels.length === 0
            ? null
            : await loadMailAutoLabelHistory({
                accessToken,
                labels: autoLabelContext.historyLabels,
                mailboxId,
                message,
                provider: "gmail",
                userId,
              });
        recordStage(null);
        let memoryContext;
        if (aiLabels.length > 0) {
          recordStage("memory");
          const candidates = await autoLabelContext.getMemoryCandidates();
          if (candidates !== null) {
            memoryContext = await loadAiAgentContext({
              agent: "auto_label",
              candidates,
              mailboxId,
              onDiagnostics: (memory) => {
                attempt.memory = memory;
              },
              query: buildMailMemoryQuery(message),
              semantic:
                mailHistoryRunId === undefined
                  ? { billingMailboxId: mailboxId }
                  : undefined,
              userId: candidates.userId,
            });
          }
        }
        recordStage(null);
        let aiLabelIds: string[] = [];
        let suggestedLabelIds: string[] = [];
        if (aiLabels.length > 0) {
          recordStage("classificationBillingContext");
          const billing = await createMailboxAiBillingContext({
            externalId: event.id,
            mailHistoryLeaseToken,
            mailHistoryRunId,
            mailboxId,
            usageKind: "autoLabel",
            userId,
          });
          recordStage("classifier");
          await assertWorkActive?.();
          aiLabelIds = await classifyMailMessage({
            billing,
            labelHistory,
            labels: aiLabels,
            memoryContext:
              memoryContext === undefined || memoryContext === null
                ? null
                : serializeAiAgentContext(memoryContext),
            message,
            model: autoLabelContext.model,
            onSuggestions: (labelIds) => {
              suggestedLabelIds = labelIds;
            },
            onUsage: (reportedUsage) => {
              usage = reportedUsage;
            },
          });
          recordStage(null);
        }
        const labelIds = [
          ...new Set([...deterministicLabelIds, ...aiLabelIds]),
        ];
        const now = new Date();
        recordStage("saveClassification");
        const [classified] = await db
          .update(gmailAutoLabelEvent)
          .set({
            cacheWriteTokens: usage.cacheWriteTokens,
            cachedTokens: usage.cachedTokens,
            completionTokens: usage.completionTokens,
            costUsd: usage.costUsd,
            labelIds,
            lastError: null,
            model: aiLabels.length > 0 ? autoLabelContext.model : null,
            promptTokens: usage.promptTokens,
            suggestedLabelIds,
            updatedAt: now,
            // Unreportable usage is terminal; only retryable reporting failures
            // keep usageReportedAt unset.
            usageReportedAt: usage.costUsd === undefined ? now : null,
          })
          .where(owned)
          .returning();
        recordStage(null);
        event = classified ?? event;
      }

      const labelIds = await excludeRemovedLabels(
        event,
        (event.labelIds ?? []).filter((labelId) =>
          autoLabelContext.availableLabelIds.has(labelId)
        )
      );
      attempt.selectedLabelCount = labelIds.length;

      if (
        serverEnv.QUIETER_DEPLOYMENT_ENV === "local" &&
        serverEnv.QUIETER_LOCAL_PROVIDER_MODE !== "write"
      ) {
        attempt.application = "observation";
        recordStage("saveApplication");
        await db
          .update(gmailAutoLabelEvent)
          .set({
            lastError:
              "Development observation: classification saved; mailbox unchanged.",
            nextAttemptAt: null,
            updatedAt: new Date(),
          })
          .where(owned);
        recordStage("report");
        await reportAutoLabelUsage({ ...event, userId });
        recordStage(null);
        attempt.outcome = "complete";
        return { status: "complete" };
      }

      let appliedLabelIds = labelIds;
      if (labelIds.length > 0) {
        try {
          recordStage("apply");
          attempt.providerMutationCount += 1;
          await assertWorkActive?.();
          await mutateGmailMessage(accessToken, gmailMessageId, {
            addLabelIds: labelIds,
          });
          recordStage(null);
        } catch (error) {
          recordStage(null, true);
          if (!isGmailServiceError(error) || error.status !== 404) {
            throw error;
          }
          appliedLabelIds = [];
        }
      }

      const now = new Date();
      recordStage("saveApplication");
      await db
        .update(gmailAutoLabelEvent)
        .set({
          appliedAt: now,
          labelIds: appliedLabelIds,
          lastError: null,
          nextAttemptAt: null,
          updatedAt: now,
        })
        .where(owned);
      recordStage(null);
      attempt.application = "saved";
      recordStage("report");
      await reportAutoLabelUsage({ ...event, userId });
      recordStage(null);
      attempt.outcome = "complete";
      return { status: "complete" };
    } catch (error) {
      recordStage(null, true);
      if (mailHistoryRunId !== undefined) {
        throw error;
      }
      if (isAiCreditAdmissionBusy(error)) {
        const now = new Date();
        const retryAt = new Date(now.getTime() + AI_ADMISSION_RETRY_MS);
        recordStage("saveRetry");
        await db
          .update(gmailAutoLabelEvent)
          .set({
            lastError: AI_CREDIT_ADMISSION_BUSY_MESSAGE,
            nextAttemptAt: retryAt,
            updatedAt: now,
          })
          .where(owned);
        recordStage(null);
        attempt.outcome = "retry";
        attempt.retryReason = "admission_busy";
        return { reason: "admission_busy", retryAt, status: "retry" };
      }
      const now = new Date();
      if (
        error instanceof GmailBackgroundQuotaDeferredError ||
        error instanceof AiProviderDeferredError ||
        (error instanceof ORPCError && error.code === "CONFLICT")
      ) {
        throw error;
      }
      const attemptCount = event.attemptCount + 1;
      const retryAt = new Date(
        now.getTime() +
          Math.max(
            Math.min(
              AUTO_LABEL_RETRY_MAX_MS,
              AUTO_LABEL_RETRY_BASE_MS * 2 ** (attemptCount - 1)
            ),
            isGmailRateLimitedError(error) ? (error.retryAfterMs ?? 0) : 0
          )
      );
      recordStage("saveRetry");
      await db
        .update(gmailAutoLabelEvent)
        .set({
          attemptCount,
          lastError: getErrorMessage(error),
          nextAttemptAt: retryAt,
          updatedAt: now,
        })
        .where(owned);
      recordStage(null);
      if (isGmailRateLimitedError(error)) {
        throw error;
      }
      if (shouldReportAiTaskFailure(error, attemptCount)) {
        reportError(error, { operation: "gmail-sync:auto-label-message" });
      }
      attempt.outcome = "retry";
      attempt.retryReason = "failure";
      return { reason: "failure", retryAt, status: "retry" };
    }
  } finally {
    recordStage(null, true);
  }
};

export type GmailMessageCriticalTimings = {
  autoLabelMs: number;
  totalMs: number;
  verificationCodeMs: number;
};

type PendingSenderRule = {
  assertWorkActive: () => Promise<void>;
  markApplied: () => Promise<void>;
};

const applyGmailSenderRule = async ({
  accessToken,
  mailboxId,
  senderRule,
  snapshot,
  userId,
}: {
  accessToken: string;
  mailboxId: string;
  senderRule: PendingSenderRule;
  snapshot: CapturedMailSnapshot;
  userId: string;
}): Promise<"applied" | "unchanged" | "moved" | "missing"> => {
  const receivedAt = Number(snapshot.internalDate);
  if (
    (serverEnv.QUIETER_DEPLOYMENT_ENV === "local" &&
      serverEnv.QUIETER_LOCAL_PROVIDER_MODE !== "write") ||
    snapshot.labelIds.includes(MAILBOX_LABELS.sent) ||
    snapshot.labelIds.includes(MAILBOX_LABELS.drafts) ||
    !/^\d+$/u.test(snapshot.internalDate ?? "") ||
    receivedAt <= 0 ||
    receivedAt > Date.now() ||
    snapshot.truncation.headers
  ) {
    return "unchanged";
  }
  const from = snapshot.headers.filter(
    (header) => header.name.toLowerCase() === "from"
  );
  const sender =
    from.length === 1 ? parseIncomingSenderAddress(from[0].value) : null;
  if (!sender) {
    return "unchanged";
  }
  const [rule] = await db
    .select({ action: gmailSenderRule.action })
    .from(gmailSenderRule)
    .where(
      and(
        eq(gmailSenderRule.mailboxId, mailboxId),
        eq(gmailSenderRule.ownerUserId, userId),
        eq(gmailSenderRule.sender, sender),
        lt(gmailSenderRule.createdAt, new Date(receivedAt))
      )
    )
    .limit(1);
  if (rule === undefined) {
    return "unchanged";
  }
  if (
    snapshot.labelIds.includes(MAILBOX_LABELS.spam) ||
    snapshot.labelIds.includes(MAILBOX_LABELS.trash)
  ) {
    return "applied";
  }
  await senderRule.assertWorkActive();
  try {
    await mutateGmailMessage(
      accessToken,
      snapshot.id,
      rule.action === "trash"
        ? "trash"
        : {
            addLabelIds: [MAILBOX_LABELS.spam],
            removeLabelIds: [MAILBOX_LABELS.inbox],
          }
    );
  } catch (error) {
    if (isGmailServiceError(error) && error.status === 404) {
      return "missing";
    }
    throw error;
  }
  await senderRule.markApplied();
  return "moved";
};

export const processGmailMessage = async ({
  accessToken,
  assertWorkActive,
  automationRuntime,
  autoLabelEnabled,
  extractCodes,
  gmailMessageId,
  mailboxId,
  newMailLeaseToken,
  onAttemptComplete,
  onCriticalComplete,
  organizationId,
  recovering = false,
  runRules = false,
  senderRule,
  triggerActions = false,
  userId,
}: {
  accessToken: string;
  assertWorkActive?: () => Promise<void>;
  automationRuntime: MailAutomationRuntime;
  autoLabelEnabled: boolean;
  extractCodes: boolean;
  gmailMessageId: string;
  mailboxId: string;
  newMailLeaseToken?: string;
  onAttemptComplete?: (attempt: GmailMessageAttempt) => void;
  onCriticalComplete?: (
    timings: GmailMessageCriticalTimings
  ) => void | Promise<void>;
  organizationId: string | null;
  recovering?: boolean;
  runRules?: boolean;
  senderRule?: "applied" | PendingSenderRule;
  triggerActions?: boolean;
  userId: string;
}) => {
  const attempt: GmailMessageAttempt = {
    autoLabel: {
      application: "not_reached",
      failedStage: null,
      outcome: autoLabelEnabled ? "error" : "disabled",
      path: autoLabelEnabled ? "unresolved" : "disabled",
      providerMutationCount: 0,
      retryReason: null,
      stages: {},
    },
    autoLabelMs: 0,
    messageFetchCount: 0,
    outcome: "error",
    totalMs: 0,
    verificationCodeMs: 0,
    verificationCodeOutcome: extractCodes ? "error" : "disabled",
    verificationCodeRetryReason: null,
  };
  let messagePromise: ReturnType<typeof getMessageWithDetails> | null = null;
  let capturedSnapshot: CapturedMailSnapshot | undefined;
  const loadMessage = async () => {
    if (messagePromise === null) {
      const fetchStartedAt = performance.now();
      attempt.messageFetchCount += 1;
      messagePromise = (async () => {
        try {
          return await getMessageWithDetails(
            accessToken,
            gmailMessageId,
            undefined,
            (snapshot) => {
              capturedSnapshot = snapshot;
            }
          );
        } finally {
          attempt.messageFetchMs =
            (attempt.messageFetchMs ?? 0) +
            (performance.now() - fetchStartedAt);
        }
      })();
    }
    try {
      return await messagePromise;
    } catch (error) {
      if (isGmailServiceError(error) && error.status === 404) {
        return null;
      }
      throw error;
    }
  };

  const startedAt = performance.now();
  let verificationCodeMs = 0;
  let autoLabelMs = 0;
  try {
    let initialMessage =
      recovering || runRules || senderRule !== undefined
        ? await loadMessage()
        : null;
    const recoveredAt = Number(initialMessage?.internalDate);
    const recoveredAge =
      Number.isFinite(recoveredAt) && recoveredAt > 0
        ? Date.now() - recoveredAt
        : Infinity;
    const trigger =
      triggerActions &&
      (!recovering || recoveredAge <= RECOVERY_ACTION_MAX_AGE_MS);
    if (runRules || senderRule !== undefined) {
      let result: "applied" | "unchanged" | "moved" | "missing" = "unchanged";
      if (initialMessage === null) {
        result = "missing";
      } else if (senderRule === "applied") {
        result = "applied";
      } else if (
        senderRule &&
        !initialMessage.draftId &&
        capturedSnapshot?.id === gmailMessageId
      ) {
        result = await applyGmailSenderRule({
          accessToken,
          mailboxId,
          senderRule,
          snapshot: capturedSnapshot,
          userId,
        });
      }
      if (
        runRules &&
        result === "unchanged" &&
        assertWorkActive &&
        initialMessage &&
        !initialMessage.draftId &&
        capturedSnapshot?.id === gmailMessageId
      ) {
        const { applyGmailRules } = await import("./rules");
        const applied = await applyGmailRules({
          accessToken,
          assertWorkActive,
          mailboxId,
          snapshot: capturedSnapshot,
          userId,
        });
        if (applied.snapshot !== capturedSnapshot) {
          capturedSnapshot = applied.snapshot;
          initialMessage = {
            ...initialMessage,
            isUnread: capturedSnapshot.labelIds.includes(MAILBOX_LABELS.unread),
            labelIds: capturedSnapshot.labelIds,
          };
          messagePromise = Promise.resolve(initialMessage);
        }
        if (
          applied.matched &&
          capturedSnapshot.labelIds.some((label) =>
            AUTO_LABEL_EXCLUDED_LABELS.has(label)
          )
        ) {
          result = "applied";
        }
      }
      if (result !== "unchanged") {
        if (result === "moved") {
          messagePromise = null;
          capturedSnapshot = undefined;
          await loadMessage();
        }
        if (result !== "missing" && capturedSnapshot) {
          await writeGmailCapturedMessage({
            mailboxId,
            snapshot: capturedSnapshot,
            source: "history",
          });
        }
        attempt.autoLabel.outcome = "disabled";
        attempt.autoLabel.path = "disabled";
        attempt.verificationCodeOutcome = "disabled";
        attempt.criticalMs = performance.now() - startedAt;
        await onCriticalComplete?.({
          autoLabelMs,
          totalMs: attempt.criticalMs,
          verificationCodeMs,
        });
        attempt.outcome = "complete";
        return {
          autoLabel: { status: "disabled" } as const,
          verificationCode: { status: "disabled" } as const,
        };
      }
    }
    const [pendingLabel, pendingCode] = await Promise.all([
      recovering &&
      autoLabelEnabled &&
      (recoveredAge > RECOVERY_LABEL_MAX_AGE_MS ||
        initialMessage?.labelIds?.includes(MAILBOX_LABELS.unread) !== true)
        ? db
            .select({ id: gmailAutoLabelEvent.id })
            .from(gmailAutoLabelEvent)
            .where(
              and(
                eq(gmailAutoLabelEvent.mailboxId, mailboxId),
                isNull(gmailAutoLabelEvent.mailHistoryRunId),
                eq(gmailAutoLabelEvent.gmailMessageId, gmailMessageId)
              )
            )
            .limit(1)
        : undefined,
      recovering && extractCodes && recoveredAge > RECOVERY_CODE_MAX_AGE_MS
        ? db
            .select({ id: mailboxVerificationCode.id })
            .from(mailboxVerificationCode)
            .where(
              and(
                eq(mailboxVerificationCode.mailboxId, mailboxId),
                eq(mailboxVerificationCode.messageId, gmailMessageId)
              )
            )
            .limit(1)
        : undefined,
    ]);
    const shouldExtractCode = extractCodes && (pendingCode?.length ?? 1) > 0;
    const shouldLabel = autoLabelEnabled && (pendingLabel?.length ?? 1) > 0;
    if (!shouldLabel) {
      attempt.autoLabel.outcome = "disabled";
      attempt.autoLabel.path = "disabled";
    }
    const [verificationCode, autoLabel, observation] = await Promise.allSettled(
      [
        shouldExtractCode
          ? runReceiveStage({
              execute: async (identity) =>
                await processMailVerificationCode({
                  assertWorkActive,
                  getBudgetStatus: automationRuntime.getBudgetStatus,
                  loadMessage,
                  mailboxId: identity.mailboxId,
                  messageId: identity.messageId,
                  organizationId,
                  userId,
                }),
              identity: { mailboxId, messageId: gmailMessageId },
              onAttempt: (stage) => {
                verificationCodeMs = stage.elapsedMs;
                if (stage.status === "failed") {
                  attempt.verificationCodeOutcome = "error";
                }
              },
              stage: "verification_code",
            })
          : Promise.resolve({ status: "disabled" } as const),
        shouldLabel
          ? runReceiveStage({
              execute: async (identity) =>
                await processAutoLabelMessage({
                  accessToken,
                  assertWorkActive,
                  attempt: attempt.autoLabel,
                  getAutoLabelContext: automationRuntime.getAutoLabelContext,
                  getBudgetStatus: automationRuntime.getBudgetStatus,
                  gmailMessageId: identity.messageId,
                  loadMessage,
                  mailboxId: identity.mailboxId,
                  userId,
                }),
              identity: { mailboxId, messageId: gmailMessageId },
              onAttempt: (stage) => {
                autoLabelMs = stage.elapsedMs;
                if (stage.status === "failed") {
                  attempt.autoLabel.outcome = "error";
                }
              },
              stage: "auto_label",
            })
          : Promise.resolve({ status: "disabled" } as const),
        loadMessage().then(async (message) => {
          if (capturedSnapshot === undefined) {
            return;
          }
          const snapshot = capturedSnapshot;
          const receivedAt = Number(message?.internalDate);
          const incoming =
            message &&
            !message.draftId &&
            message.labelIds?.some((label) =>
              AUTO_LABEL_EXCLUDED_LABELS.has(label)
            ) !== true &&
            Number.isFinite(receivedAt) &&
            receivedAt > 0
              ? {
                  messageId: message.id,
                  receivedAt: new Date(receivedAt),
                  threadId: message.threadId,
                }
              : undefined;
          await writeGmailCapturedMessage({
            mailboxId,
            newMail:
              incoming && newMailLeaseToken
                ? {
                    leaseToken: newMailLeaseToken,
                    receivedAt: incoming.receivedAt,
                  }
                : undefined,
            notify: incoming !== undefined && trigger,
            snapshot,
            source: "history",
          });
          await Promise.all([
            handleSnoozeInbound({
              mailboxId,
              messageId: snapshot.id,
              threadId: snapshot.threadId,
            }),
            incoming
              ? observeReminderMail({
                  ...incoming,
                  mailboxId,
                  suggest: trigger,
                })
              : undefined,
          ]);
        }),
      ]
    );
    const labelFinishedAt = performance.now();
    attempt.autoLabelMs = autoLabelMs;
    attempt.criticalMs = labelFinishedAt - startedAt;
    attempt.verificationCodeMs = verificationCodeMs;
    if (verificationCode.status === "fulfilled") {
      attempt.verificationCodeOutcome = verificationCode.value.status;
      if (verificationCode.value.status === "retry") {
        attempt.verificationCodeRetryReason = verificationCode.value.reason;
      }
    }
    if (
      observation.status === "fulfilled" &&
      verificationCode.status === "fulfilled" &&
      verificationCode.value.status !== "retry" &&
      autoLabel.status === "fulfilled" &&
      autoLabel.value.status !== "retry"
    ) {
      await onCriticalComplete?.({
        autoLabelMs,
        totalMs: labelFinishedAt - startedAt,
        verificationCodeMs,
      });
    }

    const followUpStartedAt = performance.now();
    const followUpOutcomes = await Promise.allSettled([
      loadMessage().then(async (message) => {
        if (message) {
          await captureMailboxMessageMemory({
            actorUserId: userId,
            mailboxId,
            message,
            source: "sync",
          });
        }
      }),
      trigger
        ? loadMessage().then(async (message) => {
            if (
              message !== null &&
              !message.draftId &&
              message.labelIds?.some((label) =>
                AUTO_LABEL_EXCLUDED_LABELS.has(label)
              ) !== true
            ) {
              const receivedAt = Number(message.internalDate);
              if (!Number.isFinite(receivedAt) || receivedAt <= 0) {
                throw new Error("Gmail message is missing its arrival time.");
              }
              await assertWorkActive?.();
              await runReceiveStage({
                execute: async (identity) =>
                  await enqueueMailAgentMessage({
                    mailboxId: identity.mailboxId,
                    messageId: identity.messageId,
                    receivedAt: new Date(receivedAt),
                    threadId: message.threadId,
                  }),
                identity: { mailboxId, messageId: message.id },
                stage: "personal_actions",
              });
            }
          })
        : undefined,
    ]);
    attempt.followUpMs = performance.now() - followUpStartedAt;
    const failures = new Set<unknown>();
    let throttled: GmailServiceError | undefined;
    for (const outcome of [
      verificationCode,
      autoLabel,
      observation,
      ...followUpOutcomes,
    ]) {
      if (outcome?.status === "rejected") {
        const error: unknown = outcome.reason;
        failures.add(error);
        if (
          isGmailRateLimitedError(error) &&
          (throttled === undefined ||
            (error.retryAfterMs ?? MAILBOX_RATE_LIMIT_RETRY_MS) >
              (throttled.retryAfterMs ?? MAILBOX_RATE_LIMIT_RETRY_MS))
        ) {
          throttled = error;
        }
      }
    }
    if (throttled !== undefined) {
      for (const failure of failures) {
        if (
          !isGmailRateLimitedError(failure) &&
          !isAiCreditAdmissionBusy(failure) &&
          !(failure instanceof ORPCError && failure.status < 500)
        ) {
          reportError(failure, { operation: "gmail-sync:message-work" });
        }
      }
      throw throttled;
    }
    if (failures.size > 0) {
      const [failure] = failures;
      throw failure;
    }
    attempt.outcome =
      (autoLabel.status === "fulfilled" &&
        autoLabel.value.status === "retry") ||
      (verificationCode.status === "fulfilled" &&
        verificationCode.value.status === "retry")
        ? "retry"
        : "complete";
    return {
      autoLabel: autoLabel?.status === "fulfilled" ? autoLabel.value : null,
      verificationCode:
        verificationCode?.status === "fulfilled"
          ? verificationCode.value
          : null,
    };
  } finally {
    attempt.totalMs = performance.now() - startedAt;
    try {
      onAttemptComplete?.(attempt);
    } catch {
      // Ignore diagnostic observer failures.
    }
  }
};
