import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { mailboxPersonalContextOwner } from "@quieter/database/mailbox-ownership";
import { mailbox, member } from "@quieter/database/schema";
import { and, eq } from "drizzle-orm";

import { assertTeamActive } from "../gmail-live/team";
import { getAuthorizedManagedMailbox } from "../mailbox/access";

export const assertAgentMailboxAccess = async (
  input: { mailboxId: string; userId: string; saveDraft?: boolean },
  database: Pick<typeof db, "select"> = db
) => {
  const [record] = await database
    .select({
      emailAddress: mailbox.emailAddress,
      organizationId: mailbox.organizationId,
      personalContextOwnerId: mailboxPersonalContextOwner,
      provider: mailbox.provider,
      status: mailbox.status,
    })
    .from(mailbox)
    .where(eq(mailbox.id, input.mailboxId))
    .limit(1);
  if (record === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Mailbox not found." });
  }
  const authorized =
    record.provider === "managed"
      ? await getAuthorizedManagedMailbox(
          {
            ...input,
            requiredRoles: input.saveDraft === true ? ["responder"] : undefined,
          },
          database
        )
      : null;
  if (
    authorized === null &&
    (record.provider !== "gmail" ||
      record.personalContextOwnerId !== input.userId)
  ) {
    throw new ORPCError("NOT_FOUND", { message: "Mailbox not found." });
  }
  if (record.provider === "gmail") {
    await assertTeamActive(record.organizationId, database);
  }
  const [membership] =
    record.provider === "managed" && record.organizationId !== null
      ? await database
          .select({ id: member.id })
          .from(member)
          .where(
            and(
              eq(member.organizationId, record.organizationId),
              eq(member.userId, input.userId)
            )
          )
          .limit(1)
      : [];
  if (record.provider === "managed" && membership === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Mailbox not found." });
  }
  return {
    canSaveDraft: authorized === null || authorized.role !== "reader",
    emailAddress: record.emailAddress,
    memberId: membership?.id ?? null,
    organizationId: record.organizationId,
    provider: record.provider,
    shared: record.personalContextOwnerId !== input.userId,
    status: record.status,
  };
};
