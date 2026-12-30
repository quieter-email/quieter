import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import {
  activeAgentCredential,
  activeAgentInbox,
  agentCredentialMembership,
  agentMailbox,
} from "@quieter/database/mailbox-ownership";
import {
  consumeRateLimit,
  refundRateLimit,
} from "@quieter/database/rate-limit";
import {
  agentCredential,
  agentInbox,
  apikey,
  inboundMailPause,
  mailbox,
  mailDomain,
  member,
  organization,
  user,
} from "@quieter/database/schema";
import {
  and,
  count,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  ne,
  not,
  or,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import {
  getOrganizationBillingEntitlement,
  getOrganizationBillingOwnerId,
  getStoredAccountPlan,
} from "./entitlements.ts";
import { PLAN_LIMITS } from "./plans.ts";
import type { BillingPlan } from "./plans.ts";

type CapacityDatabase = Pick<typeof db, "select">;

const PLAN_RESOURCES = {
  agentInboxes: "agent inboxes",
  apiKeys: "API keys",
  customDomains: "custom domains",
  gmailAccounts: "Gmail accounts",
  hostedMailboxes: "mailboxes",
} as const;

export type PlanResource = keyof typeof PLAN_RESOURCES;

/** Teams an account pays for, plus one it is about to take over. */
type FundedTeams = { payerUserId: string } | { organizationId: string };

/** Teams on the same bill as one team, including the team itself. */
export const organizationsOnSameBill = (
  database: CapacityDatabase,
  organizationId: string
) => {
  const team = alias(organization, "billed_team");
  return database
    .select({ id: team.id })
    .from(team)
    .where(
      or(
        eq(team.id, organizationId),
        sql`${team.billingOwnerUserId} = (
          select ${organization.billingOwnerUserId} from ${organization}
          where ${organization.id} = ${organizationId}
        )`
      )
    );
};

const fundedOrganizationIds = (
  database: CapacityDatabase,
  payerUserId: string
) =>
  database
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.billingOwnerUserId, payerUserId));

const activeApiKey = sql`(${apikey.enabled} and (${apikey.expiresAt} is null or ${apikey.expiresAt} > now()))`;

const countPlanResource = async (
  database: CapacityDatabase,
  resource: PlanResource,
  scope: FundedTeams
) => {
  const inScope = (
    column:
      | typeof agentInbox.organizationId
      | typeof apikey.referenceId
      | typeof mailbox.organizationId
      | typeof mailDomain.organizationId
  ): SQL =>
    "organizationId" in scope
      ? eq(column, scope.organizationId)
      : inArray(column, fundedOrganizationIds(database, scope.payerUserId));
  const total = { count: count() };
  switch (resource) {
    case "agentInboxes": {
      const [row] = await database
        .select(total)
        .from(agentInbox)
        .where(
          and(
            inScope(agentInbox.organizationId),
            activeAgentInbox,
            isNotNull(agentInbox.mailboxId)
          )
        );
      return row.count;
    }
    case "apiKeys": {
      const [row] = await database
        .select(total)
        .from(apikey)
        .where(and(inScope(apikey.referenceId), activeApiKey));
      return row.count;
    }
    case "customDomains": {
      const [row] = await database
        .select(total)
        .from(mailDomain)
        .where(inScope(mailDomain.organizationId));
      return row.count;
    }
    case "gmailAccounts": {
      // Leaving or deleting a team keeps the mailbox but clears its team, so a
      // detached account still counts for the person who owns it.
      const [row] = await database
        .select(total)
        .from(mailbox)
        .where(
          and(
            eq(mailbox.provider, "gmail"),
            "payerUserId" in scope
              ? or(
                  inScope(mailbox.organizationId),
                  and(
                    isNull(mailbox.organizationId),
                    eq(mailbox.ownerUserId, scope.payerUserId)
                  )
                )
              : inScope(mailbox.organizationId)
          )
        );
      return row.count;
    }
    case "hostedMailboxes": {
      const [row] = await database
        .select(total)
        .from(mailbox)
        .where(
          and(
            inScope(mailbox.organizationId),
            eq(mailbox.provider, "managed"),
            not(agentMailbox)
          )
        );
      return row.count;
    }
    default: {
      return resource satisfies never;
    }
  }
};

