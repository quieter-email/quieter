import { and, asc, eq, inArray, sql } from "drizzle-orm";

import type { DatabaseExecutor, DatabaseTransaction } from "./client";
import {
  agentCredential,
  agentInbox,
  gmailCredential,
  mailbox,
  mailboxDivisionGrant,
  mailboxGrant,
  mailboxOwnership,
  member,
  personalGmailAdmission,
  personalGmailOwnership,
} from "./schema";

export const mailboxDepartureOwnerIds = sql<string[]>`array(
  select ${mailbox.managedOwnerUserId}
  where ${mailbox.managedOwnerUserId} is not null
  union
  select ${member.userId}
  from ${mailboxOwnership}
  join ${member} on ${member.id} = ${mailboxOwnership.memberId}
  where ${mailboxOwnership.mailboxId} = ${mailbox.id}
    and ${member.organizationId} = ${mailbox.organizationId}
    and not exists (
      select 1 from ${agentInbox}
      join ${agentCredential} on ${agentCredential.id} = ${agentInbox.credentialId}
      where ${agentInbox.mailboxId} = ${mailbox.id}
        and ${agentInbox.organizationId} = ${member.organizationId}
        and ${agentCredential.organizationId} = ${member.organizationId}
        and ${agentCredential.memberId} = ${member.id}
        and ${agentCredential.userId} = ${member.userId}
    )
  union
  select min(${member.userId})
  from ${mailboxGrant}
  join ${member} on ${member.id} = ${mailboxGrant.memberId}
    and ${member.userId} = ${mailboxGrant.userId}
  where ${mailboxGrant.mailboxId} = ${mailbox.id}
    and ${mailboxGrant.role} = 'manager'
    and ${member.organizationId} = ${mailbox.organizationId}
    and ${mailbox.managedOwnerUserId} is null
    and not exists (
      select 1 from ${mailboxOwnership}
      where ${mailboxOwnership.mailboxId} = ${mailbox.id}
    )
  having count(*) = 1
)`;

export const blocksMailboxOwnerDeparture = (userId: string) =>
  sql<boolean>`${userId} = any(${mailboxDepartureOwnerIds})`;

export const managedMailboxSoleOwner = sql<string | null>`(
  select ${member.userId}
  from ${member}
  where ${member.organizationId} = ${mailbox.organizationId}
    and (
      ${member.userId} = ${mailbox.managedOwnerUserId}
      or (
        ${mailbox.managedOwnerUserId} is null
        and exists (
          select 1 from ${mailboxGrant}
          where ${mailboxGrant.mailboxId} = ${mailbox.id}
            and ${mailboxGrant.memberId} = ${member.id}
            and ${mailboxGrant.userId} = ${member.userId}
            and ${mailboxGrant.role} = 'manager'
        )
      )
    )
    and not exists (
      select 1 from ${mailboxGrant}
      where ${mailboxGrant.mailboxId} = ${mailbox.id}
        and ${mailboxGrant.userId} <> ${member.userId}
    )
    and (
      ${mailbox.managedOwnerUserId} is not null
      or (
        ${mailbox.everyoneRole} is null
        and not exists (
          select 1 from ${mailboxDivisionGrant}
          where ${mailboxDivisionGrant.mailboxId} = ${mailbox.id}
        )
      )
    )
  limit 1
)`;

export const agentMailbox = sql<boolean>`exists (
  select 1 from ${agentInbox}
  where ${agentInbox.mailboxId} = ${mailbox.id}
)`;

export const mailboxPersonalContextOwner = sql<string | null>`case
  when ${mailbox.provider} = 'gmail' then ${mailbox.ownerUserId}
  when ${agentMailbox} then null
  else ${managedMailboxSoleOwner}
end`;

export const readPersonalGmailOwnership = async (
  tx: DatabaseExecutor,
  mailboxId: string
) => {
  const rows = await tx
    .select()
    .from(personalGmailOwnership)
    .where(eq(personalGmailOwnership.mailboxId, mailboxId));
  return rows.at(0) ?? null;
};

// Removal cascades through ownership, so it must lock enrollment instead of creating
// its own admission. The FK on admissions is the final guard against concurrent work.
export const blocksPersonalGmailRemoval = async (
  tx: DatabaseTransaction,
  input: { userId: string; mailboxId?: string }
) => {
  const credentials = await tx
    .select({ id: gmailCredential.mailboxId })
    .from(mailbox)
    .innerJoin(gmailCredential, eq(gmailCredential.mailboxId, mailbox.id))
    .where(
      and(
        eq(mailbox.ownerUserId, input.userId),
        input.mailboxId === undefined
          ? undefined
          : eq(mailbox.id, input.mailboxId)
      )
    )
    .orderBy(asc(gmailCredential.mailboxId))
    .for("update");
  if (credentials.length === 0) {
    return false;
  }
  const states = await tx
    .select()
    .from(personalGmailOwnership)
    .where(
      inArray(
        personalGmailOwnership.mailboxId,
        credentials.map(({ id }) => id)
      )
    )
    .orderBy(asc(personalGmailOwnership.mailboxId))
    .for("update");
  if (states.length === 0) {
    return false;
  }
  if (
    states.some(
      (state) => state.owner !== "production" || state.target !== null
    )
  ) {
    return true;
  }
  const [active] = await tx
    .select({ id: personalGmailAdmission.id })
    .from(personalGmailAdmission)
    .where(
      inArray(
        personalGmailAdmission.mailboxId,
        states.map(({ mailboxId }) => mailboxId)
      )
    )
    .limit(1);
  return active !== undefined;
};
