import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import {
  agentCredential,
  agentInbox,
  organization,
} from "@quieter/database/schema";
import {
  AGENT_INBOX_DOMAIN,
  agentInboxInputs,
  hostedAgentPrefix,
} from "@quieter/mail/agent-inboxes";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

import {
  activeCredential,
  activeInbox,
  ownedInboxQuery,
} from "../agent-inboxes/access";
import {
  resolveAgentKeyDomains,
  resolveAgentInboxCreation,
  resolveAgentInboxExtension,
} from "../agent-inboxes/lifecycle";
import { assertOrganizationManager } from "../organization/divisions";

const targetSchema = z.object({
  credentialId: z.string().optional(),
  domainIds: z.array(z.string()).optional(),
  mailboxId: z.string().optional(),
  organizationId: z.string(),
});

export const previewAgentInboxChange = async (
  userId: string,
  action: string,
  input: Record<string, unknown>
) => {
  const { credentialId, domainIds, mailboxId, organizationId } =
    targetSchema.parse(input);
  const manager = await assertOrganizationManager({ organizationId, userId });
  const owner = manager.role.split(",").includes("owner");
  const [team] = await db
    .select({ name: organization.name })
    .from(organization)
    .where(eq(organization.id, organizationId));
  if (team === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Team not found." });
  }
  const preview: Record<string, unknown> = { team: team.name };
  if (credentialId) {
    const [credential] = await db
      .select({
        allowPlatform: agentCredential.allowPlatform,
        canSend: agentCredential.canSend,
        domainIds: agentCredential.domainIds,
        name: agentCredential.name,
      })
      .from(agentCredential)
      .where(
        and(
          eq(agentCredential.id, credentialId),
          action === "agentInboxes.revoke" ? undefined : activeCredential,
          eq(agentCredential.organizationId, organizationId),
          owner && action !== "agentInboxes.create" && input.canSend !== true
            ? undefined
            : eq(agentCredential.memberId, manager.id)
        )
      );
    if (credential === undefined) {
      throw new ORPCError("NOT_FOUND", { message: "Agent key not found." });
    }
    preview.agent = credential.name;
    if (action === "agentInboxes.create") {
      const { name, domain, expiresIn, operationId } = input;
      const create = agentInboxInputs.create.parse({
        domain,
        expiresIn,
        name,
        operationId,
      });
      const resolved = await resolveAgentInboxCreation(
        organizationId,
        credentialId,
        credential,
        create
      );
      preview.canSend = credential.canSend;
      if ((create.domain ?? AGENT_INBOX_DOMAIN) === AGENT_INBOX_DOMAIN) {
        preview.address = `${hostedAgentPrefix(create.name)}-…@${AGENT_INBOX_DOMAIN}`;
      } else {
        preview.address = resolved.existing
          ? resolved.existing.emailAddress
          : resolved.emailAddress;
      }
    }
  }
  if (mailboxId) {
    const [inbox] = await ownedInboxQuery().where(
      and(
        eq(agentInbox.mailboxId, mailboxId),
        activeInbox,
        eq(agentInbox.organizationId, organizationId),
        owner && action === "agentInboxes.retire"
          ? undefined
          : eq(agentCredential.memberId, manager.id)
      )
    );
    if (inbox === undefined) {
      throw new ORPCError("NOT_FOUND", { message: "Agent inbox not found." });
    }
    if (action === "agentInboxes.update") {
      resolveAgentInboxExtension(
        inbox,
        agentInboxInputs.update.shape.expiresIn.parse(input.expiresIn),
        new Date()
      );
    }
    preview.address = inbox.emailAddress;
  }
  if (domainIds) {
    const scope = await resolveAgentKeyDomains({
      allowPlatform: input.allowPlatform === true,
      domainIds,
      organizationId,
    });
    preview.domains = scope.domains;
    preview.allowPlatform = scope.allowPlatform;
    preview.sending = "Off";
  }
  if (action === "agentInboxes.create" || action === "agentInboxes.update") {
    preview.lifetime = input.expiresIn ?? "Permanent";
  }
  return { ...input, ...preview };
};
