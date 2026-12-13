import { createHmac, randomBytes, randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import {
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
  const { secret, url } = endpoint.parse(
    JSON.parse(
      decryptGmailCredentialSecret(
        subscription.encryptedEndpoint,
        encryptionKeys(subscription)
      )
    )
  );
  const body = JSON.stringify({
    id: delivery.id,
    mailboxId,
    messageId: delivery.messageId,
    threadId,
    type: "message.received",
  });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", secret)
    .update(`${timestamp}.${body}`)
    .digest("hex");
  const target = checkedEndpoint(url);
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
    return response.ok ? "delivered" : "retry";
  } catch {
    return "retry";
  }
};

export const deliverAgentWebhooks = async () => {
  // Only the production maintenance Worker has strictly public fetch routing.
  if (
    serverEnv.QUIETER_DEPLOYMENT_ENV !== "production" ||
    globalThis.navigator?.userAgent !== "Cloudflare-Workers"
  ) {
    return { nextWakeAt: null };
  }
  const due = db
    .$with("due")
    .as(
      db
        .select({ id: agentWebhookDelivery.id })
        .from(agentWebhookDelivery)
        .where(lte(agentWebhookDelivery.dueAt, new Date()))
        .orderBy(agentWebhookDelivery.dueAt)
        .limit(5)
        .for("update", { skipLocked: true })
    );
  const claimed = await db
    .with(due)
    .update(agentWebhookDelivery)
    .set({
      attempts: sql`${agentWebhookDelivery.attempts} + 1`,
      dueAt: new Date(Date.now() + 60_000),
    })
    .where(
      inArray(agentWebhookDelivery.id, db.select({ id: due.id }).from(due))
    )
    .returning();

  await Promise.all(
    claimed.map(async (delivery) => {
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
  return { nextWakeAt: next?.dueAt.getTime() ?? null };
};
