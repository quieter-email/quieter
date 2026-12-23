import { ORPCError } from "@orpc/server";
import {
  assertLocalMailApiFixtureDatabase,
  db,
} from "@quieter/database/client";
import {
  mailbox,
  mailWebhook,
  mailWebhookDelivery as delivery,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { reportError } from "@quieter/observability";
import { and, eq, isNotNull, lt, lte, sql } from "drizzle-orm";

import { loadWebhookMessage } from "./message";
import { authorizeWebhook, readWebhookUrl } from "./settings";
import { buildWebhookRequest } from "./transport";

type Receiver = (request: Request) => Promise<Response>;
const maxAttempts = 6;

const postNotification = async (
  claim: typeof delivery.$inferSelect,
  receive: Receiver
) => {
  const [subscription] = await db
    .select({ hook: mailWebhook })
    .from(mailWebhook)
    .innerJoin(mailbox, eq(mailbox.id, mailWebhook.mailboxId))
    .where(
      and(eq(mailWebhook.id, claim.webhookId), eq(mailbox.status, "connected"))
    );
  if (subscription === undefined) {
    return "discard";
  }
  const { hook } = subscription;
  const provider = await authorizeWebhook(hook).catch((error: unknown) => {
    if (error instanceof ORPCError && error.code === "NOT_FOUND") {
      return null;
    }
    throw error;
  });
  if (!provider) {
    await db.delete(mailWebhook).where(eq(mailWebhook.id, hook.id));
    return "discard";
  }
  const message = await loadWebhookMessage(provider, hook, claim.messageId);
  if (!message) {
    return "discard";
  }
  const [active] = await db
    .select({ id: delivery.webhookId })
    .from(delivery)
    .innerJoin(mailWebhook, eq(mailWebhook.id, delivery.webhookId))
    .where(
      and(
        eq(mailWebhook.fields, hook.fields),
        eq(delivery.webhookId, hook.id),
        eq(delivery.messageId, claim.messageId),
        eq(delivery.attempts, claim.attempts)
      )
    );
  if (active === undefined) {
    return 0;
  }
  const request = buildWebhookRequest(
    hook.provider,
    readWebhookUrl(hook),
    hook.fields,
    message
  );
  const response = await receive(request).catch(() => null);
  await response?.body?.cancel();
  if (response?.ok === true) {
    return "delivered";
  }
  if (
    response &&
    response.status < 500 &&
    ![408, 425, 429].includes(response.status)
  ) {
    return "failed";
  }
  const seconds = Number(response?.headers.get("retry-after"));
  return Number.isFinite(seconds) ? Math.min(seconds, 3600) : 0;
};

const deliverPending = async (webhookId: string, fixture?: Receiver) => {
  const pending = and(
    eq(delivery.webhookId, webhookId),
    isNotNull(delivery.dueAt)
  );
  const head = db
    .select({ messageId: delivery.messageId })
    .from(delivery)
    .where(pending)
    .orderBy(delivery.createdAt, delivery.messageId)
    .limit(1);
  const [claim] = await db
    .update(delivery)
    .set({
      attempts: sql`${delivery.attempts} + 1`,
      dueAt: new Date(Date.now() + 60_000),
    })
    .where(
      and(
        pending,
        lte(delivery.dueAt, new Date()),
        eq(delivery.messageId, head)
      )
    )
    .returning();
  if (claim !== undefined) {
    const result =
      claim.attempts > maxAttempts
        ? "failed"
        : await postNotification(claim, fixture ?? fetch).catch(() => {
            reportError(new Error("Could not process mail notification."), {
              operation: "mail-webhook-delivery",
            });
            return 0;
          });
    const retry = typeof result === "number" && claim.attempts < maxAttempts;
    const dueAt = retry
      ? new Date(
          Date.now() + 1000 * Math.max(result, 30 * 2 ** (claim.attempts - 1))
        )
      : null;
    await db.transaction(async (tx) => {
      await tx
        .select({ id: mailWebhook.id })
        .from(mailWebhook)
        .where(eq(mailWebhook.id, webhookId))
        .for("update");
      const [updated] = await tx
        .update(delivery)
        .set({ dueAt })
        .where(
          and(
            eq(delivery.webhookId, webhookId),
            eq(delivery.messageId, claim.messageId),
            eq(delivery.attempts, claim.attempts)
          )
        )
        .returning({ id: delivery.webhookId });
      if (updated !== undefined && !retry && result !== "discard") {
        await tx
          .update(mailWebhook)
          .set({ failed: result !== "delivered" })
          .where(eq(mailWebhook.id, webhookId));
      }
    });
  }
  const [next] = await db
    .select({ dueAt: delivery.dueAt })
    .from(delivery)
    .where(pending)
    .orderBy(delivery.createdAt, delivery.messageId)
    .limit(1);
  return {
    nextWakeAt: next?.dueAt
      ? Math.max(Date.now() + 1000, next.dueAt.getTime())
      : null,
  };
};

export const deliverMailWebhook = async (
  webhookId: string,
  fixture?: Receiver
) => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV === "local") {
    if (!fixture || serverEnv.QUIETER_LOCAL_MAIL_TRANSPORT !== "fixture") {
      return { nextWakeAt: null };
    }
    assertLocalMailApiFixtureDatabase();
  }
  if (serverEnv.QUIETER_DEPLOYMENT_ENV !== "production") {
    return await deliverPending(webhookId, fixture);
  }
  const [hook] = await db
    .select({ mailboxId: mailWebhook.mailboxId })
    .from(mailWebhook)
    .where(eq(mailWebhook.id, webhookId));
  if (hook === undefined) {
    return { nextWakeAt: null };
  }
  const { tryMailboxMaintenance } = await import("../personal-gmail/candidate");
  const result = await tryMailboxMaintenance(
    hook.mailboxId,
    async () => await deliverPending(webhookId, fixture)
  );
  return result ?? { nextWakeAt: Date.now() + 60_000 };
};

export const expireMailWebhookDeliveries = async () => {
  // Retain receipts longer than the 24-hour arrival window so a replay cannot repost.
  await db
    .delete(delivery)
    .where(lt(delivery.createdAt, new Date(Date.now() - 48 * 60 * 60_000)));
};

export const runLocalMailWebhooks = async (
  mailboxId: string,
  status: number
) => {
  if (
    serverEnv.QUIETER_DEPLOYMENT_ENV !== "local" ||
    serverEnv.QUIETER_LOCAL_MAIL_TRANSPORT !== "fixture"
  ) {
    throw new Error("Local webhook fixture is disabled.");
  }
  assertLocalMailApiFixtureDatabase();
  const hooks = await db
    .select({ id: mailWebhook.id, provider: mailWebhook.provider })
    .from(mailWebhook)
    .where(eq(mailWebhook.mailboxId, mailboxId));
  return await Promise.all(
    hooks.map(async ({ id, provider }) => {
      let payload: unknown = null;
      const { nextWakeAt } = await deliverMailWebhook(id, async (request) => {
        payload = await request.json();
        return new Response(null, { status });
      });
      return { nextWakeAt, payload, provider };
    })
  );
};
