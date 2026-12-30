import { createHash, randomBytes, randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import {
  assertHostedStorageRoom,
  lockPlanCapacity,
} from "@quieter/billing/plan-capacity";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import {
  inboundMailDomainReady,
  outboundMailDomainReady,
} from "@quieter/database/mail-domain-state";
import { lockOrganizationMailboxAccess } from "@quieter/database/mailbox-access-lock";
import {
  agentCredential,
  agentInbox,
  agentWebhook,
  mailDomain,
  member,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import {
  AGENT_INBOX_DOMAIN,
  hostedAgentPrefix,
} from "@quieter/mail/agent-inboxes";
import type { agentInboxInputs } from "@quieter/mail/agent-inboxes";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import { notifyMailboxAccess } from "../mail-updates";
import { insertManagedMailbox } from "../mailbox/managed-grants";
import {
  activeCredential,
  agentSecretVersion,
  activeInbox,
  agentInboxLimit,
  agentInboxUsage,
  agentMembership,
  lockActiveAgentCredential,
  lockAgentManager,
  ownedInboxQuery,
} from "./access";
import type { AgentOwner, AgentActor } from "./access";

type CreateInput = z.infer<typeof agentInboxInputs.create>;
type InboxRecord = Pick<
  typeof agentInbox.$inferSelect,
  | "createdAt"
  | "expiresAt"
  | "emailAddress"
  | "credentialId"
  | "mailboxId"
  | "retiredAt"
>;

export const inboxSummary = (row: InboxRecord) => {
  if (!row.mailboxId || !row.emailAddress) {
    throw new ORPCError("NOT_FOUND", {
      message: "This inbox has been removed.",
    });
  }
  return {
    createdAt: row.createdAt.toISOString(),
    credentialId: row.credentialId,
    emailAddress: row.emailAddress,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    mailboxId: row.mailboxId,
    retiredAt: row.retiredAt?.toISOString() ?? null,
  };
};

const expiration = (now: Date, duration: string | null | undefined) => {
  if (!duration) {
    return null;
  }
  const hours =
    Number(duration.slice(0, -1)) * (duration.endsWith("d") ? 24 : 1);
  return new Date(now.getTime() + hours * 3_600_000);
};

const mailboxAddress = (name: string, domain: string) => {
  const hosted = domain === AGENT_INBOX_DOMAIN;
  const local = name.toLowerCase();
  const prefix = hosted ? hostedAgentPrefix(name) : local;
  if (
    !prefix ||
    /^(?:abuse|admin|administrator|mailer-daemon|postmaster|security|dmarc|hostmaster|webmaster)(?:[._+-]|$)/u.test(
      prefix
    ) ||
    (hosted && /^(?:quieter|support)(?:-|$)/u.test(prefix))
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Choose a different inbox name.",
    });
  }
  const address = hosted
    ? `${prefix}-${randomBytes(6).toString("hex")}@${domain}`
    : `${local}@${domain}`;
  if (
    !z.email().safeParse(address).success ||
    prefix.length > 64 ||
    address.length > 254 ||
    (!hosted && !/^[a-z0-9][a-z0-9._-]*$/u.test(local))
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Use a valid email prefix with letters, numbers, periods, hyphens or underscores.",
    });
  }
  return address;
};

export const availableDomain = and(
  inboundMailDomainReady,
  outboundMailDomainReady,
  isNull(mailDomain.catchAllMailboxId)
);

export const resolveAgentKeyDomains = async (
  {
    organizationId,
    domainIds,
    allowPlatform,
  }: { organizationId: string; domainIds: string[]; allowPlatform: boolean },
  database?: DatabaseTransaction
) => {
  const hosted =
    allowPlatform && serverEnv.QUIETER_AGENT_INBOXES_ENABLED === true;
  if (!hosted && domainIds.length === 0) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Choose at least one available domain.",
    });
  }
  const names = hosted ? [AGENT_INBOX_DOMAIN] : [];
  if (domainIds.length) {
    const query = (database ?? db)
      .select({ name: mailDomain.domain })
      .from(mailDomain)
      .where(
        and(
          eq(mailDomain.organizationId, organizationId),
          inArray(mailDomain.id, domainIds),
          availableDomain
        )
      )
      .orderBy(asc(mailDomain.domain));
    const domains = database ? await query.for("share") : await query;
    if (domains.length !== domainIds.length) {
      throw new ORPCError("FORBIDDEN", {
        message: "Choose verified domains without catch-all inboxes.",
      });
    }
    names.push(...domains.map((domain) => domain.name));
  }
  return { allowPlatform: hosted, domains: names };
};

