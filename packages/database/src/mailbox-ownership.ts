import { and, eq, gt, isNull, or, sql } from "drizzle-orm";

import {
  agentCredential,
  agentInbox,
  mailbox,
  mailboxDivisionGrant,
  mailboxGrant,
  mailboxOwnership,
  member,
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

export const activeAgentInbox = and(
  isNull(agentInbox.retiredAt),
  or(
    isNull(agentInbox.expiresAt),
    gt(agentInbox.expiresAt, sql`clock_timestamp()`)
  )
);

export const isTeamManager = sql`string_to_array(${member.role}, ',') && array['owner', 'admin']`;

/** A key works only while the person it was issued to still manages the team. */
export const agentCredentialMembership = and(
  eq(member.id, agentCredential.memberId),
  eq(member.organizationId, agentCredential.organizationId),
  eq(member.userId, agentCredential.userId),
  isTeamManager
);

export const activeAgentCredential = and(
  isNull(agentCredential.revokedAt),
  or(
    isNull(agentCredential.expiresAt),
    gt(agentCredential.expiresAt, sql`clock_timestamp()`)
  )
);

export const mailboxPersonalContextOwner = sql<string | null>`case
  when ${mailbox.provider} = 'gmail' then ${mailbox.ownerUserId}
  when ${agentMailbox} then null
  else ${managedMailboxSoleOwner}
end`;
