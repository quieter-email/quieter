import { getBillingBudget } from "@quieter/billing/budget";
import { scheduleAccountDeadline } from "@quieter/billing/deadlines";
import { getAccountBillingEntitlement } from "@quieter/billing/entitlements";
import type { BillingAccount } from "@quieter/billing/entitlements";
import {
  getIncomingMailBudget,
  getUnpaidIncomingMailState,
  isIncomingMailLow,
} from "@quieter/billing/incoming-mail";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import { inboundMailPause, unpaidIncomingMail } from "@quieter/database/schema";
import { and, eq } from "drizzle-orm";

import {
  getUnfundedTeamId,
  listReceivingTeams,
  lockBill,
  notifyBill,
  rerouteTeams,
} from "./bill-teams";
import type { ReceivingTeam } from "./bill-teams";

/** Less than a cent left counts as no credits. */
const EMPTY_MICRO_CENTS = 1_000_000;
/** The provider confirms a renewal some time after the period ends. */
const RENEWAL_CHECK_MS = 10 * 60_000;

type Target = "low" | "ok" | "stopped";

const getTarget = async (
  account: BillingAccount,
  organizationId: string,
  incoming: Awaited<ReturnType<typeof getIncomingMailBudget>>,
  transaction: DatabaseTransaction
): Promise<Target> => {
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

/** Without a plan, a stop stays until the next plan or payer. */
const keepStop = (team: ReceivingTeam, target: Target): Target =>
  team.pausedAt !== null && !team.isForPreviousPayer ? "stopped" : target;

/**
 * Brings a payer's teams in line with what incoming mail may still cost: warn,
 * stop, or start again. Returns when to look again.
 */
export const updateIncomingMailState = async (subjectId: string, now: Date) => {
  // Throws while the plan cannot be confirmed, so an outage changes nothing.
  const { account, hasUnlimitedAccess } =
    getUnfundedTeamId(subjectId) === null
      ? await getAccountBillingEntitlement(subjectId)
      : { account: null, hasUnlimitedAccess: false };
  const hasPlan = account !== null || hasUnlimitedAccess;
  return await db.transaction(async (transaction) => {
    await lockBill(transaction, subjectId);
    const teams = await listReceivingTeams(subjectId, "usage", transaction);
    if (hasPlan) {
      await transaction
        .delete(unpaidIncomingMail)
        .where(eq(unpaidIncomingMail.subjectId, subjectId));
    }
    const incoming =
      account === null
        ? null
        : await getIncomingMailBudget(account, transaction);
    const unpaid = hasPlan
      ? "ok"
      : await getUnpaidIncomingMailState(subjectId, transaction);
    const rerouted: string[] = [];
    let hasNews = false;
    let isWaiting = false;
    for (const team of teams) {
      let target: Target = hasPlan ? "ok" : keepStop(team, unpaid);
      if (account !== null && incoming !== null) {
        // oxlint-disable-next-line no-await-in-loop -- One transaction runs one query at a time.
        target = await getTarget(account, team.id, incoming, transaction);
      }
      const hasNotice = team.noticeSentAt !== null;
      const isStopped = team.pausedAt !== null;
      const isThisPause = and(
        eq(inboundMailPause.organizationId, team.id),
        eq(inboundMailPause.reason, "usage")
      );
      if (isStopped !== (target === "stopped")) {
        rerouted.push(team.id);
      }
      if (target === "ok") {
        if (hasNotice) {
          // oxlint-disable-next-line no-await-in-loop -- One transaction runs one query at a time.
          await transaction.delete(inboundMailPause).where(isThisPause);
        }
        continue;
      }
      isWaiting = true;
      const pausedAt = target === "stopped" ? (team.pausedAt ?? now) : null;
      hasNews ||= !hasNotice || (target === "stopped" && !isStopped);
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
    await rerouteTeams(rerouted, transaction);
    if (hasNews) {
      await scheduleAccountDeadline(transaction, {
        dueAt: now,
        kind: "incomingMailNotice",
        subjectId,
      });
    }
    if (!isWaiting || account === null) {
      // Without a plan, the next plan or payer sets the date.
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
export const sendIncomingMailNotice = async (subjectId: string) => {
  const teams = await listReceivingTeams(subjectId, "usage", db);
  const stopped = teams.filter(({ pausedAt }) => pausedAt !== null);
  const told =
    stopped.length > 0
      ? stopped
      : teams.filter(({ noticeSentAt }) => noticeSentAt !== null);
  if (told.length > 0) {
    await notifyBill(subjectId, {
      reason: "usage",
      stopsAt: stopped.length > 0 ? null : "soon",
      teamNames: told.map(({ name }) => name),
    });
  }
  return null;
};