/** Agent keys have their own limit, equal to the number of agent inboxes. */
export const countActiveAgentKeys = async (
  database: CapacityDatabase,
  isCounted: SQL
) => {
  const [row] = await database
    .select({ count: count() })
    .from(agentCredential)
    .innerJoin(member, agentCredentialMembership)
    .where(and(isCounted, activeAgentCredential));
  return row.count;
};

export type PlanCapacity = {
  payerUserId: string;
  plan: BillingPlan;
};

const planCapacityError = (resource: PlanResource, plan: BillingPlan) => {
  const limit = PLAN_LIMITS[plan][resource];
  const label = PLAN_RESOURCES[resource];
  return new ORPCError("FORBIDDEN", {
    message:
      limit === 0
        ? `This team needs Managed or Pro to add ${label}.`
        : `This plan includes ${limit} ${label} across all teams on the same bill. Remove one or upgrade the plan to add more.`,
  });
};

const noPayerError = () =>
  new ORPCError("FORBIDDEN", {
    message:
      "A team owner needs to take over billing in the team's settings first.",
  });

/** Fails early, before provider work. The locked check below stays authoritative. */
export const assertPlanHasRoom = async (
  organizationId: string,
  resource: PlanResource,
  database: CapacityDatabase
) => {
  // Reconciles an expired subscription with the billing provider.
  await getOrganizationBillingEntitlement({
    feature: "organizationMail",
    organizationId,
  });
  const payerUserId = await getOrganizationBillingOwnerId(
    organizationId,
    database
  );
  if (payerUserId === null) {
    throw noPayerError();
  }
  const plan = await getStoredAccountPlan(payerUserId, database);
  if (
    (await countPlanResource(database, resource, { payerUserId })) >=
    PLAN_LIMITS[plan][resource]
  ) {
    throw planCapacityError(resource, plan);
  }
};

export const assertApiKeyCanBeActivated = async (
  keyId: string,
  database: CapacityDatabase
) => {
  const [inactive] = await database
    .select({ organizationId: apikey.referenceId })
    .from(apikey)
    .where(and(eq(apikey.id, keyId), not(activeApiKey)));
  if (inactive !== undefined) {
    await assertPlanHasRoom(inactive.organizationId, "apiKeys", database);
  }
};

/** Locks the team's payer, if it has one, and then the team. */
export const lockTeamBill = async (
  transaction: DatabaseTransaction,
  organizationId: string
) => {
  const payerUserId = await getOrganizationBillingOwnerId(
    organizationId,
    transaction
  );
  if (payerUserId !== null) {
    await transaction
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, payerUserId))
      .for("update");
  }
  await transaction
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.id, organizationId))
    .for("update");
  if (
    (await getOrganizationBillingOwnerId(organizationId, transaction)) !==
    payerUserId
  ) {
    throw new ORPCError("CONFLICT", {
      message: "This team's billing changed. Try again.",
    });
  }
  return payerUserId;
};

/**
 * Serializes everything that adds resources on one bill. Lock order is payer,
 * then team, then any mailbox access lock, matching usage accounting.
 */
export const lockPlanCapacity = async (
  transaction: DatabaseTransaction,
  organizationId: string
): Promise<PlanCapacity> => {
  const payerUserId = await lockTeamBill(transaction, organizationId);
  if (payerUserId === null) {
    throw noPayerError();
  }
  return {
    payerUserId,
    plan: await getStoredAccountPlan(payerUserId, transaction),
  };
};

/**
 * Stored mail is measured in the background, which records teams over the limit.
 * Reading that record keeps a write from summing every message on the bill.
 */
