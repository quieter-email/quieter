import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { agentMailbox } from "@quieter/database/mailbox-ownership";
import { mailbox, mailWebhook } from "@quieter/database/schema";
import { requireServerEnv, serverEnv } from "@quieter/env/server";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { consumeRateLimit } from "../abuse-protection";
import {
  decryptConnectorSecret,
  encryptConnectorSecret,
} from "../connectors/runtime";
import { assertTeamActive } from "../gmail-live/team";
import { getAuthorizedManagedMailbox } from "../mailbox/access";
import { buildWebhookRequest, checkedWebhookUrl } from "./transport";

type Access = { mailboxId: string; userId: string };
type Subscription = typeof mailWebhook.$inferSelect;
export const webhookProvider = z.enum(["slack", "discord"]);
export const webhookFields = z.strictObject({
  attachments: z.boolean(),
  body: z.boolean(),
  link: z.boolean(),
  sender: z.boolean(),
  subject: z.boolean(),
});

export const authorizeWebhook = async (
  { mailboxId, userId }: Access,
  database: Pick<typeof db, "select"> = db
) => {
  const [row] = await database
    .select({
      agentMailbox,
      organizationId: mailbox.organizationId,
      owner: mailbox.ownerUserId,
      provider: mailbox.provider,
    })
    .from(mailbox)
    .where(eq(mailbox.id, mailboxId));
  if (row?.provider === "managed") {
    await getAuthorizedManagedMailbox(
      { mailboxId, requiredRoles: ["manager"], userId },
      database
    );
    return row.agentMailbox ? null : row.provider;
  }
  if (row?.provider === "gmail" && row.owner === userId) {
    await assertTeamActive(row.organizationId, database);
    return row.provider;
  }
  throw new ORPCError("NOT_FOUND", { message: "Mailbox not found." });
};

export const listMailWebhooks = async (input: Access) => {
  if (!(await authorizeWebhook(input))) {
    return null;
  }
  return await db
    .select({
      failed: mailWebhook.failed,
      fields: mailWebhook.fields,
      provider: mailWebhook.provider,
      requiresUrl: sql<boolean>`${mailWebhook.userId} <> ${input.userId}`,
    })
    .from(mailWebhook)
    .where(eq(mailWebhook.mailboxId, input.mailboxId));
};

export const readWebhookUrl = (hook: Subscription) => {
  const endpoint = z
    .object({
      id: z.literal(hook.id),
      mailboxId: z.literal(hook.mailboxId),
      provider: z.literal(hook.provider),
      url: z.string(),
      userId: z.literal(hook.userId),
    })
    .parse(JSON.parse(decryptConnectorSecret(hook.encryptedUrl)));
  return endpoint.url;
};

export const setMailWebhook = async (
  input: Access & {
    fields?: z.infer<typeof webhookFields>;
    provider: Subscription["provider"];
    url?: string | null;
  }
) => {
  const { fields, mailboxId, provider, userId } = input;
  await db.transaction(async (tx) => {
    await tx
      .select({ id: mailbox.id })
      .from(mailbox)
      .where(eq(mailbox.id, mailboxId))
      .for("update");
    if (!(await authorizeWebhook(input, tx))) {
      throw new ORPCError("FORBIDDEN", {
        message: "This inbox does not support channel notifications.",
      });
    }
    const destination = and(
      eq(mailWebhook.mailboxId, mailboxId),
      eq(mailWebhook.provider, provider)
    );
    if (input.url === null) {
      await tx.delete(mailWebhook).where(destination);
      return;
    }
    if (
      !fields ||
      !Object.values(fields).some(Boolean) ||
      (fields.attachments && !fields.link)
    ) {
      throw new ORPCError("BAD_REQUEST", {
        message:
          "Choose at least one detail and include the message link with attachments.",
      });
    }
    const { url } = input;
    if (url === undefined) {
      const [updated] = await tx
        .update(mailWebhook)
        .set({ fields })
        .where(and(destination, eq(mailWebhook.userId, userId)))
        .returning({ id: mailWebhook.id });
      if (updated === undefined) {
        throw new ORPCError("BAD_REQUEST", {
          message:
            "Paste the webhook URL to confirm where notifications should go.",
        });
      }
      return;
    }
    const id = randomUUID();
    const encryptedUrl = encryptConnectorSecret(
      JSON.stringify({
        id,
        mailboxId,
        provider,
        url: checkedWebhookUrl(provider, url),
        userId,
      })
    );
    // A replacement must never receive queued mail from the previous configuration.
    await tx.delete(mailWebhook).where(destination);
    await tx.insert(mailWebhook).values({
      createdAt: new Date(),
      encryptedUrl,
      fields,
      id,
      mailboxId,
      provider,
      userId,
    });
  });
  return { ok: true } as const;
};

export const testMailWebhook = async (
  input: Access & { provider: Subscription["provider"] }
) => {
  const { mailboxId, provider, userId } = input;
  if (!(await authorizeWebhook(input))) {
    throw new ORPCError("NOT_FOUND", { message: "Mailbox not found." });
  }
  const [hook] = await db
    .select()
    .from(mailWebhook)
    .where(
      and(
        eq(mailWebhook.mailboxId, mailboxId),
        eq(mailWebhook.provider, provider)
      )
    );
  if (hook === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Connect a webhook first." });
  }
  if (hook.userId !== userId) {
    await authorizeWebhook(hook).catch((error: unknown) => {
      if (error instanceof ORPCError && error.code === "NOT_FOUND") {
        throw new ORPCError("BAD_REQUEST", {
          message:
            "The original manager no longer has access. Edit the connection and paste the webhook URL again.",
        });
      }
      throw error;
    });
  }
  const rate = await consumeRateLimit({
    key: `mail-webhook-test:${userId}`,
    limit: 5,
    windowMs: 60_000,
  });
  if (!rate.allowed) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Wait a minute before sending another test.",
    });
  }
  const request = buildWebhookRequest(
    provider,
    readWebhookUrl(hook),
    hook.fields,
    {
      attachments: [{ fileName: "Example.pdf", size: 24_576 }],
      body: "This is a test notification from Quieter.",
      link: new URL("/", requireServerEnv("BETTER_AUTH_URL")).href,
      sender: "Quieter <test@example.com>",
      subject: "Test notification from Quieter",
    }
  );
  const simulated = serverEnv.QUIETER_DEPLOYMENT_ENV === "local";
  const result = simulated
    ? new Response(null, { status: 204 })
    : await fetch(request).catch(() => null);
  await result?.body?.cancel();
  await db
    .update(mailWebhook)
    .set({ failed: result?.ok !== true })
    .where(eq(mailWebhook.id, hook.id));
  if (result?.ok !== true) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Could not send the test. Check the webhook URL and try again.",
    });
  }
  return { ok: true, simulated } as const;
};
