import { ORPCError } from "@orpc/server";
import { agentCredential, agentInbox } from "@quieter/database/schema";
import { agentInboxInputs } from "@quieter/mail/agent-inboxes";
import type { AgentInboxAction } from "@quieter/mail/agent-inboxes";
import { and, desc, eq } from "drizzle-orm";

import {
  activeCredential,
  activeInbox,
  getActiveAgentInbox,
  ownedInboxQuery,
} from "./access";
import type { AgentActor } from "./access";
import { changeAgentInbox, createAgentInbox, inboxSummary } from "./lifecycle";
import { executeAgentMailAction } from "./mail";
import { subscribeAgentInbox, unsubscribeAgentInbox } from "./webhooks";

export { authenticateAgentCredential } from "./access";

export const executeAgentInboxAction = async (
  actor: AgentActor,
  action: AgentInboxAction,
  input: unknown
) => {
  const parsed = agentInboxInputs[action].safeParse(input);
  if (!parsed.success) {
    throw new ORPCError("BAD_REQUEST", {
      message: parsed.error.issues[0]?.message,
    });
  }
  const { credentialId } = actor;
  switch (action) {
    case "list": {
      const rows = await ownedInboxQuery()
        .where(
          and(
            eq(agentCredential.id, credentialId),
            activeCredential,
            activeInbox
          )
        )
        .orderBy(desc(agentInbox.createdAt));
      return { inboxes: rows.map(inboxSummary) };
    }
    case "create": {
      return await createAgentInbox(
        actor,
        agentInboxInputs.create.parse(input)
      );
    }
    case "retire": {
      await changeAgentInbox(actor, agentInboxInputs.retire.parse(input));
      return { ok: true };
    }
    case "update": {
      return await changeAgentInbox(
        actor,
        agentInboxInputs.update.parse(input)
      );
    }
    case "subscribe":
    case "unsubscribe":
    case "attachment":
    case "thread":
    case "search":
    case "send": {
      if (!("mailboxId" in parsed.data)) {
        throw new ORPCError("BAD_REQUEST");
      }
      const { mailboxId } = parsed.data;
      const inbox = await getActiveAgentInbox({ credentialId, mailboxId });
      if (!inbox) {
        throw new ORPCError("NOT_FOUND", {
          message: "Active inbox not found.",
        });
      }
      if (action === "subscribe") {
        return await subscribeAgentInbox({
          ...agentInboxInputs.subscribe.parse(input),
          credentialId,
        });
      }
      if (action === "unsubscribe") {
        return await unsubscribeAgentInbox({ credentialId, mailboxId });
      }
      return await executeAgentMailAction(inbox, action, parsed.data);
    }
    default: {
      const exhaustive: never = action;
      return exhaustive;
    }
  }
};
