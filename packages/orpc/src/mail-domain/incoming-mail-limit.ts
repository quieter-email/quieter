import {
  sendInboundMailNotice,
  UndeliverableAuthMailError,
} from "@quieter/auth/email";
import { getBillingBudget } from "@quieter/billing/budget";
import { scheduleAccountDeadline } from "@quieter/billing/deadlines";
import { getAccountBillingEntitlement } from "@quieter/billing/entitlements";
import type { BillingAccount } from "@quieter/billing/entitlements";
import {
  getIncomingMailBudget,
  isIncomingMailLow,
} from "@quieter/billing/incoming-mail";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import { activeMailDomainReceiptRoute } from "@quieter/database/mail-domain-state";
import { activeAgentInbox } from "@quieter/database/mailbox-ownership";
import {
  agentInbox,
  inboundMailPause,
  mailDomain,
  organization,
  user,
} from "@quieter/database/schema";
import { reportError } from "@quieter/observability";
import {
  and,
  asc,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  or,
} from "drizzle-orm";

import { requestMailDomainCleanup } from "./cleanup-queue";

/** Less than a cent left counts as no credits. */
const EMPTY_MICRO_CENTS = 1_000_000;
/** The provider confirms a renewal some time after the period ends. */
const RENEWAL_CHECK_MS = 10 * 60_000;
const DAY_MS = 86_400_000;

type Target = "low" | "ok" | "stopped";

const getTarget = async (
  account: BillingAccount | null,
  organizationId: string,
  incoming: Awaited<ReturnType<typeof getIncomingMailBudget>> | null,
  transaction: DatabaseTransaction
): Promise<Target> => {
  if (account === null || incoming === null) {
    return "ok";
  }
  if (incoming.allowanceRemainingMicroCents === 0) {
    if (incoming.limitRemainingMicroCents === 0) {
      return "stopped";
    }
    // Running requests only hold credits, so they must not stop paid mail.
    const budget = await getBillingBudget(
      { ...account, organizationId },
      transaction
    );
    if (
      budget.settledIncludedRemainingMicroCents +
        budget.settledTopUpRemainingMicroCents <
      EMPTY_MICRO_CENTS
    ) {
      return "stopped";
    }
  }
  return isIncomingMailLow(incoming) ? "low" : "ok";
};

/** Teams that receive mail, and teams that were told about a stop before. */
const listTeams = async (
  payerUserId: string,
  transaction: DatabaseTransaction
) =>
  await transaction
    .select({
      hasNotice: isNotNull(inboundMailPause.reason).mapWith(Boolean),
      id: organization.id,
      pausedAt: inboundMailPause.pausedAt,
    })
    .from(organization)
    .leftJoin(
      inboundMailPause,
      and(
        eq(inboundMailPause.organizationId, organization.id),
        eq(inboundMailPause.reason, "usage")
      )
    )
    .where(
      and(
        eq(organization.billingOwnerUserId, payerUserId),
        isNull(organization.billingDeletionRequestedAt),
        or(
          isNotNull(inboundMailPause.reason),
          exists(
            transaction
              .select({ id: mailDomain.id })
              .from(mailDomain)
              .where(
                and(
                  eq(mailDomain.organizationId, organization.id),
                  activeMailDomainReceiptRoute
                )
              )
          ),
          exists(
            transaction
              .select({ id: agentInbox.id })
              .from(agentInbox)
              .where(
                and(
                  eq(agentInbox.organizationId, organization.id),
                  activeAgentInbox,
                  isNotNull(agentInbox.mailboxId)
                )
              )
          )
        )
      )
    )
    .orderBy(asc(organization.id));

/**
 * Brings a payer's teams in line with what incoming mail may still cost: warn,
 * stop, or start again. Returns when to look again.
 */
