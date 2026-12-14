import { ORPCError } from "@orpc/server";
import { agentCredential, agentInbox } from "@quieter/database/schema";
import { agentInboxInputs } from "@quieter/mail/agent-inboxes";
import type { AgentInboxAction } from "@quieter/mail/agent-inboxes";
import { and, desc, eq } from "drizzle-orm";
import type { z } from "zod";

import {
  activeCredential,
  agentSecretVersion,
  activeInbox,
  getActiveAgentInbox,
  ownedInboxQuery,
} from "./access";
import type { authenticateAgentCredential } from "./access";
import { changeAgentInbox, createAgentInbox, inboxSummary } from "./lifecycle";
import {
  getAgentAttachment,
  getAgentThread,
  searchAgentInbox,
  sendAgentMessage,
} from "./mail";
import { subscribeAgentInbox, unsubscribeAgentInbox } from "./webhooks";

export { authenticateAgentCredential } from "./access";

export const executeAgentInboxAction = async (
  actor: Awaited<ReturnType<typeof authenticateAgentCredential>>,
  action: AgentInboxAction,
  input: unknown
) => {
  const { credentialId, secretVersion } = actor;
  const parse = <T>(schema: z.ZodType<T>) => {
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      throw new ORPCError("BAD_REQUEST", {
        message: parsed.error.issues[0]?.message,
      });
    }
    return parsed.data;
  };
  const requireInbox = async (mailboxId: string) => {
    const inbox = await getActiveAgentInbox({
      credentialId,
      mailboxId,
      secretVersion,
    });
    if (!inbox) {
      throw new ORPCError("NOT_FOUND", { message: "Active inbox not found." });
    }
    return inbox;
  };
  switch (action) {
    case "list": {
      parse(agentInboxInputs.list);
      const rows = await ownedInboxQuery()
        .where(
          and(
            eq(agentCredential.id, credentialId),
            eq(agentSecretVersion, secretVersion),
            activeCredential,
            activeInbox
          )
        )
        .orderBy(desc(agentInbox.createdAt));
      return { inboxes: rows.map(inboxSummary) };
    }
    case "create": {
      return await createAgentInbox(actor, parse(agentInboxInputs.create));
    }
    case "retire": {
      await changeAgentInbox(actor, parse(agentInboxInputs.retire));
      return { ok: true };
    }
    case "update": {
      return await changeAgentInbox(actor, parse(agentInboxInputs.update));
    }
    case "subscribe": {
      return await subscribeAgentInbox({
        ...parse(agentInboxInputs.subscribe),
        credentialId,
        secretVersion,
      });
    }
    case "unsubscribe": {
      return await unsubscribeAgentInbox({
        ...parse(agentInboxInputs.unsubscribe),
        credentialId,
        secretVersion,
      });
    }
    case "attachment": {
      const data = parse(agentInboxInputs.attachment);
      return await getAgentAttachment(await requireInbox(data.mailboxId), data);
    }
    case "thread": {
      const data = parse(agentInboxInputs.thread);
      return await getAgentThread(await requireInbox(data.mailboxId), data);
    }
    case "search": {
      const data = parse(agentInboxInputs.search);
      return await searchAgentInbox(await requireInbox(data.mailboxId), data);
    }
    case "send": {
      const data = parse(agentInboxInputs.send);
      return await sendAgentMessage(await requireInbox(data.mailboxId), data);
    }
    default: {
      const exhaustive: never = action;
      return exhaustive;
    }
  }
};
