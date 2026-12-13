import { createHmac, randomBytes, randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import {
  agentCredential,
  agentInbox,
  agentWebhook,
  agentWebhookDelivery,
  managedMailMessage,
} from "@quieter/database/schema";
import { requireServerEnv, serverEnv } from "@quieter/env/server";
import { reportError } from "@quieter/observability";
import { and, eq, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";

import {
  decryptGmailCredentialSecret,
  encryptGmailCredentialSecret,
} from "../gmail-credential-crypto";
import {
  activeCredential,
  activeInbox,
  agentInboxLimit,
  ownedInboxQuery,
} from "./access";

type Subscription = Pick<
  typeof agentWebhook.$inferSelect,
  "credentialId" | "mailboxId"
>;

const endpoint = z.object({ secret: z.string(), url: z.string() });

const checkedEndpoint = (url: string) => {
  const target = URL.parse(url);
  if (
    !target ||
    target.protocol !== "https:" ||
    target.username ||
    target.password ||
    target.port ||
    target.hash ||
    !z.hostname().safeParse(target.hostname).success ||
    !/\.[a-z][a-z0-9-]+$/u.test(target.hostname) ||
    /(?:^|\.)(?:localhost|local|internal|lan|home|localdomain|test|invalid|example|arpa|onion|quieter\.email|quieter\.dev)$/u.test(
      target.hostname
    )
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Enter a public HTTPS webhook URL on the default port.",
    });
  }
  return target.href;
};

const encryptionKeys = ({
  id,
  credentialId,
  mailboxId,
}: Subscription & { id: string }) => {
  const key = createHmac(
    "sha256",
    requireServerEnv("GMAIL_LIVE_SYNC_TOKEN_SECRET")
  )
    .update(
      JSON.stringify(["quieter:agent-webhook:v1", id, credentialId, mailboxId])
    )
    .digest("hex");
  return { legacyKey: key };
};

const replaceSubscription = async (
  subscription: Subscription,
  replacement?: { id: string; encryptedEndpoint: string }
) => {
  await db.transaction(async (tx) => {
    const [inbox] = await ownedInboxQuery(tx)
      .where(
        and(
          activeInbox,
          activeCredential,
          eq(agentInbox.mailboxId, subscription.mailboxId),
          eq(agentInbox.credentialId, subscription.credentialId)
        )
      )
      .for("update");
    if (inbox === undefined) {
      throw new ORPCError("NOT_FOUND", { message: "Inbox not found." });
    }
    await tx
      .delete(agentWebhook)
      .where(
        and(
          eq(agentWebhook.mailboxId, subscription.mailboxId),
          eq(agentWebhook.credentialId, subscription.credentialId)
        )
      );
    if (replacement) {
      await tx.insert(agentWebhook).values({
        ...subscription,
        ...replacement,
        createdAt: new Date(),
      });
    }
  });
};

export const subscribeAgentInbox = async ({
  credentialId,
  mailboxId,
  url,
}: Subscription & { url: string }) => {
  const secret = randomBytes(32).toString("base64url");
  const id = randomUUID();
  await replaceSubscription(
    { credentialId, mailboxId },
    {
      encryptedEndpoint: encryptGmailCredentialSecret(
        JSON.stringify({ secret, url: checkedEndpoint(url) }),
        encryptionKeys({ credentialId, id, mailboxId })
      ),
      id,
    }
  );
  return { secret };
};

export const unsubscribeAgentInbox = async (subscription: Subscription) => {
  await replaceSubscription(subscription);
  return { ok: true };
};

