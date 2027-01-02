import { withRequestDatabaseClient } from "@quieter/database/client";
import { serverEnv } from "@quieter/env/server";
import { gmailAutomationKindSchema } from "@quieter/mail/updates";
import { getGmailMailboxAutomationWakes } from "@quieter/orpc/gmail-mailbox-automation/readiness";
import { isBulkMailChangingMailbox } from "@quieter/orpc/mail-updates";

import {
  gmailDispatchSchema,
  gmailMailboxScheduler,
} from "./gmail-mailbox-scheduler";
import type {
  GmailDispatch,
  GmailMailboxScheduler,
} from "./gmail-mailbox-scheduler";
import { withProjectGmailQuota } from "./gmail-project-quota";
import { broadcastMailUpdate } from "./mail-updates";
import { retryDurableObject } from "./retry-durable-object";
import { reportWorkerError } from "./worker-runtime";

type ExecutionOutcome = Parameters<GmailMailboxScheduler["finish"]>[1];
const RECONCILIATION_INTERVAL_MS = 2 * 60 * 60_000;

const runGmailMailboxTask = async (
  { mailboxId, notification, task }: GmailDispatch,
  env: Env
): Promise<ExecutionOutcome> => {
  const automation = gmailAutomationKindSchema.safeParse(task);
  if (automation.success) {
    if (serverEnv.QUIETER_SELF_HOSTED === true) {
      return { nextAt: null };
    }
    const { processGmailMailboxAutomation } =
      await import("@quieter/orpc/gmail-mailbox-automation");
    const result = await processGmailMailboxAutomation({
      allowLocal: serverEnv.QUIETER_LOCAL_PROVIDER_MODE === "write",
      kind: automation.data,
      limit: task === "actions" ? 1 : 4,
      mailboxId,
      manualOnly: false,
    });
    return {
      nextAt:
        result.nextWakeAt === null
          ? null
          : Math.max(result.nextWakeAt, Date.now() + 1000),
    };
  }

  const notify = async () => {
    if (serverEnv.QUIETER_GMAIL_EVENTS_ENABLED === true) {
      return;
    }
    try {
      if (task === "sync" && (await isBulkMailChangingMailbox(mailboxId))) {
        return;
      }
      await broadcastMailUpdate(env, {
        eventId: crypto.randomUUID(),
        mailboxId,
        type: "mailbox.changed",
      });
    } catch (error) {
      reportWorkerError(error, {
        category: "gmail_mailbox_broadcast_failed",
        route: "queue",
      });
    }
  };
  if (task === "sync") {
    if (notification === undefined) {
      const { pruneCompletedGmailMessageWork } =
        await import("@quieter/orpc/gmail-work");
      await pruneCompletedGmailMessageWork(mailboxId);
    }
    const { maintainGmailPubSubMailbox } =
      await import("@quieter/orpc/gmail-pubsub");
    const result = await maintainGmailPubSubMailbox({
      ...notification,
      mailboxId,
      topicName: env.GMAIL_PUBSUB_TOPIC,
    });
    if (result.status === "skipped" || result.status === "retired") {
      return { nextAt: null, retired: result.status === "retired" };
    }
    if (result.status === "busy") {
      const retryAt = Date.now() + result.retryAfterMs;
      return { nextAt: retryAt, retryAt };
    }
    await notify();
    const now = Date.now();
    let messageWakes: Partial<Record<"fresh" | "catchup", number>> = {
      catchup: now,
      fresh: now,
    };
    if (serverEnv.QUIETER_GMAIL_EVENTS_ENABLED === true) {
      const { getGmailMessageWorkWake } =
        await import("@quieter/orpc/gmail-work");
      const candidates = await Promise.all(
        (["fresh", "catchup"] as const).map(async (priority) => {
          const { nextWakeAt } = await getGmailMessageWorkWake({
            mailboxId,
            priority,
          });
          return { nextWakeAt, priority };
        })
      );
      messageWakes = Object.fromEntries(
        candidates.flatMap(({ nextWakeAt, priority }) =>
          nextWakeAt === null ? [] : [[priority, nextWakeAt.getTime()]]
        )
      );
    }
    return {
      continueNotification: result.status === "pending",
      nextAt:
        result.status === "pending"
          ? now + 5000
          : Math.min(
              now +
                RECONCILIATION_INTERVAL_MS +
                Math.floor(Math.random() * 10 * 60_000),
              result.nextWatchAt === null
                ? Infinity
                : Math.max(now + 5000, result.nextWatchAt)
            ),
      wakeDiscovery: result.needsFreshDiscovery && notification !== undefined,
      wakes: {
        ...(serverEnv.QUIETER_SELF_HOSTED === true
          ? {}
          : await getGmailMailboxAutomationWakes(mailboxId)),
        ...messageWakes,
      },
    };
  }

  const {
    createGmailAutomationRuntime,
    discoverFreshGmailMessages,
    getGmailMessageWorkWake,
    processNextGmailMessageWork,
  } = await import("@quieter/orpc/gmail-work");
  if (task === "discover") {
    const { willNeedGmailFreshDiscovery } =
      await import("@quieter/orpc/gmail-pubsub");
    if (
      !(await willNeedGmailFreshDiscovery({
        mailboxId,
        observedHistoryId: notification?.observedHistoryId,
      }))
    ) {
      return { nextAt: null };
    }
    const result = await discoverFreshGmailMessages({
      mailboxId,
      notificationReceivedAt: notification?.notificationReceivedAt,
    });
    return result.ignored
      ? { nextAt: null }
      : { nextAt: null, wakes: { fresh: Date.now() } };
  }

  if (task !== "fresh" && task !== "catchup") {
    throw new Error("Unknown Gmail mailbox task.");
  }
  const work = { mailboxId, priority: task };
  const runtimes = new Map<
    string,
    ReturnType<typeof createGmailAutomationRuntime>
  >();
  let broadcast: Promise<void> | undefined;
  const outcomes = await Promise.allSettled(
    Array.from(
      { length: task === "fresh" ? 2 : 6 },
      async () =>
        await processNextGmailMessageWork({
          ...work,
          automationRuntime: (context) => {
            const key = JSON.stringify([
              context.mailboxId,
              context.userId,
              context.organizationId,
              context.accessToken,
            ]);
            const existing = runtimes.get(key);
            if (existing !== undefined) {
              return existing;
            }
            const runtime = createGmailAutomationRuntime(context);
            runtimes.set(key, runtime);
            return runtime;
          },
          onAttemptComplete: (attempt) => {
            // oxlint-disable-next-line no-console -- Timing snapshots contain no mailbox or message data.
            console.info({ event: "gmail_processing_attempt", ...attempt });
          },
          onCriticalComplete: async () => {
            broadcast ??= notify();
            await broadcast;
          },
        })
    )
  );
  if (
    outcomes.some(
      (outcome) =>
        outcome.status === "fulfilled" && outcome.value.status === "complete"
    )
  ) {
    await notify();
  }
  const failure = outcomes.find((outcome) => outcome.status === "rejected");
  if (failure !== undefined) {
    throw failure.reason;
  }

  const wake = await getGmailMessageWorkWake(work);
  const idle = outcomes.every(
    (outcome) =>
      outcome.status === "fulfilled" && outcome.value.status === "idle"
  );
  return {
    nextAt:
      wake.nextWakeAt === null
        ? null
        : Math.max(wake.nextWakeAt.getTime(), Date.now() + (idle ? 5000 : 0)),
    wakes:
      idle || serverEnv.QUIETER_SELF_HOSTED === true
        ? undefined
        : await getGmailMailboxAutomationWakes(mailboxId),
  };
};

