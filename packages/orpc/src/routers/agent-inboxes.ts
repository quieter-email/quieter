import { createHash, randomBytes, randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { lockOrganizationMailboxAccess } from "@quieter/database/mailbox-access-lock";
import {
  agentCredential,
  agentInbox,
  agentWebhook,
  mailDomain,
  member,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { agentInboxInputs } from "@quieter/mail/agent-inboxes";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";

import {
  activeCredential,
  activeAgentKeyCount,
  agentInboxUsage,
  isTeamManager,
  agentInboxLimit,
  ownedInboxQuery,
} from "../agent-inboxes/access";
import {
  availableDomain,
  changeAgentInbox,
  createAgentInbox,
  inboxSummary,
} from "../agent-inboxes/lifecycle";
import { assertOrganizationManager } from "../organization/divisions";
import { browserSessionProcedure } from "./base";

const team = z.object({ organizationId: z.string().min(1) });
const key = team.extend({ credentialId: z.uuid() });
const admin = <S extends z.ZodType<{ organizationId: string }>>(schema: S) =>
  browserSessionProcedure
    .input(schema)
    .use(async ({ context, next }, input) => {
      const owner = {
        organizationId: input.organizationId,
        userId: context.userId,
      };
      const membership = await assertOrganizationManager(owner);
      return await next({ context: { memberId: membership.id, owner } });
    });

export const agentInboxesRouter = {
  create: admin(key.extend(agentInboxInputs.create.shape)).handler(
    async ({ context: { owner }, input }) =>
      await createAgentInbox(
        { ...owner, credentialId: input.credentialId },
        input
      )
  ),
  issue: admin(
    team.extend({
      allowPlatform: z.boolean().default(true),
      canSend: z.boolean().default(false),
      domainIds: z
        .array(z.string().min(1))
        .max(100)
        .transform((ids) => [...new Set(ids)]),
      expiresAt: z.iso.datetime().nullish(),
      name: z.string().trim().min(1).max(80),
    })
  ).handler(
    async ({ context: { owner, memberId }, input }) =>
      await db.transaction(async (tx) => {
        const { organizationId } = owner;
        await lockOrganizationMailboxAccess(tx, organizationId);
        const limit = await agentInboxLimit(organizationId, tx);
        if (!limit) {
          throw new ORPCError("FORBIDDEN", {
            message: "Agent inboxes require Managed or Pro.",
          });
        }
        const [issuer] = await tx
          .select({ id: member.id })
          .from(member)
          .where(
            and(
              eq(member.id, memberId),
              eq(member.organizationId, organizationId),
              eq(member.userId, owner.userId),
              isTeamManager
            )
          )
          .for("share");
        if (issuer === undefined) {
          throw new ORPCError("FORBIDDEN", {
            message: "Only team owners and admins can create agent keys.",
          });
        }
        if ((await activeAgentKeyCount(organizationId, tx)) >= limit) {
          throw new ORPCError("FORBIDDEN", {
            message: "Your team has reached its active agent key limit.",
          });
        }
        const allowPlatform =
          input.allowPlatform &&
          serverEnv.QUIETER_AGENT_INBOXES_ENABLED === true;
        if (!allowPlatform && !input.domainIds.length) {
          throw new ORPCError("BAD_REQUEST", {
            message: "Choose at least one available domain.",
          });
        }
        if (input.domainIds.length) {
          const domains = await tx
            .select({ id: mailDomain.id })
            .from(mailDomain)
            .where(
              and(
                eq(mailDomain.organizationId, organizationId),
                inArray(mailDomain.id, input.domainIds),
                availableDomain
              )
            )
            .for("share");
          if (domains.length !== input.domainIds.length) {
            throw new ORPCError("FORBIDDEN", {
              message: "Choose verified domains without catch-all inboxes.",
            });
          }
        }
        const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
        if (expiresAt && expiresAt.getTime() <= Date.now()) {
          throw new ORPCError("BAD_REQUEST", {
            message: "Choose a future expiration.",
          });
        }
        const secret = `qai_${randomBytes(32).toString("hex")}`;
        const credentialId = randomUUID();
        await tx.insert(agentCredential).values({
          ...owner,
          allowPlatform,
          canSend: input.canSend,
          createdAt: new Date(),
          domainIds: input.domainIds,
          expiresAt,
          id: credentialId,
          keyHash: createHash("sha256").update(secret).digest("hex"),
          memberId,
          name: input.name,
        });
        return { credentialId, key: secret };
      })
  ),
  overview: admin(team).handler(async ({ context: { owner, memberId } }) => {
    const { organizationId } = owner;
    const credentials = await db
      .select({
        allowPlatform: agentCredential.allowPlatform,
        canSend: agentCredential.canSend,
        createdAt: agentCredential.createdAt,
        domainIds: agentCredential.domainIds,
        expiresAt: agentCredential.expiresAt,
        id: agentCredential.id,
        name: agentCredential.name,
        revokedAt: agentCredential.revokedAt,
      })
      .from(agentCredential)
      .where(
        and(
          eq(agentCredential.memberId, memberId),
          eq(agentCredential.organizationId, organizationId)
        )
      )
      .orderBy(desc(agentCredential.createdAt));
    const inboxes = await ownedInboxQuery()
      .where(eq(member.id, memberId))
      .orderBy(desc(agentInbox.createdAt));
    const domains = await db
      .select({ domain: mailDomain.domain, id: mailDomain.id })
      .from(mailDomain)
      .where(
        and(eq(mailDomain.organizationId, organizationId), availableDomain)
      )
      .orderBy(asc(mailDomain.domain));
    const usage = await agentInboxUsage(organizationId);
    return {
      activeInboxCount: usage.active,
      activeKeyCount: await activeAgentKeyCount(organizationId),
      credentials: credentials.map((row) => ({
        ...row,
        allowPlatform: row.allowPlatform === true,
        createdAt: row.createdAt.toISOString(),
        expiresAt: row.expiresAt?.toISOString() ?? null,
        revokedAt: row.revokedAt?.toISOString() ?? null,
      })),
      domains,
      inboxes: inboxes.map(inboxSummary),
      limit: await agentInboxLimit(organizationId),
      platformEnabled: serverEnv.QUIETER_AGENT_INBOXES_ENABLED === true,
    };
  }),
  retire: admin(team.extend(agentInboxInputs.retire.shape)).handler(
    async ({ context: { owner }, input }) =>
      await changeAgentInbox(owner, input)
  ),
  revoke: admin(
    key.extend({ retireInboxes: z.boolean().default(false) })
  ).handler(
    async ({ context: { memberId }, input }) =>
      await db.transaction(async (tx) => {
        const now = new Date();
        const [changed] = await tx
          .update(agentCredential)
          .set({ canSend: false, revokedAt: now })
          .where(
            and(
              eq(agentCredential.id, input.credentialId),
              eq(agentCredential.memberId, memberId),
              isNull(agentCredential.revokedAt)
            )
          )
          .returning({ id: agentCredential.id });
        if (changed === undefined) {
          throw new ORPCError("NOT_FOUND", { message: "Agent key not found." });
        }
        if (input.retireInboxes) {
          await tx
            .update(agentInbox)
            .set({ retiredAt: now })
            .where(
              and(
                eq(agentInbox.credentialId, changed.id),
                isNull(agentInbox.retiredAt)
              )
            );
        }
        await tx
          .delete(agentWebhook)
          .where(eq(agentWebhook.credentialId, changed.id));
        return { ok: true };
      })
  ),
  setSending: admin(key.extend({ canSend: z.boolean() })).handler(
    async ({ context: { memberId, owner }, input }) => {
      if (input.canSend && !(await agentInboxLimit(owner.organizationId))) {
        throw new ORPCError("FORBIDDEN", {
          message: "Agent inboxes require Managed or Pro.",
        });
      }
      const [changed] = await db
        .update(agentCredential)
        .set({ canSend: input.canSend })
        .where(
          and(
            eq(agentCredential.id, input.credentialId),
            eq(agentCredential.memberId, memberId),
            activeCredential
          )
        )
        .returning({ id: agentCredential.id });
      if (changed === undefined) {
        throw new ORPCError("NOT_FOUND", {
          message: "Active agent key not found.",
        });
      }
      return { ok: true };
    }
  ),
  update: admin(team.extend(agentInboxInputs.update.shape)).handler(
    async ({ context: { owner }, input }) =>
      await changeAgentInbox(owner, input)
  ),
};
