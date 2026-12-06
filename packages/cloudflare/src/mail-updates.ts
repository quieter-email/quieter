import { withRequestDatabaseClient } from "@quieter/database/client";
import {
  MAIL_DISPATCH_NOTICE,
  MAIL_DISPATCH_PROBE_ID,
  mailDispatchProbePath,
  mailDispatchProbeSchema,
} from "@quieter/mail/dispatch";
import {
  mailConnectionSchema,
  mailUpdateSchema,
  verifyMailPayload,
} from "@quieter/mail/updates";
import type { MailUpdate } from "@quieter/mail/updates";
import {
  findGmailUpdateMailboxIds,
  listMailUpdateRecipients,
} from "@quieter/orpc/mail-updates";
import { sql } from "drizzle-orm";
import { z } from "zod";

import { readBoundedJson } from "./bounded-json";
import { handleMailSnoozeWake } from "./mail-snooze-wake";
import { handleReminderWake } from "./reminder-wake";
import { retryMailBroadcast } from "./retry-mail-broadcast";
import { handleScheduledSendWake } from "./scheduled-send-wake";
import { readLinkedSecret, reportWorkerError } from "./worker-runtime";

export const broadcastMailUpdate = async (
  env: Pick<Env, "MailLiveUser">,
  event: MailUpdate,
  recipientUserIds?: readonly string[]
) => {
  const recipients =
    recipientUserIds ??
    (await withRequestDatabaseClient(
      async () => await listMailUpdateRecipients(event.mailboxId)
    ));
  // Bounded fan-out also limits pressure from large shared mailboxes.
  const failures: unknown[] = [];
  for (let offset = 0; offset < recipients.length; offset += 10) {
    const results = await Promise.allSettled(
      recipients.slice(offset, offset + 10).map(async (userId) => {
        const response = await retryMailBroadcast(async () => {
          const stub = env.MailLiveUser.get(
            env.MailLiveUser.idFromName(userId)
          );
          return await stub.fetch("https://internal/mail/events", {
            body: JSON.stringify(event),
            method: "POST",
          });
        });
        if (!response.ok) {
          throw new Error("Mail broadcast failed.");
        }
      })
    );
    for (const result of results) {
      if (result.status === "rejected") {
        failures.push(result.reason);
      }
    }
  }
  if (failures.length > 0) {
    throw new AggregateError(failures, "Mail broadcast failed.");
  }
};

export const handleMailUpdates = async (
  request: Request,
  env: Env,
  ctx?: Pick<ExecutionContext, "waitUntil">
) => {
  const url = new URL(request.url);
  if (url.pathname === "/mail/snooze/wake") {
    return await handleMailSnoozeWake(request, env);
  }
  if (url.pathname === "/mail/scheduled-send/wake") {
    return await handleScheduledSendWake(request, env);
  }
  if (url.pathname === "/mail/reminders/wake") {
    return await handleReminderWake(request, env);
  }
  const secret = readLinkedSecret(env.SST_RESOURCE_GmailLiveSyncTokenSecret);
  if (url.pathname === mailDispatchProbePath && request.method === "POST") {
    const body = await readBoundedJson(request, 1024);
    const provided = request.headers.get("x-mail-signature") ?? "";
    if (!(await verifyMailPayload(JSON.stringify(body), provided, secret))) {
      return new Response(null, { status: 401 });
    }
    const probe = mailDispatchProbeSchema.safeParse(body);
    const now = Date.now();
    if (
      !probe.success ||
      probe.data.expiresAt <= now ||
      probe.data.expiresAt > now + 30_000
    ) {
      return new Response(null, { status: 400 });
    }
    let wake: Promise<boolean> | undefined;
    // Both values are static protocol constants. The probe never inserts mail.
    await withRequestDatabaseClient(
      async (client) => {
        await client.execute(
          sql.raw(`do $$ begin
        raise notice using message = '${MAIL_DISPATCH_NOTICE}', detail = '${MAIL_DISPATCH_PROBE_ID}';
      end $$`)
        );
      },
      {
        defer: (task) => {
          wake = task;
        },
      }
    );
    return new Response(null, { status: (await wake) === true ? 204 : 503 });
  }
  if (url.pathname === "/mail/live") {
    if (
      request.method !== "GET" ||
      request.headers.get("upgrade")?.toLowerCase() !== "websocket"
    ) {
      return new Response(null, { status: 426 });
    }
    const ticket = url.searchParams.get("ticket") ?? "";
    if (
      !(await verifyMailPayload(
        ticket,
        url.searchParams.get("signature") ?? "",
        secret
      ))
    ) {
      return new Response(null, { status: 401 });
    }
    const payload = mailConnectionSchema.parse(JSON.parse(ticket));
    if (payload.expiresAt <= Date.now()) {
      return new Response(null, { status: 401 });
    }
    return await env.MailLiveUser.get(
      env.MailLiveUser.idFromName(payload.userId)
    ).fetch(request);
  }
  if (url.pathname !== "/mail/events" || request.method !== "POST") {
    return new Response(null, { status: 404 });
  }
  // Verify the exact bytes without accepting an unbounded request body.
  const value: unknown = await readBoundedJson(request, 16_384);
  const body = JSON.stringify(value);
  if (
    !(await verifyMailPayload(
      body,
      request.headers.get("x-mail-signature") ?? "",
      secret
    ))
  ) {
    return new Response(null, { status: 401 });
  }
  const payload = z
    .object({
      deferDelivery: z.literal(true).optional(),
      event: mailUpdateSchema,
      expiresAt: z.number(),
      purpose: z.literal("mail-event"),
      recipientUserIds: z.array(z.string().min(1)).max(100).optional(),
    })
    .parse(value);
  if (
    payload.expiresAt <= Date.now() ||
    payload.expiresAt > Date.now() + 30_000
  ) {
    return new Response(null, { status: 401 });
  }
  const delivery = broadcastMailUpdate(
    env,
    payload.event,
    payload.recipientUserIds
  );
  if (payload.deferDelivery === true && ctx !== undefined) {
    ctx.waitUntil(
      (async () => {
        try {
          await delivery;
        } catch (error) {
          reportWorkerError(error, { route: "/mail/events" });
        }
      })()
    );
    return new Response(null, { status: 202 });
  }
  await delivery;
  return new Response(null, { status: 204 });
};

export const broadcastGmailUpdate = async (
  env: Pick<Env, "MailLiveUser">,
  emailAddress: string,
  type: MailUpdate["type"],
  revision?: string
) => {
  try {
    const mailboxes = await withRequestDatabaseClient(
      async () => await findGmailUpdateMailboxIds(emailAddress)
    );
    for (const box of mailboxes) {
      await broadcastMailUpdate(env, {
        eventId: crypto.randomUUID(),
        mailboxId: box.id,
        revision,
        type,
      });
    }
  } catch (error) {
    reportWorkerError(error, {
      category: "mail_broadcast_error",
      route: "mail-updates",
    });
  }
};
