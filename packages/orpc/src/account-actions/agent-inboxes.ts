import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import {
  agentCredential,
  agentInbox,
  mailDomain,
  organization,
} from "@quieter/database/schema";
import {
  AGENT_INBOX_DOMAIN,
  hostedAgentPrefix,
} from "@quieter/mail/agent-inboxes";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";

import { ownedInboxQuery } from "../agent-inboxes/access";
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
      .select({ name: agentCredential.name })
      .from(agentCredential)
      .where(
        and(
          eq(agentCredential.id, credentialId),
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
  }
  if (mailboxId) {
    const [inbox] = await ownedInboxQuery().where(
      and(
        eq(agentInbox.mailboxId, mailboxId),
        eq(agentInbox.organizationId, organizationId),
        owner && action === "agentInboxes.retire"
          ? undefined
          : eq(agentCredential.memberId, manager.id)
      )
    );
    if (inbox === undefined) {
      throw new ORPCError("NOT_FOUND", { message: "Agent inbox not found." });
    }
    preview.address = inbox.emailAddress;
  }
  if (domainIds) {
    const domains =
      domainIds.length === 0
        ? []
        : await db
            .select({ name: mailDomain.domain })
            .from(mailDomain)
            .where(
              and(
                eq(mailDomain.organizationId, organizationId),
                inArray(mailDomain.id, domainIds)
              )
            )
            .orderBy(asc(mailDomain.domain));
    if (domains.length !== domainIds.length) {
      throw new ORPCError("NOT_FOUND", {
        message: "One or more domains could not be found.",
      });
    }
    preview.domains = [
      ...(input.allowPlatform === true ? [AGENT_INBOX_DOMAIN] : []),
      ...domains.map((domain) => domain.name),
    ];
    preview.sending = "Off";
  }
  if (action === "agentInboxes.create" && typeof input.name === "string") {
    const domain =
      typeof input.domain === "string" ? input.domain : AGENT_INBOX_DOMAIN;
    preview.address =
      domain === AGENT_INBOX_DOMAIN
        ? `${hostedAgentPrefix(input.name)}-…@${domain}`
        : `${input.name.toLowerCase()}@${domain}`;
  }
  if (action === "agentInboxes.create" || action === "agentInboxes.update") {
    preview.lifetime = input.expiresIn ?? "Permanent";
  }
  return { ...preview, ...input };
};
