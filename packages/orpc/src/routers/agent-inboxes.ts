import { createHash, randomBytes, randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { lockPlanCapacity } from "@quieter/billing/plan-capacity";
import { db } from "@quieter/database/client";
import { lockOrganizationMailboxAccess } from "@quieter/database/mailbox-access-lock";
import {
  agentCredential,
  agentInbox,
  agentWebhook,
  mailbox,
  mailDomain,
  user,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { agentInboxInputs } from "@quieter/mail/agent-inboxes";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import {
  activeCredential,
  agentSecretVersion,
  activeAgentKeyCount,
  agentInboxUsage,
  activeInbox,
  lockAgentManager,
  agentInboxLimit,
  connectedAgentMailbox,
  agentInboxFields,
  inboxCredential,
} from "../agent-inboxes/access";
import type { AgentOwner } from "../agent-inboxes/access";
import {
  availableDomain,
  changeAgentInbox,
  createAgentInbox,
  inboxSummary,
  resolveAgentKeyDomains,
} from "../agent-inboxes/lifecycle";
import { notifyMailboxAccess } from "../mail-updates";
import {
  agentRecipientWindow,
  DAILY_AGENT_RECIPIENT_LIMIT,
} from "../organization-mail-policy";
import { assertOrganizationManager } from "../organization/divisions";
import { hashRequest } from "../request-hash";
import { browserSessionProcedure, protectedProcedure } from "./base";

const pageSize = 50;
const page = z.number().int().min(0).max(1_000_000).default(0);
const team = z.object({ organizationId: z.string().min(1) });
const key = team.extend({ credentialId: z.uuid() });
const admin = <S extends z.ZodType<{ organizationId: string }>>(
  schema: S,
  permission?: "send" | "delete"
) =>
  protectedProcedure.input(schema).use(async ({ context, next }, input) => {
    if (
      context.mcpUser &&
      (context.mcpAccess?.mailboxes.kind !== "all" ||
        !context.mcpAccess.permissions.manage ||
        (permission !== undefined &&
          !context.mcpAccess.permissions[permission]))
    ) {
      throw new ORPCError("FORBIDDEN", {
        message:
          "Agent inbox management requires account access to all mailboxes.",
      });
    }
    const owner = {
      organizationId: input.organizationId,
      scheduleBackgroundTask: context.scheduleBackgroundTask,
      userId: context.userId,
    };
    const membership = await assertOrganizationManager(owner);
    return await next({
      context: {
        isOwner: membership.role.split(",").includes("owner"),
        memberId: membership.id,
        owner,
      },
    });
  });

const keySettings = team.extend({
  allowPlatform: z.boolean().default(true),
  canSend: z.boolean().default(false),
  domainIds: z
    .array(z.string().min(1))
    .max(100)
    .transform((ids) => [...new Set(ids)].toSorted())
    .default([]),
  expiresAt: z.iso.datetime().nullish(),
  name: z.string().trim().min(1).max(80),
});
const registerAgentKey = async (
  owner: AgentOwner,
  input: z.output<typeof keySettings>,
  secret: string | null,
  operationId?: string
) =>
  await db.transaction(async (tx) => {
    const { organizationId } = owner;
    await lockPlanCapacity(tx, organizationId);
    await lockOrganizationMailboxAccess(tx, organizationId);
    const limit = await agentInboxLimit(organizationId, tx);
    if (!limit) {
      throw new ORPCError("FORBIDDEN", {
        message: "Agent inboxes require Managed or Pro.",
      });
    }
    const { memberId } = await lockAgentManager(tx, owner);
    const requestHash = operationId ? hashRequest(input) : null;
    if (operationId) {
      const [prior] = await tx
        .select({
          active: sql<boolean>`${activeCredential}`,
          id: agentCredential.id,
          requestHash: agentCredential.requestHash,
        })
        .from(agentCredential)
        .where(
          and(
            eq(agentCredential.organizationId, organizationId),
            eq(agentCredential.userId, owner.userId),
            eq(agentCredential.operationId, operationId)
          )
        );
      if (prior !== undefined) {
        if (prior.requestHash !== requestHash) {
          throw new ORPCError("CONFLICT", {
            message: "This operation ID was used for a different agent key.",
          });
        }
        if (!prior.active) {
          throw new ORPCError("CONFLICT", {
            message:
              "This agent key has expired or been revoked. Start a new request to create another key.",
          });
        }
        return prior.id;
      }
    }
    if ((await activeAgentKeyCount(organizationId, tx)) >= limit) {
      throw new ORPCError("FORBIDDEN", {
        message: "This plan has reached its active agent key limit.",
      });
    }
    const { allowPlatform } = await resolveAgentKeyDomains(input, tx);
    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
    if (expiresAt && expiresAt.getTime() <= Date.now()) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Choose a future expiration.",
      });
    }

    const credentialId = randomUUID();
    await tx.insert(agentCredential).values({
      allowPlatform,
      canSend: input.canSend,
      createdAt: new Date(),
      domainIds: input.domainIds,
      expiresAt,
      id: credentialId,
      keyHash:
        secret === null
          ? null
          : createHash("sha256").update(secret).digest("hex"),
      memberId,
      name: input.name,
      operationId,
      organizationId,
      requestHash,
      userId: owner.userId,
    });

    return credentialId;
  });

