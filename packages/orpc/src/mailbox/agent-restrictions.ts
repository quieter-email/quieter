import { agentInbox, mailbox } from "@quieter/database/schema";
import { sql } from "drizzle-orm";

export const agentMailbox = sql<boolean>`exists (
  select 1 from ${agentInbox}
  where ${agentInbox.mailboxId} = ${mailbox.id}
)`;

export const unretiredAgentMailbox = sql<boolean>`exists (
  select 1 from ${agentInbox}
  where ${agentInbox.mailboxId} = ${mailbox.id}
    and ${agentInbox.retiredAt} is null
)`;