export const assertHostedStorageRoom = async (
  organizationId: string,
  database: CapacityDatabase = db
) => {
  const [full] = await database
    .select({ organizationId: inboundMailPause.organizationId })
    .from(inboundMailPause)
    .innerJoin(
      organization,
      eq(organization.id, inboundMailPause.organizationId)
    )
    .where(
      and(
        eq(inboundMailPause.reason, "storage"),
        // A notice to the previous payer says nothing about this bill.
        or(
          isNull(organization.billingOwnerChangedAt),
          gte(inboundMailPause.noticeSentAt, organization.billingOwnerChangedAt)
        ),
        inArray(
          inboundMailPause.organizationId,
          organizationsOnSameBill(database, organizationId)
        )
      )
    )
    .limit(1);
  const payerUserId = await getOrganizationBillingOwnerId(
    organizationId,
    database
  );
  if (
    payerUserId === null ||
    (await getStoredAccountPlan(payerUserId, database)) === "free"
  ) {
    throw new ORPCError("FORBIDDEN", {
      message: "This team needs Managed or Pro to store more mail.",
    });
  }
  if (full !== undefined) {
    throw new ORPCError("FORBIDDEN", {
      message:
        "The teams on this bill are out of mail storage. Upgrade the plan or contact support.",
    });
  }
};

/** Call after `lockPlanCapacity` and before inserting the new row. */
export const assertPlanCapacity = async (
  transaction: CapacityDatabase,
  { payerUserId, plan }: PlanCapacity,
  resource: PlanResource
) => {
  if (
    (await countPlanResource(transaction, resource, { payerUserId })) >=
    PLAN_LIMITS[plan][resource]
  ) {
    throw planCapacityError(resource, plan);
  }
};

/**
 * Keys are created by the auth library outside our transaction, so parallel
 * requests can pass the early check together. This settles them one at a time.
 */
export const removeExcessApiKey = async (key: {
  id: string;
  referenceId: string;
}) => {
  const excess = await db.transaction(async (transaction) => {
    const { payerUserId, plan } = await lockPlanCapacity(
      transaction,
      key.referenceId
    );
    const used = await countPlanResource(transaction, "apiKeys", {
      payerUserId,
    });
    if (used <= PLAN_LIMITS[plan].apiKeys) {
      return null;
    }
    await transaction.delete(apikey).where(eq(apikey.id, key.id));
    return plan;
  });
  if (excess !== null) {
    throw planCapacityError("apiKeys", excess);
  }
};

/** Lets callers outside oRPC forward these messages in their own error type. */
export const readPlanError = (error: unknown) => {
  if (!(error instanceof ORPCError)) {
    return null;
  }
  const code = (
    [
      "BAD_REQUEST",
      "CONFLICT",
      "FORBIDDEN",
      "SERVICE_UNAVAILABLE",
      "TOO_MANY_REQUESTS",
    ] as const
  ).find((candidate) => candidate === error.code);
  return code === undefined ? null : { code, message: error.message };
};

const teamLimitError = (plan: BillingPlan) =>
  new ORPCError("FORBIDDEN", {
    message: `Your plan includes ${PLAN_LIMITS[plan].teams} teams. Delete a team or upgrade your plan to add another.`,
  });

const ownsTeam = (
  userId: typeof organization.billingOwnerUserId | string
) => sql`exists (
  select 1 from ${member}
  where ${member.organizationId} = ${organization.id}
    and ${member.userId} = ${userId}
    and 'owner' = any(string_to_array(${member.role}, ','))
)`;

/**
 * Counts teams an account pays for, plus teams it owns that nobody can pay for,
 * so losing the payer never produces a free team.
 */
const countAccountTeams = async (
  database: CapacityDatabase,
  userId: string,
  excludedOrganizationId = ""
) => {
  const [row] = await database
    .select({ count: count() })
    .from(organization)
    .where(
      and(
        ne(organization.id, excludedOrganizationId),
        or(
          eq(organization.billingOwnerUserId, userId),
          and(
            ownsTeam(userId),
            or(
              isNull(organization.billingOwnerUserId),
              not(ownsTeam(organization.billingOwnerUserId))
            )
          )
        )
      )
    );
  return row.count;
};

export const assertCanAddTeam = async (
  userId: string,
  database: CapacityDatabase
) => {
  const plan = await getStoredAccountPlan(userId, database);
  if ((await countAccountTeams(database, userId)) >= PLAN_LIMITS[plan].teams) {
    throw teamLimitError(plan);
  }
};

const takeOverError = (
  label: string,
  { added, limit, used }: { added: number; limit: number; used: number }
) =>
  new ORPCError("FORBIDDEN", {
    message: `This team uses ${added} ${label}. Your plan includes ${limit} and you already use ${used}. Upgrade your plan before taking over billing.`,
  });