export const agentInboxesRouter = {
  claim: browserSessionProcedure
    .input(
      key.extend({
        replaceVersion: z
          .string()
          .regex(/^[0-9a-f]{64}$/u)
          .optional(),
      })
    )
    .handler(
      async ({ context, input }) =>
        await db.transaction(async (tx) => {
          const { memberId } = await lockAgentManager(tx, {
            organizationId: input.organizationId,
            userId: context.userId,
          });
          if (!(await agentInboxLimit(input.organizationId, tx))) {
            throw new ORPCError("FORBIDDEN", {
              message: "Agent inboxes require Managed or Pro.",
            });
          }
          const secret = `qai_${randomBytes(32).toString("hex")}`;
          const [claimed] = await tx
            .update(agentCredential)
            .set({ keyHash: createHash("sha256").update(secret).digest("hex") })
            .where(
              and(
                eq(agentCredential.id, input.credentialId),
                eq(agentCredential.organizationId, input.organizationId),
                eq(agentCredential.userId, context.userId),
                eq(agentCredential.memberId, memberId),
                activeCredential,
                input.replaceVersion
                  ? eq(agentSecretVersion, input.replaceVersion)
                  : isNull(agentCredential.keyHash)
              )
            )
            .returning({ id: agentCredential.id });
          if (claimed === undefined) {
            throw new ORPCError("NOT_FOUND", {
              message: input.replaceVersion
                ? "The key changed or is no longer active. Refresh its details before replacing the secret."
                : "This key is no longer available to reveal.",
            });
          }
          if (input.replaceVersion) {
            await tx
              .delete(agentWebhook)
              .where(eq(agentWebhook.credentialId, claimed.id));
          }
          return { key: secret };
        })
    ),
  create: admin(
    key.extend({
      ...agentInboxInputs.create.shape,
      expectedCanSend: z.boolean().optional(),
    })
  ).handler(
    async ({ context: { owner }, input }) =>
      await createAgentInbox(
        { ...owner, asManager: true, credentialId: input.credentialId },
        input
      )
  ),
  issue: browserSessionProcedure
    .input(keySettings)
    .handler(async ({ context, input }) => {
      const secret = `qai_${randomBytes(32).toString("hex")}`;
      const credentialId = await registerAgentKey(
        { organizationId: input.organizationId, userId: context.userId },
        input,
        secret
      );
      return { credentialId, key: secret };
    }),
  overview: admin(
    team.extend({
      credentialId: z.string().optional(),
      inboxPage: page,
      keyPage: page,
    })
  ).handler(async ({ context: { owner, memberId, isOwner }, input }) => {
    const { organizationId } = owner;
    const scope = and(
      eq(agentCredential.organizationId, organizationId),
      isOwner ? undefined : eq(agentCredential.memberId, memberId),
      input.credentialId
        ? eq(agentCredential.id, input.credentialId)
        : undefined
    );
    const credentials = await db
      .select({
        activeInboxCount: db.$count(
          agentInbox,
          and(
            eq(agentInbox.credentialId, agentCredential.id),
            sql`${agentInbox.mailboxId} is not null`,
            activeInbox
          )
        ),
        allowPlatform: agentCredential.allowPlatform,
        canSend: agentCredential.canSend,
        createdAt: agentCredential.createdAt,
        domainIds: agentCredential.domainIds,
        expiresAt: agentCredential.expiresAt,
        id: agentCredential.id,
        inboxCount: db.$count(
          agentInbox,
          and(
            eq(agentInbox.credentialId, agentCredential.id),
            sql`${agentInbox.mailboxId} is not null`
          )
        ),
        issuedByYou: sql<boolean>`coalesce(${agentCredential.memberId} = ${memberId}, false)`,
        issuer: user.name,
        name: agentCredential.name,
        pendingReveal: sql<boolean>`${agentCredential.keyHash} is null`,
        revokedAt: agentCredential.revokedAt,
        secretVersion: sql<
          string | null
        >`case when ${agentCredential.memberId} = ${memberId} then ${agentSecretVersion} end`,
      })
      .from(agentCredential)
      .innerJoin(user, eq(user.id, agentCredential.userId))
      .where(scope)
      .orderBy(
        desc(sql`${activeCredential}`),
        desc(agentCredential.createdAt),
        desc(agentCredential.id)
      )
      .limit(pageSize + 1)
      .offset(input.keyPage * pageSize);
    // Oversight includes retained archives after the issuer leaves. It never grants mail access.
    const inboxes = await db
      .select({
        ...agentInboxFields,
        canSend: agentCredential.canSend,
        credentialExpiresAt: agentCredential.expiresAt,
        credentialName: agentCredential.name,
        credentialRevokedAt: agentCredential.revokedAt,
        issuerMemberId: agentCredential.memberId,
      })
      .from(agentInbox)
      .innerJoin(mailbox, connectedAgentMailbox)
      .leftJoin(agentCredential, inboxCredential)
      .where(
        and(
          eq(agentInbox.organizationId, organizationId),
          isOwner ? undefined : eq(agentCredential.memberId, memberId),
          input.credentialId
            ? eq(agentInbox.credentialId, input.credentialId)
            : undefined
        )
      )
      .orderBy(
        desc(sql`${activeInbox}`),
        desc(agentInbox.createdAt),
        desc(agentInbox.id)
      )
      .limit(pageSize + 1)
      .offset(input.inboxPage * pageSize);
    const domains = await db
      .select({
        available: sql<boolean>`coalesce(${availableDomain},false)`,
        domain: mailDomain.domain,
        id: mailDomain.id,
      })
      .from(mailDomain)
      .where(eq(mailDomain.organizationId, organizationId))
      .orderBy(asc(mailDomain.domain));
    const usage = await agentInboxUsage(organizationId);
    const recipientsByKey = new Map<string, number>();
    let recipientCount24h = 0;
    for (const { credentialId, recipients } of await agentRecipientWindow(
      organizationId
    )) {
      recipientCount24h += recipients;
      if (credentialId) {
        recipientsByKey.set(
          credentialId,
          (recipientsByKey.get(credentialId) ?? 0) + recipients
        );
      }
    }
    return {
      activeInboxCount: usage.active,
      activeKeyCount: await activeAgentKeyCount(organizationId),
      credentials: credentials.slice(0, pageSize).map((row) => ({
        ...row,
        allowPlatform: row.allowPlatform === true,
        createdAt: row.createdAt.toISOString(),
        expiresAt: row.expiresAt?.toISOString() ?? null,
        recipientCount24h: recipientsByKey.get(row.id) ?? 0,
        revokedAt: row.revokedAt?.toISOString() ?? null,
      })),
      domains: domains.filter((domain) => domain.available),
      hasMoreInboxes: inboxes.length > pageSize,
      hasMoreKeys: credentials.length > pageSize,
      inboxes: inboxes.slice(0, pageSize).map((row) => ({
        ...inboxSummary(row),
        credential: {
          canSend: row.canSend === true,
          expiresAt: row.credentialExpiresAt?.toISOString() ?? null,
          name: row.credentialName ?? "Former agent key",
          revokedAt: row.credentialRevokedAt?.toISOString() ?? null,
        },
        issuedByYou: row.issuerMemberId === memberId,
      })),
      limit: await agentInboxLimit(organizationId),
      platformEnabled: serverEnv.QUIETER_AGENT_INBOXES_ENABLED === true,
      recipientCount24h,
      recipientLimit24h: DAILY_AGENT_RECIPIENT_LIMIT,
      unavailableDomains: domains.filter((domain) => !domain.available),
    };
  }),
  provision: admin(
    keySettings.omit({ canSend: true }).extend({ operationId: z.uuid() })
  ).handler(async ({ context: { owner }, input }) => {
    const { operationId, ...settings } = input;
    const credentialId = await registerAgentKey(
      owner,
      { ...settings, canSend: false },
      null,
      operationId
    );
    return { credentialId };
  }),
  retire: admin(team.extend(agentInboxInputs.retire.shape), "delete").handler(
    async ({ context: { owner }, input }) =>
      await changeAgentInbox(owner, input)
  ),
  revoke: admin(
    key.extend({ retireInboxes: z.boolean().default(false) }),
    "delete"
  ).handler(async ({ context: { owner }, input }) => {
    const issuer = await db.transaction(async (tx) => {
      if (input.retireInboxes) {
        await lockOrganizationMailboxAccess(tx, owner.organizationId);
      }
      const { memberId, isOwner } = await lockAgentManager(tx, owner);
      const now = new Date();
      const [changed] = await tx
        .update(agentCredential)
        .set({ canSend: false, revokedAt: now })
        .where(
          and(
            eq(agentCredential.id, input.credentialId),
            eq(agentCredential.organizationId, owner.organizationId),
            isOwner ? undefined : eq(agentCredential.memberId, memberId),
            isNull(agentCredential.revokedAt)
          )
        )
        .returning({ id: agentCredential.id, userId: agentCredential.userId });
      if (changed === undefined) {
        throw new ORPCError("NOT_FOUND", { message: "Agent key not found." });
      }
      if (input.retireInboxes) {
        await tx
          .update(agentInbox)
          .set({ retiredAt: now })
          .where(and(eq(agentInbox.credentialId, changed.id), activeInbox));
      }
      await tx
        .delete(agentWebhook)
        .where(eq(agentWebhook.credentialId, changed.id));
      return changed.userId;
    });
    if (input.retireInboxes) {
      await notifyMailboxAccess(owner, [issuer]);
    }
    return { ok: true };
  }),
  setSending: admin(key.extend({ canSend: z.boolean() }), "send").handler(
    async ({ context: { owner }, input }) =>
      await db.transaction(async (tx) => {
        const { isOwner, memberId } = await lockAgentManager(tx, owner);
        if (
          input.canSend &&
          !(await agentInboxLimit(owner.organizationId, tx))
        ) {
          throw new ORPCError("FORBIDDEN", {
            message: "Agent inboxes require Managed or Pro.",
          });
        }
        const [changed] = await tx
          .update(agentCredential)
          .set({ canSend: input.canSend })
          .where(
            and(
              eq(agentCredential.id, input.credentialId),
              eq(agentCredential.organizationId, owner.organizationId),
              isOwner && !input.canSend
                ? undefined
                : eq(agentCredential.memberId, memberId),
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
      })
  ),
  update: admin(team.extend(agentInboxInputs.update.shape)).handler(
    async ({ context: { owner }, input }) =>
      await changeAgentInbox(owner, input)
  ),
};
