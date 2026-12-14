import { createHmac, randomBytes, randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import {
  assertLocalMailApiFixtureDatabase,
  db,
} from "@quieter/database/client";
import {
  agentCredential,
  agentInbox,
  agentWebhook,
  agentWebhookDelivery,
  managedMailMessage,
} from "@quieter/database/schema";
import { requireServerEnv, serverEnv } from "@quieter/env/server";
import { reportError } from "@quieter/observability";
import { and, eq, exists, inArray, lte, ne, not, or } from "drizzle-orm";
import { z } from "zod";

import {
  decryptGmailCredentialSecret,
  encryptGmailCredentialSecret,
} from "../gmail-credential-crypto";
import { managedAllMailCondition } from "../managed-mail/messages/visibility";
import {
  activeCredential,
  agentSecretVersion,
  activeInbox,
  agentInboxLimit,
  lockActiveAgentCredential,
  ownedInboxQuery,
} from "./access";

type Subscription = Pick<
  typeof agentWebhook.$inferSelect,
  "credentialId" | "mailboxId"
>;

const endpoint = z.object({ secret: z.string(), url: z.string() });

type WebhookReceiver = (request: Request) => Promise<Response>;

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
  const context = JSON.stringify([
    "quieter:agent-webhook:v1",
    id,
    credentialId,
    mailboxId,
  ]);
  // The shared crypto helper calls its single v1 encryption key legacyKey.
  return requireServerEnv("AGENT_WEBHOOK_ENCRYPTION_KEY")
    .split(",")
    .map((key) => ({
      legacyKey: createHmac("sha256", key).update(context).digest("hex"),
    }));
};

const decryptEndpoint = (subscription: typeof agentWebhook.$inferSelect) => {
  for (const key of encryptionKeys(subscription)) {
    let value: string;
    try {
      value = decryptGmailCredentialSecret(subscription.encryptedEndpoint, key);
    } catch {
      continue;
    }
    return endpoint.parse(JSON.parse(value));
  }
  throw new Error("No matching webhook encryption key.");
};

const replaceSubscription = async (
  subscription: Subscription & { secretVersion: string },
  replacement?: { id: string; encryptedEndpoint: string }
) => {
  await db.transaction(async (tx) => {
    if (!(await lockActiveAgentCredential(tx, subscription.credentialId))) {
      throw new ORPCError("NOT_FOUND", { message: "Inbox not found." });
    }
    const [inbox] = await ownedInboxQuery(tx)
      .where(
        and(
          activeInbox,
          activeCredential,
          eq(agentSecretVersion, subscription.secretVersion),
          eq(agentInbox.mailboxId, subscription.mailboxId),
          eq(agentInbox.credentialId, subscription.credentialId)
        )
      )
      .for("update", { of: agentInbox });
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
        credentialId: subscription.credentialId,
        mailboxId: subscription.mailboxId,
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
  secretVersion,
}: Subscription & { url: string; secretVersion: string }) => {
  if (!serverEnv.AGENT_WEBHOOK_ENCRYPTION_KEY) {
    throw new ORPCError("FORBIDDEN", {
      message:
        "Webhook subscriptions are unavailable. Use inbox search to check for new mail.",
    });
  }
  if (serverEnv.QUIETER_DEPLOYMENT_ENV === "local") {
    if (serverEnv.QUIETER_LOCAL_MAIL_TRANSPORT !== "fixture") {
      throw new ORPCError("FORBIDDEN", {
        message: "Enable the local webhook fixture to subscribe.",
      });
    }
    assertLocalMailApiFixtureDatabase();
  }
  const secret = randomBytes(32).toString("base64url");
  const id = randomUUID();
  await replaceSubscription(
    { credentialId, mailboxId, secretVersion },
    {
      encryptedEndpoint: encryptGmailCredentialSecret(
        JSON.stringify({ secret, url: checkedEndpoint(url) }),
        encryptionKeys({ credentialId, id, mailboxId })[0]
      ),
      id,
    }
  );
  return { secret };
};

export const unsubscribeAgentInbox = async (
  subscription: Subscription & { secretVersion: string }
) => {
  await replaceSubscription(subscription);
  return { ok: true };
};

const sendNotification = async (
  delivery: typeof agentWebhookDelivery.$inferSelect & {
    organizationId: string;
  },
  receive: WebhookReceiver
) => {
  if ((await agentInboxLimit(delivery.organizationId)) === 0) {
    return "discard";
  }
  const authorized = ownedInboxQuery().where(
    and(
      activeInbox,
      activeCredential,
      eq(agentInbox.organizationId, delivery.organizationId),
      eq(agentInbox.mailboxId, agentWebhook.mailboxId),
      eq(agentInbox.credentialId, agentWebhook.credentialId)
    )
  );
  const [record] = await db
    .select({
      subscription: agentWebhook,
      threadId: managedMailMessage.threadId,
    })
    .from(agentWebhook)
    .innerJoin(
      agentWebhookDelivery,
      eq(agentWebhookDelivery.webhookId, agentWebhook.id)
    )
    .innerJoin(
      managedMailMessage,
      and(
        eq(managedMailMessage.id, agentWebhookDelivery.messageId),
        eq(managedMailMessage.mailboxId, agentWebhook.mailboxId),
        eq(managedMailMessage.direction, "inbound"),
        managedAllMailCondition
      )
    )
    .where(
      and(
        eq(agentWebhook.id, delivery.webhookId),
        exists(authorized),
        eq(agentWebhookDelivery.id, delivery.id),
        eq(agentWebhookDelivery.messageId, delivery.messageId),
        eq(agentWebhookDelivery.attempts, delivery.attempts)
      )
    );
  if (record === undefined) {
    return "discard";
  }
  const { subscription, threadId } = record;
  const { mailboxId } = subscription;
  let config: z.infer<typeof endpoint>;
  let target: string;
  try {
    config = decryptEndpoint(subscription);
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
    skippedEvents: subscription.skippedEvents ?? undefined,
    threadId,
    type: "message.received",
  });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", config.secret)
    .update(`${timestamp}.${body}`)
    .digest("hex");
  try {
    const request = new Request(target, {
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
    const response = await receive(request);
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
    return "discard";
  } catch {
    return "retry";
  }
};

const maxDeliveryAttempts = 8;

const claimDelivery = async (webhookId: string) =>
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        attempts: agentWebhookDelivery.attempts,
        id: agentWebhookDelivery.id,
        organizationId: agentCredential.organizationId,
      })
      .from(agentWebhookDelivery)
      .innerJoin(
        agentWebhook,
        eq(agentWebhookDelivery.webhookId, agentWebhook.id)
      )
      .innerJoin(
        agentCredential,
        eq(agentWebhook.credentialId, agentCredential.id)
      )
      .where(
        and(
          eq(agentWebhookDelivery.webhookId, webhookId),
          lte(agentWebhookDelivery.dueAt, new Date())
        )
      )
      .orderBy(agentWebhookDelivery.dueAt, agentWebhookDelivery.id)
      .limit(1)
      .for("update", { of: agentWebhookDelivery, skipLocked: true });
    if (row === undefined) {
      return null;
    }
    // A crash on the last attempt leaves an expired lease, not another retry.
    if (row.attempts >= maxDeliveryAttempts) {
      await tx
        .delete(agentWebhookDelivery)
        .where(eq(agentWebhookDelivery.id, row.id));
      return null;
    }
    const [delivery] = await tx
      .update(agentWebhookDelivery)
      .set({
        attempts: row.attempts + 1,
        dueAt: new Date(Date.now() + 60_000),
      })
      .where(eq(agentWebhookDelivery.id, row.id))
      .returning();
    return { ...delivery, organizationId: row.organizationId };
  });

