import { sql } from "drizzle-orm";

import { mailbox, mailboxGrant, mailboxOwnership, member } from "./schema";

export const blocksMailboxOwnerDeparture = (userId: string) => sql<boolean>`(
  ${mailbox.managedOwnerUserId} = ${userId}
  or exists (
    select 1
    from ${mailboxOwnership}
    join ${member} on ${member.id} = ${mailboxOwnership.memberId}
    where ${mailboxOwnership.mailboxId} = ${mailbox.id}
      and ${member.organizationId} = ${mailbox.organizationId}
      and ${member.userId} = ${userId}
  )
  or (
    not exists (
      select 1 from ${mailboxOwnership}
      where ${mailboxOwnership.mailboxId} = ${mailbox.id}
    )
    and (
      select array_agg(${member.userId})
      from ${mailboxGrant}
      join ${member} on ${member.id} = ${mailboxGrant.memberId}
        and ${member.userId} = ${mailboxGrant.userId}
      where ${mailboxGrant.mailboxId} = ${mailbox.id}
        and ${mailboxGrant.role} = 'manager'
        and ${member.organizationId} = ${mailbox.organizationId}
    ) = array[${userId}]::text[]
  )
)`;
