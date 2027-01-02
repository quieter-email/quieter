import { withRequestDatabaseClient } from "@quieter/database/client";
import { serverEnv } from "@quieter/env/server";
import {
  MAIL_DISPATCH_BATCH_SIZE,
  MAIL_DISPATCH_PROBE_ID,
  MAIL_DISPATCH_SHARD_COUNT,
  mailDispatchEventSchema,
  mailDispatchPath,
  mailDispatchRepairJobSchema,
  mailDispatchRequestSchema,
} from "@quieter/mail/dispatch";
import type { MailDispatchEvent } from "@quieter/mail/dispatch";
import { verifyMailPayload } from "@quieter/mail/updates";
import {
  answerGmailLiveCall,
  GMAIL_LIVE_PATH,
} from "@quieter/orpc/gmail-live/remote";
import {
  claimMailDispatchEvents,
  completeMailDispatchEvents,
  enrollGmailDispatch,
} from "@quieter/orpc/mail-dispatch";
import { listMailUpdateRecipients } from "@quieter/orpc/mail-updates";

import { readBoundedJson } from "./bounded-json";
import { sendGmailProcessingJob } from "./gmail-processing";
import { broadcastMailUpdate } from "./mail-updates";
import { requestErrorResponse } from "./request-error";
import {
  readLinkedSecret,
  reportWorkerError,
  runScheduledJob,
  withSentryReporting,
} from "./worker-runtime";

const dispatchEvent = async (
  env: Env,
  event: MailDispatchEvent,
  eventId: string
) => {
  switch (event.kind) {
    case "gmail": {
      if (env.GmailProcessingWorker === undefined) {
        throw new Error(
          "Cannot deliver a Gmail wake without the processing Worker."
        );
      }
      const outcome = await sendGmailProcessingJob(env, {
        dueAt: event.dueAt,
        kind: "dispatch-wake",
        mailboxId: event.mailboxId,
        tasks: event.tasks,
      });
      if (outcome.action !== "ack") {
        throw new Error("Mailbox event wake was deferred.");
      }
      break;
    }
    case "gmail-enrollment": {
      if (
        env.GmailProcessingWorker !== undefined &&
        (await enrollGmailDispatch())
      ) {
        await env.MailDispatchRepairQueue.sendBatch(
          Array.from({ length: MAIL_DISPATCH_SHARD_COUNT }, (_, shard) => ({
            body: { shard },
          }))
        );
      }
      break;
    }
    case "live": {
      const currentRecipients = await listMailUpdateRecipients(
        event.update.mailboxId
      );
      const { recipientUserIds } = event;
      const recipients =
        recipientUserIds === undefined
          ? currentRecipients
          : currentRecipients.filter((recipient) =>
              recipientUserIds.includes(recipient)
            );
      await broadcastMailUpdate(env, event.update, recipients);
      break;
    }
    case "maintenance":
    case "maintenance-enrollment": {
      const response =
        event.kind === "maintenance"
          ? await env.MAIL_MAINTENANCE.fetch(
              "https://maintenance.internal/internal/maintenance/dispatch",
              {
                body: JSON.stringify({
                  dueAt: event.dueAt,
                  scopeKey: event.scopeKey,
                  task: event.task,
                }),
                headers: { "content-type": "application/json" },
                method: "POST",
              }
            )
          : await env.MAIL_MAINTENANCE.fetch(
              "https://maintenance.internal/internal/maintenance/bootstrap",
              { method: "POST" }
            );
      if (
        event.kind === "maintenance" &&
        (response.status === 400 || response.status === 413)
      ) {
        reportWorkerError(new Error("Invalid mail maintenance event."), {
          eventId,
          route: mailDispatchPath,
          status: response.status,
        });
      } else if (!response.ok) {
        throw new Error("Mail maintenance did not accept work.");
      }
      break;
    }
    default: {
      const unsupported: never = event;
      throw new Error(`Unsupported mail dispatch event ${String(unsupported)}`);
    }
  }
};

const drainMailDispatch = async (
  env: Env,
  scope: Parameters<typeof claimMailDispatchEvents>[0]
) => {
  const events = await claimMailDispatchEvents(scope);
  let delivered = 0;
  const concurrency = 8;
  for (let offset = 0; offset < events.length; offset += concurrency) {
    const completed = await Promise.all(
      events
        .slice(offset, offset + concurrency)
        .map(async ({ id, payload }) => {
          const parsed = mailDispatchEventSchema.safeParse(payload);
          try {
            if (parsed.success) {
              await dispatchEvent(env, parsed.data, id);
            } else {
              reportWorkerError(
                new Error("Invalid stored mail dispatch event."),
                {
                  route: mailDispatchPath,
                }
              );
            }
            return [id];
          } catch (error) {
            reportWorkerError(error, {
              operation: parsed.data?.kind,
              route: mailDispatchPath,
            });
            return [];
          }
        })
    );
    const completedIds = completed.flat();
    // oxlint-disable-next-line no-await-in-loop -- Record successful deliveries before the next wave.
    await completeMailDispatchEvents(completedIds);
    delivered += completedIds.length;
  }
  return { claimed: events.length, delivered };
};