const deliverNextWebhook = async (
  webhookId: string,
  receive: WebhookReceiver
) => {
  const delivery = await claimDelivery(webhookId);
  if (!delivery) {
    return false;
  }
  const lease = and(
    eq(agentWebhookDelivery.id, delivery.id),
    eq(agentWebhookDelivery.attempts, delivery.attempts)
  );
  const result = await sendNotification(delivery, receive).catch(() => {
    reportError(new Error("Agent webhook processing failed."), {
      operation: "agent-webhook-delivery",
    });
    return "retry";
  });
  if (result === "unsubscribe") {
    await db.delete(agentWebhook).where(eq(agentWebhook.id, webhookId));
    return false;
  }
  if (result === "retry" && delivery.attempts < maxDeliveryAttempts) {
    await db
      .update(agentWebhookDelivery)
      .set({
        dueAt: new Date(Date.now() + 30_000 * 2 ** (delivery.attempts - 1)),
      })
      .where(lease);
  } else {
    if (result === "retry") {
      reportError(new Error("Agent webhook delivery exhausted retries."), {
        operation: "agent-webhook-delivery",
      });
    }
    await db.delete(agentWebhookDelivery).where(lease);
  }
  return result === "delivered";
};

export const removeExpiredAgentWebhooks = async () => {
  const limit = 100;
  const expired = db
    .select({ id: agentWebhook.id })
    .from(agentWebhook)
    .innerJoin(
      agentCredential,
      eq(agentCredential.id, agentWebhook.credentialId)
    )
    .innerJoin(agentInbox, eq(agentInbox.mailboxId, agentWebhook.mailboxId))
    .where(
      or(
        not(activeCredential),
        not(activeInbox),
        ne(agentInbox.credentialId, agentWebhook.credentialId)
      )
    )
    .limit(limit)
    .for("update", { of: agentInbox, skipLocked: true });
  const removed = await db
    .delete(agentWebhook)
    .where(inArray(agentWebhook.id, expired))
    .returning({ id: agentWebhook.id });
  return removed.length === limit;
};

export const deliverAgentWebhooks = async (
  webhookId: string,
  fixture?: WebhookReceiver
) => {
  let receive: WebhookReceiver;
  if (fixture) {
    if (
      serverEnv.QUIETER_DEPLOYMENT_ENV !== "local" ||
      serverEnv.QUIETER_LOCAL_MAIL_TRANSPORT !== "fixture"
    ) {
      throw new Error("Local webhook fixture is disabled.");
    }
    assertLocalMailApiFixtureDatabase();
    receive = fixture;
  } else {
    // Only the production maintenance Worker has strictly public fetch routing.
    if (
      serverEnv.QUIETER_DEPLOYMENT_ENV !== "production" ||
      globalThis.navigator?.userAgent !== "Cloudflare-Workers"
    ) {
      return { nextWakeAt: null };
    }
    receive = fetch;
  }
  requireServerEnv("AGENT_WEBHOOK_ENCRYPTION_KEY");
  // Lease one event at a time so a slow receiver never holds a batch of leases.
  for (let sent = 0; sent < 5; sent += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- Stop draining on the first failure.
    if (!(await deliverNextWebhook(webhookId, receive))) {
      break;
    }
  }
  const [next] = await db
    .select({ dueAt: agentWebhookDelivery.dueAt })
    .from(agentWebhookDelivery)
    .where(eq(agentWebhookDelivery.webhookId, webhookId))
    .orderBy(agentWebhookDelivery.dueAt)
    .limit(1);
  return { nextWakeAt: next?.dueAt.getTime() ?? null };
};
