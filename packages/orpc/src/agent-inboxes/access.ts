import { createHash } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { getStoredOrganizationBillingEntitlement } from "@quieter/billing/entitlements";
import { organizationsOnSameBill } from "@quieter/billing/plan-capacity";
import { PLAN_LIMITS } from "@quieter/billing/plans";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import { activeAgentInbox } from "@quieter/database/mailbox-ownership";
import {
  agentCredential,
  agentInbox,
  member,
  mailbox,
  mailboxGrant,
  mailboxOwnership,
} from "@quieter/database/schema";
import { and, eq, gt, gte, count, inArray, isNull, or, sql } from "drizzle-orm";

import type { OrpcContext } from "../context";

export type AgentOwner = Pick<OrpcContext, "scheduleBackgroundTask"> & {
  organizationId: string;
  userId: string;
};
export type AgentActor = AgentOwner & {
  secretVersion: string;
  credentialId: string;
  canSend: boolean;
};

export const agentInboxLimit = async (
  organizationId: string,
  database: Pick<DatabaseTransaction, "select"> = db
) => {
  const plan = await getStoredOrganizationBillingEntitlement({
    database,
    feature: "organizationMail",
    organizationId,
  });
  return plan.hasAccess ? PLAN_LIMITS[plan.product ?? "free"].agentInboxes : 0;
};

export const isTeamManager = sql`string_to_array(${member.role}, ',') && array['owner', 'admin']`;

export const lockAgentManager = async (
  tx: DatabaseTransaction,
  owner: AgentOwner
) => {
  const [manager] = await tx
    .select({ id: member.id, role: member.role })
    .from(member)
    .where(
      and(
        eq(member.organizationId, owner.organizationId),
        eq(member.userId, owner.userId),
        isTeamManager
      )
    )
    .for("share");
  if (manager === undefined) {
    throw new ORPCError("FORBIDDEN", {
      message: "Only team owners and admins can manage agent keys.",
    });
  }
  return {
    isOwner: manager.role.split(",").includes("owner"),
    memberId: manager.id,
  };
};

export const agentMembership = and(
  eq(member.id, agentCredential.memberId),
  eq(member.organizationId, agentCredential.organizationId),
  eq(member.userId, agentCredential.userId),
  isTeamManager
);

export const agentSecretVersion = sql<
  string | null
>`encode(sha256(convert_to(${agentCredential.keyHash}, 'UTF8')), 'hex')`;

export const activeCredential = and(
  isNull(agentCredential.revokedAt),
  or(
    isNull(agentCredential.expiresAt),
    gt(agentCredential.expiresAt, sql`clock_timestamp()`)
  )
);

// Membership changes and revocation also lock the issuer and key before inbox rows.
export const lockActiveAgentCredential = async (
  tx: DatabaseTransaction,
  credentialId: string
) => {
  const rows = await tx
    .select({ id: agentCredential.id })
    .from(member)
    .innerJoin(agentCredential, agentMembership)
    .where(and(eq(agentCredential.id, credentialId), activeCredential))
    .for("share");
  return rows.length !== 0;
};

export const authenticateAgentCredential = async (
  key: string
): Promise<AgentActor> => {
  if (!/^qai_[\da-f]{64}$/u.test(key)) {
    throw new ORPCError("UNAUTHORIZED");
  }
  const keyHash = createHash("sha256").update(key).digest("hex");
  const [actor] = await db
    .select({
      canSend: agentCredential.canSend,
      credentialId: agentCredential.id,
      organizationId: agentCredential.organizationId,
      secretVersion: agentSecretVersion,
      userId: agentCredential.userId,
    })
    .from(agentCredential)
    .innerJoin(member, agentMembership)
    .where(and(eq(agentCredential.keyHash, keyHash), activeCredential))
    .limit(1);
  if (actor === undefined || actor.secretVersion === null) {
    throw new ORPCError("UNAUTHORIZED");
  }
  if (!(await agentInboxLimit(actor.organizationId))) {
    throw new ORPCError("FORBIDDEN", {
      message: "Agent inboxes require Managed or Pro.",
    });
  }
  return {
    ...actor,
    secretVersion: actor.secretVersion,
  };
};