export const updateIncomingMailState = async (
  payerUserId: string,
  now: Date
) => {
  // Throws while the plan cannot be confirmed, so an outage changes nothing.
  const entitlement = await getAccountBillingEntitlement(payerUserId);
  const { account } = entitlement;
  return await db.transaction(async (transaction) => {
    // Settlement takes the same lock, so the amounts stand still.
    await transaction
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, payerUserId))
      .for("no key update");
    const teams = await listTeams(payerUserId, transaction);
    if (account === null && !entitlement.hasUnlimitedAccess) {
      // Without a plan there is no allowance to go back to. A stop stays until
      // the next plan starts, which sets an earlier date than this one.
      return teams.some(({ hasNotice }) => hasNotice)
        ? new Date(now.getTime() + DAY_MS)
        : null;
    }
    const incoming =
      account === null
        ? null
        : await getIncomingMailBudget(account, transaction);
    const rerouted: string[] = [];
    let hasNews = false;
    let isWaiting = false;
    for (const team of teams) {
      // oxlint-disable-next-line no-await-in-loop -- One transaction runs one query at a time.
      const target = await getTarget(account, team.id, incoming, transaction);
      const isStopped = team.pausedAt !== null;
      const isThisPause = and(
        eq(inboundMailPause.organizationId, team.id),
        eq(inboundMailPause.reason, "usage")
      );
      if (isStopped !== (target === "stopped")) {
        rerouted.push(team.id);
      }
      if (target === "ok") {
        if (team.hasNotice) {
          // oxlint-disable-next-line no-await-in-loop -- One transaction runs one query at a time.
          await transaction.delete(inboundMailPause).where(isThisPause);
        }
        continue;
      }
      isWaiting = true;
      const pausedAt = target === "stopped" ? (team.pausedAt ?? now) : null;
      hasNews ||= !team.hasNotice || (target === "stopped" && !isStopped);
      // oxlint-disable-next-line no-await-in-loop -- One transaction runs one query at a time.
      await transaction
        .insert(inboundMailPause)
        .values({
          noticeSentAt: now,
          organizationId: team.id,
          pausedAt,
          reason: "usage",
        })
        .onConflictDoUpdate({
          set: { pausedAt },
          target: [inboundMailPause.organizationId, inboundMailPause.reason],
        });
    }
    if (rerouted.length > 0) {
      const domains = await transaction
        .select({ domain: mailDomain.domain })
        .from(mailDomain)
        .where(
          and(
            inArray(mailDomain.organizationId, rerouted),
            activeMailDomainReceiptRoute
          )
        )
        .orderBy(asc(mailDomain.domain));
      await requestMailDomainCleanup(
        domains.map(({ domain }) => domain),
        transaction
      );
    }
    if (hasNews) {
      await scheduleAccountDeadline(transaction, {
        dueAt: now,
        kind: "incomingMailNotice",
        subjectId: payerUserId,
      });
    }
    if (!isWaiting || account === null) {
      return null;
    }
    return new Date(
      Math.max(
        account.currentPeriodEnd.getTime(),
        now.getTime() + RENEWAL_CHECK_MS
      )
    );
  });
};

/** Tells the payer what is true when the email goes out. */
export const sendIncomingMailNotice = async (payerUserId: string) => {
  const teams = await db
    .select({
      email: user.email,
      name: organization.name,
      pausedAt: inboundMailPause.pausedAt,
    })
    .from(inboundMailPause)
    .innerJoin(
      organization,
      eq(organization.id, inboundMailPause.organizationId)
    )
    .innerJoin(user, eq(user.id, organization.billingOwnerUserId))
    .where(and(eq(user.id, payerUserId), eq(inboundMailPause.reason, "usage")))
    .orderBy(asc(organization.name));
  const stopped = teams.filter(({ pausedAt }) => pausedAt !== null);
  const told = stopped.length > 0 ? stopped : teams;
  const [first] = told;
  if (first === undefined) {
    return null;
  }
  try {
    await sendInboundMailNotice({
      email: first.email,
      reason: "usage",
      stopsAt: stopped.length > 0 ? null : "soon",
      teamNames: told.map(({ name }) => name),
    });
  } catch (error) {
    // Another attempt cannot reach this address either.
    if (!(error instanceof UndeliverableAuthMailError)) {
      throw error;
    }
    reportError(error, { operation: "mail-domain:incoming-mail-notice" });
  }
  return null;
};