const INACTIVE_RECHECK_MS = 24 * 60 * 60_000;

const runAdmittedTask = async (
  dispatch: GmailDispatch,
  env: Env
): Promise<ExecutionOutcome> => {
  const { pauseIdleGmailMailbox, pruneFreeGmailCopies } =
    await import("@quieter/orpc/gmail-free-usage");
  const applyFreeLimits =
    serverEnv.QUIETER_SELF_HOSTED !== true ||
    serverEnv.QUIETER_SELF_HOST_BUSINESS === true;
  if (
    applyFreeLimits &&
    dispatch.task === "sync" &&
    dispatch.notification === undefined
  ) {
    try {
      await pruneFreeGmailCopies(dispatch.mailboxId);
    } catch (error) {
      // New mail matters more than removing old copies on time.
      reportWorkerError(error, {
        category: "gmail_copy_pruning_failed",
        route: "queue",
      });
    }
  }
  if (applyFreeLimits && (await pauseIdleGmailMailbox(dispatch.mailboxId))) {
    return dispatch.task === "sync"
      ? { nextAt: Date.now() + INACTIVE_RECHECK_MS, wakes: {} }
      : { nextAt: null };
  }
  const { withGmailLive } = await import("@quieter/orpc/gmail-live");
  const result = await withGmailLive(
    dispatch.mailboxId,
    async () => await runGmailMailboxTask(dispatch, env)
  );
  if (result.kind === "ran") {
    return result.value;
  }
  if (result.kind === "waiting") {
    return { nextAt: result.retryAt, retryAt: result.retryAt };
  }
  const interval =
    serverEnv.QUIETER_DEPLOYMENT_ENV === "staging"
      ? 60_000
      : RECONCILIATION_INTERVAL_MS;
  return { nextAt: dispatch.task === "sync" ? Date.now() + interval : null };
};

