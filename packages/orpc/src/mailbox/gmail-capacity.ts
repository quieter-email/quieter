import { ORPCError } from "@orpc/server";
import { getOrganizationBillingEntitlement } from "@quieter/billing/entitlements";
import { GMAIL_MAILBOX_LIMITS } from "@quieter/billing/plans";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import { mailbox, member, organization } from "@quieter/database/schema";
import { and, count, eq, sql } from "drizzle-orm";

import { assertTeamActive } from "../gmail-live/team";

export const getGmailMailboxCapacity = async (organizationId: string) => {
  const entitlement = await getOrganizationBillingEntitlement({
    feature: "organizationMail",
    organizationId,
  });
  const plan = entitlement.product ?? "free";
  const [usage] = await db
    .select({ count: count() })
    .from(mailbox)
    .innerJoin(
      member,
      and(
        eq(member.organizationId, mailbox.organizationId),
        eq(member.userId, mailbox.ownerUserId)
      )
    )
    .where(
      and(
        eq(mailbox.organizationId, organizationId),
        eq(mailbox.provider, "gmail")
      )
    );
  return { limit: GMAIL_MAILBOX_LIMITS[plan], used: usage?.count ?? 0 };
};

export const withGmailMailboxCapacity = async <Result>(
  input: {
    organizationId: string;
    userId: string;
    mailboxId: string | null;
  },
  run: (database: DatabaseTransaction) => Promise<Result>
) => {
  const [mailboxToReconnect] =
    input.mailboxId === null
      ? []
      : await db
          .select({ organizationId: mailbox.organizationId })
          .from(mailbox)
          .where(
            and(
              eq(mailbox.id, input.mailboxId),
              eq(mailbox.ownerUserId, input.userId),
              eq(mailbox.provider, "gmail")
            )
          )
          .limit(1);
  if (input.mailboxId !== null && mailboxToReconnect === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Gmail mailbox not found." });
  }
  const capacity =
    mailboxToReconnect?.organizationId === input.organizationId
      ? null
      : await getGmailMailboxCapacity(input.organizationId);
  const limit = capacity?.limit ?? null;
  return await db.transaction(async (database) => {
    await database.execute(
      sql`select set_config('quieter.action_protocol', 'personal-actions-v1', true)`
    );
    const [team] = await database
      .select({ closingAt: organization.billingDeletionRequestedAt })
      .from(organization)
      .where(eq(organization.id, input.organizationId))
      .for("update");
    const [membership] = await database
      .select({ id: member.id })
      .from(member)
      .where(
        and(
          eq(member.organizationId, input.organizationId),
          eq(member.userId, input.userId)
        )
      )
      .for("key share");
    if (
      team === undefined ||
      team.closingAt !== null ||
      membership === undefined
    ) {
      throw new ORPCError("FORBIDDEN", {
        message: "You no longer have access to this team.",
      });
    }
    await assertTeamActive(input.organizationId, database);
    const [existing] =
      input.mailboxId === null
        ? []
        : await database
            .select({
              organizationId: mailbox.organizationId,
              ownerUserId: mailbox.ownerUserId,
              provider: mailbox.provider,
            })
            .from(mailbox)
            .where(eq(mailbox.id, input.mailboxId))
            .for("update");
    if (
      input.mailboxId !== null &&
      (existing === undefined ||
        existing.ownerUserId !== input.userId ||
        existing.provider !== "gmail")
    ) {
      throw new ORPCError("NOT_FOUND", { message: "Gmail mailbox not found." });
    }
    if (existing?.organizationId !== input.organizationId) {
      if (existing !== undefined) {
        await assertTeamActive(existing.organizationId, database);
      }
      if (limit === null) {
        throw new ORPCError("CONFLICT", {
          message:
            "This mailbox moved to another team. Reconnect it from Settings.",
        });
      }
      const [usage] = await database
        .select({ count: count() })
        .from(mailbox)
        .innerJoin(
          member,
          and(
            eq(member.organizationId, mailbox.organizationId),
            eq(member.userId, mailbox.ownerUserId)
          )
        )
        .where(
          and(
            eq(mailbox.organizationId, input.organizationId),
            eq(mailbox.provider, "gmail")
          )
        );
      if ((usage?.count ?? 0) >= limit) {
        throw new ORPCError("FORBIDDEN", {
          message: `This team has reached its limit of ${limit} Gmail accounts. Disconnect an account or upgrade your plan.`,
        });
      }
    }
    return await run(database);
  });
};
