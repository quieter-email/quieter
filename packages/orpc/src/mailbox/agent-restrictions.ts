import { establishedMailDomainOwnership } from "@quieter/database/mail-domain-state";
import { agentInbox, mailbox, mailDomain } from "@quieter/database/schema";
import { sql } from "drizzle-orm";

import { activeInbox } from "../agent-inboxes/access";

// A deleted custom address stays reserved only for the lifetime of that domain claim.
export const currentAgentReservation = sql<boolean>`(
  ${agentInbox.mailboxId} is not null or ${agentInbox.domainId} is null
  or not exists (
    select 1 from ${mailDomain}
    where ${mailDomain.domain} = split_part(${agentInbox.emailAddress}, '@', 2)
      and ${mailDomain.id} <> ${agentInbox.domainId}
      and ${establishedMailDomainOwnership}
  )
)`;

export const activeAgentMailbox = sql<boolean>`exists (
  select 1 from ${agentInbox}
  where ${agentInbox.mailboxId} = ${mailbox.id}
    and ${activeInbox}
)`;