export const activeInbox = activeAgentInbox;

/** Counted across every team on the same bill. */
export const activeAgentKeyCount = async (
  organizationId: string,
  database: Pick<DatabaseTransaction, "select"> = db
) => {
  const [usage] = await database
    .select({ keys: count() })
    .from(agentCredential)
    .innerJoin(member, agentMembership)
    .where(
      and(
        inArray(
          agentCredential.organizationId,
          organizationsOnSameBill(database, organizationId)
        ),
        activeCredential
      )
    );
  return usage.keys;
};

/** Counted across every team on the same bill. */
export const agentInboxUsage = async (
  organizationId: string,
  database: Pick<DatabaseTransaction, "select"> = db
) => {
  const now = new Date();
  const [usage] = await database
    .select({
      active:
        sql<number>`count(*) filter (where ${activeInbox} and ${agentInbox.mailboxId} is not null)`.mapWith(
          Number
        ),
      created:
        sql<number>`count(*) filter (where ${gte(agentInbox.createdAt, new Date(now.getTime() - 86_400_000))})`.mapWith(
          Number
        ),
    })
    .from(agentInbox)
    .where(
      inArray(
        agentInbox.organizationId,
        organizationsOnSameBill(database, organizationId)
      )
    );
  return usage;
};

export const inboxCredential = and(
  eq(agentCredential.id, agentInbox.credentialId),
  eq(agentCredential.organizationId, agentInbox.organizationId)
);
export const connectedAgentMailbox = and(
  eq(mailbox.id, agentInbox.mailboxId),
  eq(mailbox.emailAddress, agentInbox.emailAddress),
  eq(mailbox.organizationId, agentInbox.organizationId),
  eq(mailbox.provider, "managed"),
  eq(mailbox.status, "connected")
);
export const agentInboxFields = {
  createdAt: agentInbox.createdAt,
  credentialId: agentInbox.credentialId,
  emailAddress: mailbox.emailAddress,
  expiresAt: agentInbox.expiresAt,
  mailboxId: mailbox.id,
  retiredAt: agentInbox.retiredAt,
};

export const ownedInboxQuery = (
  database: Pick<DatabaseTransaction, "select"> = db
) =>
  database
    .select({
      ...agentInboxFields,
      canSend: agentCredential.canSend,
      domainId: agentInbox.domainId,
      organizationId: agentCredential.organizationId,
      userId: agentCredential.userId,
    })
    .from(agentInbox)
    .innerJoin(agentCredential, inboxCredential)
    .innerJoin(member, agentMembership)
    .innerJoin(mailbox, connectedAgentMailbox)
    .innerJoin(
      mailboxGrant,
      and(
        eq(mailboxGrant.mailboxId, mailbox.id),
        eq(mailboxGrant.userId, agentCredential.userId),
        eq(mailboxGrant.memberId, member.id),
        eq(mailboxGrant.role, "manager")
      )
    )
    .innerJoin(
      mailboxOwnership,
      and(
        eq(mailboxOwnership.mailboxId, mailbox.id),
        eq(mailboxOwnership.memberId, member.id)
      )
    );

export const getActiveAgentInbox = async (input: {
  secretVersion: string;
  credentialId: string;
  mailboxId: string;
}) => {
  const rows = await ownedInboxQuery()
    .where(
      and(
        activeInbox,
        eq(agentCredential.id, input.credentialId),
        eq(agentSecretVersion, input.secretVersion),
        eq(mailbox.id, input.mailboxId),
        activeCredential
      )
    )
    .limit(1);
  return rows.at(0) ?? null;
};