const sendNotification = async (
  delivery: typeof agentWebhookDelivery.$inferSelect
) => {
  const [record] = await db
    .select({
      organizationId: agentInbox.organizationId,
      subscription: agentWebhook,
      threadId: managedMailMessage.threadId,
    })
    .from(agentWebhook)
    .innerJoin(agentInbox, eq(agentInbox.mailboxId, agentWebhook.mailboxId))
    .innerJoin(
      managedMailMessage,
      and(
        eq(managedMailMessage.id, delivery.messageId),
        eq(managedMailMessage.mailboxId, agentWebhook.mailboxId),
        eq(managedMailMessage.direction, "inbound")
      )
    )
    .where(eq(agentWebhook.id, delivery.webhookId));
  if (
    record === undefined ||
    (await agentInboxLimit(record.organizationId)) === 0
  ) {
    return "discard";
  }
  const { subscription, threadId } = record;
  const { mailboxId } = subscription;
  const [authorized] = await ownedInboxQuery()
    .innerJoin(
      agentWebhook,
      and(
        eq(agentWebhook.mailboxId, agentInbox.mailboxId),
        eq(agentWebhook.credentialId, agentInbox.credentialId)
      )
    )
    .innerJoin(
      agentWebhookDelivery,
      eq(agentWebhookDelivery.webhookId, agentWebhook.id)
    )
    .where(
      and(
        activeInbox,
        activeCredential,
        eq(agentWebhook.id, subscription.id),
        eq(agentWebhookDelivery.id, delivery.id),
        eq(agentWebhookDelivery.attempts, delivery.attempts)
      )
    );
  if (authorized === undefined) {
    return "discard";
  }
  let config: z.infer<typeof endpoint>;
  let target: string;
  try {
    config = endpoint.parse(
      JSON.parse(
        decryptGmailCredentialSecret(
          subscription.encryptedEndpoint,
          encryptionKeys(subscription)
        )
      )
    );
    target = checkedEndpoint(config.url);
  } catch {
    reportError(new Error("Agent webhook configuration is unreadable."), {
      operation: "agent-webhook-delivery",
    });
    return "discard";
  }
  const body = JSON.stringify({
    id: delivery.id,
    mailboxId,
    messageId: delivery.messageId,
    threadId,
    type: "message.received",
  });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", config.secret)
    .update(`${timestamp}.${body}`)
    .digest("hex");
  try {
    const response = await fetch(target, {
      body,
      headers: {
        "content-type": "application/json",
        "x-quieter-signature": signature,
        "x-quieter-timestamp": timestamp,
      },
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    await response.body?.cancel();
    if (response.ok) {
      return "delivered";
    }
    if (response.status === 410) {
      return "unsubscribe";
    }
    if (response.status >= 500 || [408, 425, 429].includes(response.status)) {
      return "retry";
    }
    reportError(new Error("Agent webhook endpoint rejected notification."), {
      operation: "agent-webhook-delivery",
      status: response.status,
    });
    return "discard";
  } catch {
    return "retry";
  }
};

const claimDeliveries = async (cursor: string | null) => {
  const now = new Date();
  // Give each team a turn before a second inbox, and each endpoint one in-flight request per batch.
  const heads = db
    .selectDistinctOn([agentWebhookDelivery.webhookId], {
      dueAt: agentWebhookDelivery.dueAt,
      id: agentWebhookDelivery.id,
      webhookId: agentWebhookDelivery.webhookId,
    })
    .from(agentWebhookDelivery)
    .where(lte(agentWebhookDelivery.dueAt, now))
    .orderBy(
      agentWebhookDelivery.webhookId,
      agentWebhookDelivery.dueAt,
      agentWebhookDelivery.id
    )
    .as("heads");
  const ranked = db
    .select({
      id: heads.id,
      organizationId: agentCredential.organizationId,
      position:
        sql<number>`row_number() over (partition by ${agentCredential.organizationId} order by ${heads.dueAt}, ${heads.id})`.as(
          "position"
        ),
    })
    .from(heads)
    .innerJoin(agentWebhook, eq(agentWebhook.id, heads.webhookId))
    .innerJoin(
      agentCredential,
      eq(agentCredential.id, agentWebhook.credentialId)
    )
    .as("ranked");
  return await db.transaction(async (tx) => {
    const rows = await tx
      .select({
        id: agentWebhookDelivery.id,
        organizationId: ranked.organizationId,
      })
      .from(agentWebhookDelivery)
      .innerJoin(ranked, eq(agentWebhookDelivery.id, ranked.id))
      .where(lte(agentWebhookDelivery.dueAt, now))
      .orderBy(
        ranked.position,
        sql`case when ${ranked.organizationId} > ${cursor ?? ""} then 0 else 1 end`,
        ranked.organizationId
      )
      .limit(5)
      .for("update", { of: agentWebhookDelivery, skipLocked: true });
    const claimed =
      rows.length === 0
        ? []
        : await tx
            .update(agentWebhookDelivery)
            .set({
              attempts: sql`${agentWebhookDelivery.attempts} + 1`,
              dueAt: new Date(Date.now() + 60_000),
            })
            .where(
              inArray(
                agentWebhookDelivery.id,
                rows.map(({ id }) => id)
              )
            )
            .returning();
    return { claimed, cursor: rows.at(-1)?.organizationId ?? null };
  });
};

export const deliverAgentWebhooks = async (cursor: string | null) => {
  // Only the production maintenance Worker has strictly public fetch routing.
  if (
    serverEnv.QUIETER_DEPLOYMENT_ENV !== "production" ||
    globalThis.navigator?.userAgent !== "Cloudflare-Workers"
  ) {
    return { nextWakeAt: null };
  }
  const batch = await claimDeliveries(cursor);

  await Promise.all(
    batch.claimed.map(async (delivery) => {
      const lease = and(
        eq(agentWebhookDelivery.id, delivery.id),
        eq(agentWebhookDelivery.attempts, delivery.attempts)
      );
      const result = await sendNotification(delivery).catch(() => {
        reportError(new Error("Agent webhook processing failed."), {
          operation: "agent-webhook-delivery",
        });
        return "retry";
      });
      if (result === "unsubscribe") {
        await db
          .delete(agentWebhook)
          .where(eq(agentWebhook.id, delivery.webhookId));
        return;
      }
      if (result === "retry" && delivery.attempts < 8) {
        await db
          .update(agentWebhookDelivery)
          .set({
            dueAt: new Date(Date.now() + 30_000 * 2 ** (delivery.attempts - 1)),
          })
          .where(lease);
        return;
      }
      if (result === "retry") {
        reportError(new Error("Agent webhook delivery exhausted retries."), {
          operation: "agent-webhook-delivery",
        });
      }
      await db.delete(agentWebhookDelivery).where(lease);
    })
  );
  const [next] = await db
    .select({ dueAt: agentWebhookDelivery.dueAt })
    .from(agentWebhookDelivery)
    .orderBy(agentWebhookDelivery.dueAt)
    .limit(1);
  return { cursor: batch.cursor, nextWakeAt: next?.dueAt.getTime() ?? null };
};
