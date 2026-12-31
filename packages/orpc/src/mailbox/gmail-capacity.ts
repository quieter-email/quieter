import { ORPCError } from "@orpc/server";
import {
  assertDetachedGmailAllowance,
  assertPlanCapacity,
  assertPlanHasRoom,
  isGmailOnSameBill,
  lockPlanCapacity,
} from "@quieter/billing/plan-capacity";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import { mailbox, member, organization } from "@quieter/database/schema";
import { and, eq, sql } from "drizzle-orm";

import { assertTeamActive } from "../gmail-live/team";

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
  const staysInTeam =
    mailboxToReconnect?.organizationId === input.organizationId;
  if (!staysInTeam && input.mailboxId === null) {
    await assertPlanHasRoom(input.organizationId, "gmailAccounts", db);
  }
  return await db.transaction(async (database) => {
    await database.execute(
      sql`select set_config('quieter.action_protocol', 'personal-actions-v1', true)`
    );
    const capacity = staysInTeam
      ? null
      : await lockPlanCapacity(database, input.organizationId);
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
      if (capacity === null) {
        throw new ORPCError("CONFLICT", {
          message:
            "This mailbox moved to another team. Reconnect it from Settings.",
        });
      }
      // Moving a mailbox between teams on one bill uses no extra slot.
      if (
        existing === undefined ||
        !(await isGmailOnSameBill(database, capacity, existing))
      ) {
        if (existing === undefined && capacity.payerUserId !== input.userId) {
          await assertDetachedGmailAllowance(database, input.userId);
        }
        await assertPlanCapacity(database, capacity, "gmailAccounts");
      }
    }
    return await run(database);
  });
};