const resolveAgentInboxAddress = async (
  organizationId: string,
  credential: Pick<
    typeof agentCredential.$inferSelect,
    "allowPlatform" | "domainIds"
  >,
  name: string,
  domain: string,
  tx?: DatabaseTransaction
) => {
  let domainId: string | null = null;
  if (domain === AGENT_INBOX_DOMAIN) {
    if (
      credential.allowPlatform !== true ||
      serverEnv.QUIETER_AGENT_INBOXES_ENABLED !== true
    ) {
      throw new ORPCError("FORBIDDEN", {
        message:
          "Quieter addresses are not available yet. Choose an authorized domain.",
      });
    }
  } else {
    const query = (tx ?? db)
      .select({ id: mailDomain.id })
      .from(mailDomain)
      .where(
        and(
          eq(mailDomain.organizationId, organizationId),
          eq(mailDomain.domain, domain),
          inArray(mailDomain.id, credential.domainIds),
          availableDomain
        )
      );
    const [selected] = tx ? await query.for("update") : await query;
    if (selected === undefined) {
      throw new ORPCError("FORBIDDEN", {
        message:
          "Choose an authorized, verified domain without a catch-all inbox.",
      });
    }
    domainId = selected.id;
  }
  const emailAddress = mailboxAddress(name, domain);
  return { domainId, emailAddress };
};

export const resolveAgentInboxCreation = async (
  organizationId: string,
  credentialId: string,
  credential: Pick<
    typeof agentCredential.$inferSelect,
    "allowPlatform" | "domainIds"
  >,
  input: CreateInput,
  tx?: DatabaseTransaction
) => {
  const limit = await agentInboxLimit(organizationId, tx);
  if (!limit) {
    throw new ORPCError("FORBIDDEN", {
      message: "Agent inboxes require Managed or Pro.",
    });
  }
  const domain = input.domain ?? AGENT_INBOX_DOMAIN;
  const requestHash = createHash("sha256")
    .update(JSON.stringify([input.name, domain, input.expiresIn ?? null]))
    .digest("hex");
  const [existing] = await (tx ?? db)
    .select()
    .from(agentInbox)
    .where(
      and(
        eq(agentInbox.credentialId, credentialId),
        eq(agentInbox.operationId, input.operationId)
      )
    );
  if (existing !== undefined) {
    if (existing.requestHash !== requestHash) {
      throw new ORPCError("CONFLICT", {
        message: "Use a new operation ID for a different inbox.",
      });
    }
    return { existing: inboxSummary(existing) };
  }
  await assertHostedStorageRoom(organizationId, tx);
  const usage = await agentInboxUsage(organizationId, tx);
  if (usage.active >= limit) {
    throw new ORPCError("FORBIDDEN", {
      message: "This plan has reached its active agent inbox limit.",
    });
  }
  if (usage.created >= limit * 2) {
    throw new ORPCError("TOO_MANY_REQUESTS", {
      message: "This plan has reached its daily inbox creation limit.",
    });
  }
  const address = await resolveAgentInboxAddress(
    organizationId,
    credential,
    input.name,
    domain,
    tx
  );
  return { ...address, requestHash };
};

export const createAgentInbox = async (
  actor: AgentActor | (AgentOwner & { credentialId: string; asManager: true }),
  input: CreateInput & { expectedCanSend?: boolean }
) => {
  const { organizationId, userId, credentialId } = actor;
  const result = await db.transaction(async (tx) => {
    await lockPlanCapacity(tx, organizationId);
    await lockOrganizationMailboxAccess(tx, organizationId);
    const [credential] = await tx
      .select({
        allowPlatform: agentCredential.allowPlatform,
        canSend: agentCredential.canSend,
        domainIds: agentCredential.domainIds,
        memberId: member.id,
      })
      .from(member)
      .innerJoin(agentCredential, agentMembership)
      .where(
        and(
          eq(agentCredential.id, credentialId),
          "asManager" in actor
            ? undefined
            : eq(agentSecretVersion, actor.secretVersion),
          eq(agentCredential.userId, userId),
          eq(agentCredential.organizationId, organizationId),
          activeCredential
        )
      )
      .for("share");
    if (credential === undefined) {
      throw new ORPCError("FORBIDDEN", {
        message: "This agent no longer has access.",
      });
    }
    const resolved = await resolveAgentInboxCreation(
      organizationId,
      credentialId,
      credential,
      input,
      tx
    );
    if (resolved.existing) {
      return resolved.existing;
    }
    const { emailAddress, domainId, requestHash } = resolved;
    if (
      input.expectedCanSend !== undefined &&
      credential.canSend !== input.expectedCanSend
    ) {
      throw new ORPCError("CONFLICT", {
        message:
          "This key’s sending permission changed. Review it before creating the inbox.",
      });
    }
    const now = new Date();
    const mailboxId = randomUUID();
    await tx.execute(
      sql`select set_config('quieter.action_protocol', 'personal-actions-v1', true)`
    );
    await insertManagedMailbox(tx, {
      displayName: input.name,
      domainId,
      emailAddress,
      includeApiSentMessages: false,
      mailboxId,
      memberId: credential.memberId,
      now,
      organizationId,
      userId,
    });
    const record = {
      createdAt: now,
      credentialId,
      domainId,
      emailAddress,
      expiresAt: expiration(now, input.expiresIn),
      id: randomUUID(),
      mailboxId,
      operationId: input.operationId,
      organizationId,
      requestHash,
      retiredAt: null,
    };
    await tx.insert(agentInbox).values(record);
    return inboxSummary(record);
  });
  await notifyMailboxAccess(actor, [userId]);
  return result;
};

