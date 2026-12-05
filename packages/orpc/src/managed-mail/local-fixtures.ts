import { createHash } from "node:crypto";

import { db } from "@quieter/database/client";
import { managedMailboxSoleOwner } from "@quieter/database/mailbox-ownership";
import {
  mailbox,
  mailboxGrant,
  mailboxOwnership,
  mailDomain,
  member,
  user,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { and, asc, eq, sql } from "drizzle-orm";

import { getLocalMailStorage, LOCAL_MAIL_BUCKET } from "./local-storage";
import { recordInboundManagedMessage } from "./messages/ingestion";
import { buildLocalReminderFixtures } from "./reminder-fixtures";
import { buildLocalRenderingFixtures } from "./rendering-fixtures";

export const seedLocalManagedMail = async (
  ownerEmail: string,
  options: {
    fresh?: boolean;
    rendering?: boolean;
    reminders?: boolean;
    reminderReply?: "acknowledgement" | "fulfilled";
  } = {}
) => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV !== "local") {
    throw new Error("Mail fixtures are only available in local development.");
  }
  const storage = getLocalMailStorage();
  const [owner] = await db
    .select({
      memberId: member.id,
      organizationId: member.organizationId,
      userId: user.id,
    })
    .from(user)
    .innerJoin(member, eq(member.userId, user.id))
    .where(and(eq(user.email, ownerEmail), eq(member.role, "owner")))
    .orderBy(asc(member.createdAt))
    .limit(1);
  if (owner === undefined) {
    throw new Error(
      "Sign in locally first, then use that account's email address."
    );
  }
  const suffix = createHash("sha256")
    .update(`${owner.organizationId}:${owner.userId}`)
    .digest("hex")
    .slice(0, 16);
  const domain = `${suffix}.quieter.test`;
  const address = `fixtures@${domain}`;
  const mailboxId = `local-mailbox-${suffix}`;
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx
      .insert(mailDomain)
      .values({
        createdAt: now,
        domain,
        id: `local-domain-${suffix}`,
        mailFromDomain: `bounce.${domain}`,
        mode: "send_and_receive",
        organizationId: owner.organizationId,
        requiredDnsRecords: [],
        status: "verified",
        updatedAt: now,
        verifiedAt: now,
      })
      .onConflictDoNothing();
    const [createdMailbox] = await tx
      .insert(mailbox)
      .values({
        createdAt: now,
        displayName: "Local mail fixtures",
        emailAddress: address,
        id: mailboxId,
        organizationId: owner.organizationId,
        provider: "managed",
        status: "connected",
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: mailbox.id });
    if (createdMailbox !== undefined) {
      await tx.execute(
        sql`select set_config('quieter.action_protocol', 'personal-actions-v1', true)`
      );
      await tx.insert(mailboxGrant).values({
        createdAt: now,
        id: `local-owner-${suffix}`,
        mailboxId,
        memberId: owner.memberId,
        role: "manager",
        updatedAt: now,
        userId: owner.userId,
      });
      await tx
        .insert(mailboxOwnership)
        .values({ mailboxId, memberId: owner.memberId });
    }
  });
  const [fixtureMailbox] = await db
    .select({
      emailAddress: mailbox.emailAddress,
      organizationId: mailbox.organizationId,
      ownerUserId: managedMailboxSoleOwner,
      provider: mailbox.provider,
    })
    .from(mailbox)
    .where(eq(mailbox.id, mailboxId))
    .limit(1);
  if (
    fixtureMailbox?.provider !== "managed" ||
    fixtureMailbox.ownerUserId !== owner.userId ||
    fixtureMailbox.organizationId !== owner.organizationId ||
    fixtureMailbox.emailAddress !== address
  ) {
    throw new Error(
      "The existing fixture mailbox no longer matches this local account."
    );
  }
  let fixtures:
    | ReturnType<typeof buildLocalRenderingFixtures>
    | ReturnType<typeof buildLocalReminderFixtures>
    | null = null;
  if (options.reminders === true || options.reminderReply) {
    fixtures = buildLocalReminderFixtures({
      address,
      receivedAt: now,
      reply: options.reminderReply,
      suffix,
    });
  } else if (options.rendering === true) {
    fixtures = buildLocalRenderingFixtures({
      address,
      receivedAt: now,
      suffix,
    });
  }
  if (fixtures !== null) {
    const messages = [];
    for (const fixture of fixtures) {
      const key = `fixtures/${suffix}/${fixture.messageKey}.eml`;
      const providerMessageId = `local-${fixture.messageKey}-${suffix}`;
      await storage.put(key, fixture.raw);
      await recordInboundManagedMessage({
        providerMessageId,
        rawMessage: fixture.raw,
        rawObjectBucket: LOCAL_MAIL_BUCKET,
        rawObjectKey: key,
        rawObjectProvider: "r2",
        rawSizeBytes: fixture.raw.byteLength,
        receivedAt: now,
        recipients: [address],
      });
      messages.push({
        messageKey: fixture.messageKey,
        providerMessageId,
        subject: fixture.subject,
      });
    }
    return {
      mailboxId,
      messages,
      storage: "local",
      url: new URL(
        `/?mailboxId=${mailboxId}&mailbox=inbox&query=&view=inbox`,
        serverEnv.BETTER_AUTH_URL ?? "http://localhost:3000"
      ).href,
    };
  }
  const messageKey =
    options.fresh === true ? crypto.randomUUID() : "welcome-v1";
  const subject =
    options.fresh === true
      ? `Live mail update ${now.toISOString()}`
      : "Local mail fixture with attachment";
  const body =
    "This message was created locally. It was never sent through an email provider.";
  const key = `fixtures/${suffix}/${messageKey}.eml`;
  const raw = new TextEncoder().encode(
    [
      "From: Local fixture <sender@example.test>",
      `To: ${address}`,
      `Subject: ${subject}`,
      `Message-ID: <${messageKey}.${suffix}@quieter.test>`,
      `Date: ${now.toUTCString()}`,
      "MIME-Version: 1.0",
      'Content-Type: multipart/mixed; boundary="quieter-local-fixture"',
      "",
      "--quieter-local-fixture",
      'Content-Type: text/plain; charset="utf-8"',
      "",
      body,
      "",
      "--quieter-local-fixture",
      'Content-Type: text/plain; name="local-note.txt"',
      'Content-Disposition: attachment; filename="local-note.txt"',
      "Content-Transfer-Encoding: base64",
      "",
      "TG9jYWwgYXR0YWNobWVudC4K",
      "--quieter-local-fixture--",
      "",
    ].join("\r\n")
  );
  await storage.put(key, raw);
  await recordInboundManagedMessage({
    providerMessageId: `local-${messageKey}-${suffix}`,
    rawMessage: raw,
    rawObjectBucket: LOCAL_MAIL_BUCKET,
    rawObjectKey: key,
    rawObjectProvider: "r2",
    rawSizeBytes: raw.byteLength,
    receivedAt: now,
    recipients: [address],
  });
  return {
    mailboxId,
    storage: "local",
    url: new URL(
      `/?mailboxId=${mailboxId}&mailbox=inbox&query=&view=inbox`,
      serverEnv.BETTER_AUTH_URL ?? "http://localhost:3000"
    ).href,
  };
};