/** Requires the new payer's user row to be locked. */
export const assertCanFundTeam = async (
  transaction: CapacityDatabase,
  input: { organizationId: string; userId: string }
) => {
  const plan = await getStoredAccountPlan(input.userId, transaction);
  const limits = PLAN_LIMITS[plan];
  if (
    (await countAccountTeams(
      transaction,
      input.userId,
      input.organizationId
    )) >= limits.teams
  ) {
    throw teamLimitError(plan);
  }
  for (const resource of [
    "agentInboxes",
    "apiKeys",
    "customDomains",
    "gmailAccounts",
    "hostedMailboxes",
  ] as const) {
    const added = await countPlanResource(transaction, resource, {
      organizationId: input.organizationId,
    });
    if (added === 0) {
      continue;
    }
    const used = await countPlanResource(transaction, resource, {
      payerUserId: input.userId,
    });
    if (used + added > limits[resource]) {
      throw takeOverError(PLAN_RESOURCES[resource], {
        added,
        limit: limits[resource],
        used,
      });
    }
  }
  const [added, used] = await Promise.all([
    countActiveAgentKeys(
      transaction,
      eq(agentCredential.organizationId, input.organizationId)
    ),
    countActiveAgentKeys(
      transaction,
      inArray(
        agentCredential.organizationId,
        fundedOrganizationIds(transaction, input.userId)
      )
    ),
  ]);
  if (added > 0 && used + added > limits.agentInboxes) {
    throw takeOverError("agent keys", {
      added,
      limit: limits.agentInboxes,
      used,
    });
  }
};

/** Whether a mailbox already uses one of this bill's Gmail slots. */
export const isGmailOnSameBill = async (
  database: CapacityDatabase,
  { payerUserId }: PlanCapacity,
  current: { organizationId: string | null; ownerUserId: string | null }
) => {
  if (current.organizationId === null) {
    return current.ownerUserId === payerUserId;
  }
  const [team] = await database
    .select({ payerUserId: organization.billingOwnerUserId })
    .from(organization)
    .where(eq(organization.id, current.organizationId))
    .limit(1);
  return team?.payerUserId === payerUserId;
};

/** Someone else's bill must not hold a person's unlimited detached accounts. */
export const assertDetachedGmailAllowance = async (
  database: CapacityDatabase,
  userId: string
) => {
  const [row] = await database
    .select({ count: count() })
    .from(mailbox)
    .where(
      and(
        eq(mailbox.provider, "gmail"),
        isNull(mailbox.organizationId),
        eq(mailbox.ownerUserId, userId)
      )
    );
  if (row.count >= PLAN_LIMITS.free.gmailAccounts) {
    throw new ORPCError("FORBIDDEN", {
      message:
        "Move or disconnect your Gmail accounts that are not in a team before connecting another.",
    });
  }
};

const DAY_MS = 86_400_000;

const getInvitationEmailKey = (payerUserId: string) =>
  `invitation-email:${payerUserId}`;

/**
 * Counted per bill rather than from invitation rows, which disappear with their
 * team. Every delivery attempt costs money, so resends count too.
 */
export const consumeInvitationEmail = async (
  organizationId: string,
  database: CapacityDatabase
) => {
  const payerUserId = await getOrganizationBillingOwnerId(
    organizationId,
    database
  );
  if (payerUserId === null) {
    throw noPayerError();
  }
  const plan = await getStoredAccountPlan(payerUserId, database);
  const limit = PLAN_LIMITS[plan].invitationEmailsPerDay;
  const result = await consumeRateLimit({
    key: getInvitationEmailKey(payerUserId),
    limit,
    windowMs: DAY_MS,
  });
  if (!result.allowed) {
    throw new ORPCError("TOO_MANY_REQUESTS", {
      message: `This plan can send ${limit} team invitations a day. Try again tomorrow.`,
    });
  }
};

/** For an invitation that was refused, so no email went out. */
export const refundInvitationEmail = async (organizationId: string) => {
  const payerUserId = await getOrganizationBillingOwnerId(organizationId, db);
  if (payerUserId !== null) {
    await refundRateLimit(getInvitationEmailKey(payerUserId));
  }
};