export const resolveAgentInboxExtension = (
  row: { emailAddress: string; expiresAt: Date | null },
  expiresIn: string | null,
  now: Date
) => {
  if (
    row.emailAddress.endsWith(`@${AGENT_INBOX_DOMAIN}`) &&
    serverEnv.QUIETER_AGENT_INBOXES_ENABLED !== true
  ) {
    throw new ORPCError("FORBIDDEN", {
      message: "Extensions for Quieter addresses are paused.",
    });
  }
  const expiresAt = expiration(now, expiresIn);
  if (row.expiresAt === null || (expiresAt && expiresAt <= row.expiresAt)) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Choose a longer lifetime for this temporary inbox.",
    });
  }
  return expiresAt;
};

export const changeAgentInbox = async (
  owner: AgentActor | (AgentOwner & { credentialId?: never }),
  input: { mailboxId: string; expiresIn: string | null } | { mailboxId: string }
) => {
  const { inbox, userId } = await db.transaction(async (tx) => {
    const retire = !("expiresIn" in input);
    if (!retire) {
      // An extension can cross the old deadline while a creation counts available slots.
      await lockPlanCapacity(tx, owner.organizationId);
    }
    await lockOrganizationMailboxAccess(tx, owner.organizationId);
    if (
      owner.credentialId &&
      !(await lockActiveAgentCredential(tx, owner.credentialId))
    ) {
      throw new ORPCError("NOT_FOUND", { message: "Active inbox not found." });
    }
    const manager = owner.credentialId
      ? null
      : await lockAgentManager(tx, owner);
    const [row] = await ownedInboxQuery(tx)
      .where(
        and(
          eq(agentInbox.mailboxId, input.mailboxId),
          owner.credentialId === undefined
            ? undefined
            : eq(agentSecretVersion, owner.secretVersion),
          retire && manager?.isOwner === true
            ? undefined
            : eq(agentCredential.userId, owner.userId),
          eq(agentCredential.organizationId, owner.organizationId),
          owner.credentialId
            ? and(eq(agentCredential.id, owner.credentialId), activeCredential)
            : undefined,
          activeInbox
        )
      )
      .for("update", { of: agentInbox });
    if (row === undefined) {
      throw new ORPCError("NOT_FOUND", { message: "Active inbox not found." });
    }
    const now = new Date();
    if (retire) {
      await tx
        .delete(agentWebhook)
        .where(eq(agentWebhook.mailboxId, input.mailboxId));
      await tx
        .update(agentInbox)
        .set({ retiredAt: now })
        .where(eq(agentInbox.mailboxId, input.mailboxId));
      return {
        inbox: inboxSummary({ ...row, retiredAt: now }),
        userId: row.userId,
      };
    }
    if (!(await agentInboxLimit(owner.organizationId, tx))) {
      throw new ORPCError("FORBIDDEN", {
        message: "Agent inboxes require Managed or Pro.",
      });
    }
    const expiresAt = resolveAgentInboxExtension(row, input.expiresIn, now);
    await tx
      .update(agentInbox)
      .set({ expiresAt })
      .where(eq(agentInbox.mailboxId, input.mailboxId));
    return { inbox: inboxSummary({ ...row, expiresAt }), userId: row.userId };
  });
  await notifyMailboxAccess(owner, [userId]);
  return inbox;
};