const repairMailDispatchShard = async (env: Env, shard: number) => {
  const { claimed } = await drainMailDispatch(env, { shard });
  if (claimed === MAIL_DISPATCH_BATCH_SIZE) {
    await env.MailDispatchRepairQueue.send({ shard });
  }
};

export const repairMailDispatch = async (env: Env) => {
  await withRequestDatabaseClient(async () => {
    const results = await Promise.allSettled(
      Array.from({ length: MAIL_DISPATCH_SHARD_COUNT }, async (_, shard) => {
        await repairMailDispatchShard(env, shard);
      })
    );
    const errors: unknown[] = [];
    for (const result of results) {
      if (result.status === "rejected") {
        errors.push(result.reason);
      }
    }
    if (errors.length > 0) {
      throw new AggregateError(errors, "Mail dispatch repair failed.");
    }
  });
};

export const processMailDispatchRepairQueue = async (
  batch: MessageBatch,
  env: Env
) => {
  await Promise.all(
    batch.messages.map(async (message) => {
      const repair = mailDispatchRepairJobSchema.safeParse(message.body);
      if (repair.success) {
        try {
          await withRequestDatabaseClient(async () => {
            await repairMailDispatchShard(env, repair.data.shard);
          });
        } catch (error) {
          reportWorkerError(error, {
            operation: "dispatch-repair",
            route: "queue",
          });
          throw error;
        }
      } else {
        reportWorkerError(new Error("Invalid dispatch repair job"), {
          operation: "dispatch-repair",
          route: "queue",
        });
      }
      message.ack();
    })
  );
};

export const handleMailDispatch = async (
  request: Request,
  env: Env,
  ctx?: Pick<ExecutionContext, "waitUntil">
) => {
  const url = new URL(request.url);
  if (url.pathname === GMAIL_LIVE_PATH && !url.search) {
    return await answerGmailLiveCall(
      request,
      serverEnv.QUIETER_GMAIL_LIVE_SECRET,
      {
        async onProductionWake(mailboxId) {
          if (env.GmailProcessingWorker === undefined) {
            return;
          }
          const delivery = sendGmailProcessingJob(env, {
            kind: "dispatch-wake",
            mailboxId,
            tasks: ["sync"],
          }).catch((error: unknown) => {
            reportWorkerError(error, { route: GMAIL_LIVE_PATH });
          });
          if (ctx) {
            ctx.waitUntil(delivery);
          } else {
            await delivery;
          }
        },
        runWithDb: withRequestDatabaseClient,
      }
    );
  }
  if (
    request.method !== "POST" ||
    url.pathname !== mailDispatchPath ||
    url.search !== ""
  ) {
    return new Response(null, { status: 404 });
  }

  try {
    const body = await readBoundedJson(request, 4096);
    if (
      !(await verifyMailPayload(
        JSON.stringify(body),
        request.headers.get("x-mail-signature") ?? "",
        readLinkedSecret(env.SST_RESOURCE_GmailLiveSyncTokenSecret)
      ))
    ) {
      return new Response(null, { status: 401 });
    }
    const now = Date.now();
    const payload = mailDispatchRequestSchema.safeParse(body);
    if (
      !payload.success ||
      payload.data.expiresAt <= now ||
      payload.data.expiresAt > now + 30_000
    ) {
      return new Response(null, { status: 400 });
    }
    const delivery = withRequestDatabaseClient(
      async () =>
        await drainMailDispatch(env, { eventIds: payload.data.eventIds })
    );
    if (
      ctx !== undefined &&
      !payload.data.eventIds.includes(MAIL_DISPATCH_PROBE_ID)
    ) {
      ctx.waitUntil(
        (async () => {
          try {
            await delivery;
          } catch (error) {
            reportWorkerError(error, { route: mailDispatchPath });
          }
        })()
      );
      return new Response(null, { status: 202 });
    }
    const outcome = await delivery;
    return new Response(null, {
      status: outcome.claimed === outcome.delivered ? 204 : 503,
    });
  } catch (error) {
    return requestErrorResponse(error, mailDispatchPath);
  }
};

export default withSentryReporting({
  fetch: handleMailDispatch,
  queue: processMailDispatchRepairQueue,
  async scheduled(_event, env) {
    const tasks =
      serverEnv.QUIETER_SELF_HOSTED === true
        ? ["repair"]
        : ["bulk-mail-jobs", "snoozes", "managed-auto-labels", "older-mail"];
    const results = await Promise.allSettled([
      runScheduledJob("dispatch-repair", repairMailDispatch, env),
      ...tasks.map(async (task) => {
        await runScheduledJob(`dispatch-${task}`, async () => {
          const response = await env.MAIL_MAINTENANCE.fetch(
            `https://maintenance.internal/internal/maintenance/${task}`,
            { method: "POST" }
          );
          if (!response.ok) {
            throw new Error(`Mail maintenance did not accept ${task} repair.`);
          }
        });
      }),
    ]);
    const failed = results.find((result) => result.status === "rejected");
    if (failed !== undefined) {
      throw failed.reason;
    }
  },
} satisfies ExportedHandler<Env>);