export const executeGmailMailboxDispatch = async (
  batch: MessageBatch,
  env: Env
) => {
  const {
    AiProviderDeferredError,
    GmailBackgroundQuotaDeferredError,
    isGmailRateLimitedError,
  } = await import("@quieter/orpc/gmail-work");
  await Promise.all(
    batch.messages.map(async (message) => {
      const parsed = gmailDispatchSchema.safeParse(message.body);
      if (!parsed.success) {
        reportWorkerError(new Error("Invalid Gmail dispatch job"), {
          category: "gmail_mailbox_dispatch_invalid",
          route: "queue",
        });
        message.retry();
        return;
      }
      const dispatch = parsed.data;
      try {
        const executionId = crypto.randomUUID();
        const started = await retryDurableObject(
          async () =>
            await gmailMailboxScheduler(env, dispatch.mailboxId).start(
              dispatch,
              executionId
            )
        );
        if (!started) {
          message.ack();
          return;
        }
        let outcome: ExecutionOutcome;
        try {
          outcome = await withRequestDatabaseClient(
            async () =>
              await withProjectGmailQuota(
                env,
                dispatch,
                async () => await runAdmittedTask(dispatch, env)
              )
          );
        } catch (error) {
          if (
            error instanceof GmailBackgroundQuotaDeferredError ||
            error instanceof AiProviderDeferredError
          ) {
            outcome = { nextAt: error.retryAt, retryAt: error.retryAt };
          } else {
            reportWorkerError(error, {
              category: "gmail_mailbox_execution_failed",
              operation: dispatch.task,
              route: "queue",
            });
            const retryAt =
              Date.now() +
              (isGmailRateLimitedError(error)
                ? Math.max(1000, error.retryAfterMs ?? 60_000)
                : 60_000);
            outcome = { nextAt: retryAt, retryAt };
          }
        }
        const applied = await retryDurableObject(
          async () =>
            await gmailMailboxScheduler(env, dispatch.mailboxId).finish(
              dispatch,
              outcome
            ),
          "finish"
        );
        if (
          applied &&
          serverEnv.QUIETER_GMAIL_EVENTS_ENABLED !== true &&
          dispatch.task === "sync" &&
          outcome.retryAt === undefined &&
          outcome.wakes !== undefined
        ) {
          const { recordGmailSchedulerHeartbeat } =
            await import("@quieter/orpc/gmail-pubsub");
          await withRequestDatabaseClient(async () => {
            await recordGmailSchedulerHeartbeat(dispatch.mailboxId);
          });
        }
        message.ack();
      } catch (error) {
        reportWorkerError(error, {
          category: "gmail_mailbox_completion_failed",
          operation: dispatch.task,
          route: "queue",
        });
        message.retry();
      }
    })
  );
};
