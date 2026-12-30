import { scheduleAccountDeadline } from "@quieter/billing/deadlines";
import {
  getAccountBillingEntitlement,
  getAccountSubscriptionRecord,
  getActiveOverride,
  getStoredAccountPlan,
} from "@quieter/billing/entitlements";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import { consumeRateLimit } from "@quieter/database/rate-limit";
import {
  billingAccountSettings,
  inboundMailPause,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { reportError } from "@quieter/observability";
import { and, eq, inArray } from "drizzle-orm";

import {
  getUnfundedTeamId,
  listReceivingTeams,
  lockBill,
  notifyBill,
  rerouteTeams,
} from "./bill-teams";
import type { ReceivingTeam } from "./bill-teams";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const GRACE_MS = 30 * DAY_MS;
const FINAL_NOTICE_AFTER_MS = 23 * DAY_MS;
const FINAL_NOTICE_LEAD_MS = 5 * DAY_MS;
/** The provider confirms a renewal some time after the period ends. */
const RENEWAL_CHECK_MS = HOUR_MS / 6;

/**
 * A wrong setting or a provider fault can make every plan look ended at once.
 * The rest waits, and the alert lets a person look first.
 */
const BILLS_PER_HOUR = { notice: 50, stop: 20 } as const;

type PlanState = { nextAt: Date | null; status: "ended" | "paid" | "unknown" };

const readStoredStatus = async (
  payerUserId: string,
  database: Pick<typeof db, "select"> = db
) => {
  const subscription = await getAccountSubscriptionRecord(payerUserId, {
    database,
    storedOnly: true,
  });
  return subscription?.status;
};

const readPlanState = async (
  subjectId: string,
  now: Date
): Promise<PlanState> => {
  if (getUnfundedTeamId(subjectId) !== null) {
    return { nextAt: null, status: "ended" };
  }
  const [closing] = await db
    .select({ deletionRequestedAt: billingAccountSettings.deletionRequestedAt })
    .from(billingAccountSettings)
    .where(eq(billingAccountSettings.userId, subjectId));
  if (closing !== undefined && closing.deletionRequestedAt !== null) {
    // Deleting the account removes its teams, unless the deletion fails.
    return { nextAt: new Date(now.getTime() + DAY_MS), status: "unknown" };
  }
  // Throws while the provider cannot confirm the plan, so an outage there never
  // counts as an ended plan.
  const { account, hasUnlimitedAccess } =
    await getAccountBillingEntitlement(subjectId);
  if (hasUnlimitedAccess) {
    const override = await getActiveOverride(subjectId);
    return { nextAt: override?.expiresAt ?? null, status: "paid" };
  }
  const nextCheck = now.getTime() + RENEWAL_CHECK_MS;
  if (account !== null) {
    return {
      nextAt: new Date(
        Math.max(
          account.currentPeriodEnd.getTime() + RENEWAL_CHECK_MS,
          nextCheck
        )
      ),
      status: "paid",
    };
  }
  const storedStatus = await readStoredStatus(subjectId);
  if (storedStatus === "active" || storedStatus === "trialing") {
    // The period ended and the renewal is not confirmed yet.
    return { nextAt: new Date(now.getTime() + HOUR_MS), status: "unknown" };
  }
  if (storedStatus === "past_due") {
    // The payment is still being retried. Its outcome sets an earlier date.
    return { nextAt: new Date(now.getTime() + DAY_MS), status: "unknown" };
  }
  return { nextAt: null, status: "ended" };
};

/** A plan can start or a payer can change while an email goes out. */
const isStillEnded = async (
  subjectId: string,
  transaction: DatabaseTransaction
) =>
  getUnfundedTeamId(subjectId) !== null ||
  ((await getStoredAccountPlan(subjectId, transaction)) === "free" &&
    !["active", "past_due", "trialing"].includes(
      (await readStoredStatus(subjectId, transaction)) ?? ""
    ));

const getStopDate = (noticeSentAt: Date, finalNoticeAt: Date) =>
  new Date(
    Math.max(
      noticeSentAt.getTime() + GRACE_MS,
      finalNoticeAt.getTime() + FINAL_NOTICE_LEAD_MS
    )
  );

type Step = {
  dueAt: Date;
  kind: "finalNotice" | "notice" | "stop";
  /** When mail stops if this step happens now. */
  stopsAt: Date;
  team: ReceivingTeam;
};

const getNextStep = (team: ReceivingTeam, now: Date): Step[] => {
  const { finalNoticeSentAt, noticeSentAt, pausedAt } = team;
  if (pausedAt !== null) {
    return [];
  }
  if (noticeSentAt === null || team.isForPreviousPayer) {
    return [
      {
        dueAt: now,
        kind: "notice",
        stopsAt: new Date(now.getTime() + GRACE_MS),
        team,
      },
    ];
  }
  if (finalNoticeSentAt === null) {
    return [
      {
        dueAt: new Date(noticeSentAt.getTime() + FINAL_NOTICE_AFTER_MS),
        kind: "finalNotice",
        stopsAt: getStopDate(noticeSentAt, now),
        team,
      },
    ];
  }
  const stopsAt = getStopDate(noticeSentAt, finalNoticeSentAt);
  return [{ dueAt: stopsAt, kind: "stop", stopsAt, team }];
};

const listSteps = async (
  subjectId: string,
  now: Date,
  client: Pick<typeof db, "select"> = db
) => {
  const teams = await listReceivingTeams(subjectId, "plan", client);
  return teams.flatMap((team) => getNextStep(team, now));
};

const isPlanPause = (teamIds: string[]) =>
  and(
    inArray(inboundMailPause.organizationId, teamIds),
    eq(inboundMailPause.reason, "plan")
  );

const resumeTeams = async (subjectId: string) =>
  await db.transaction(async (transaction) => {
    await lockBill(transaction, subjectId);
    if ((await getStoredAccountPlan(subjectId, transaction)) === "free") {
      return false;
    }
    const teams = await listReceivingTeams(subjectId, "plan", transaction);
    const told = teams.filter(({ noticeSentAt }) => noticeSentAt !== null);
    if (told.length > 0) {
      await transaction
        .delete(inboundMailPause)
        .where(isPlanPause(told.map(({ id }) => id)));
      await rerouteTeams(
        told.filter(({ pausedAt }) => pausedAt !== null).map(({ id }) => id),
        transaction
      );
    }
    return true;
  });

/**
 * Runs one kind of step for teams that share a date. The waiting time starts
 * once the email is out, so a failed email never shortens it.
 */
const takeStep = async (
  subjectId: string,
  kind: Step["kind"],
  steps: Step[],
  now: Date
) => {
  const [first] = steps;
  if (first === undefined) {
    return;
  }
  if (kind !== "stop") {
    await notifyBill(subjectId, {
      reason: "plan",
      stopsAt: first.stopsAt,
      teamNames: steps.map(({ team }) => team.name),
    });
  }
  const told = new Set(steps.map(({ team }) => team.id));
  await db.transaction(async (transaction) => {
    await lockBill(transaction, subjectId);
    if (!(await isStillEnded(subjectId, transaction))) {
      return;
    }
    const current = await listSteps(subjectId, now, transaction);
    const teamIds = current
      .filter(
        (step) =>
          step.kind === kind && step.dueAt <= now && told.has(step.team.id)
      )
      .map(({ team }) => team.id);
    if (teamIds.length === 0) {
      return;
    }
    if (kind === "notice") {
      await transaction
        .insert(inboundMailPause)
        .values(
          teamIds.map((organizationId) => ({
            noticeSentAt: now,
            organizationId,
            reason: "plan" as const,
          }))
        )
        .onConflictDoUpdate({
          set: { finalNoticeSentAt: null, noticeSentAt: now },
          target: [inboundMailPause.organizationId, inboundMailPause.reason],
        });
      return;
    }
    await transaction
      .update(inboundMailPause)
      .set(kind === "stop" ? { pausedAt: now } : { finalNoticeSentAt: now })
      .where(isPlanPause(teamIds));
    if (kind === "stop") {
      await rerouteTeams(teamIds, transaction);
      await scheduleAccountDeadline(transaction, {
        dueAt: now,
        kind: "planNotice",
        subjectId,
      });
    }
  });
};

/**
 * Warns twice and then stops incoming mail for the teams of a bill whose plan
 * ended, and starts it again with the next plan. Mail that already arrived stays
 * readable. Returns when to look again.
 */
export const updatePlanState = async (subjectId: string, now: Date) => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV === "local") {
    return null;
  }
  const { nextAt, status } = await readPlanState(subjectId, now);
  if (status === "unknown") {
    return nextAt;
  }
  if (status === "paid") {
    // A plan that ended a moment ago is looked at again right away.
    return (await resumeTeams(subjectId)) ? nextAt : now;
  }
  const steps = await listSteps(subjectId, now);
  const due = steps.filter(({ dueAt }) => dueAt <= now);
  // One email names one date, so teams that stop on other days get their own.
  const groups = Map.groupBy(
    due,
    ({ kind, stopsAt }) =>
      `${kind}:${kind === "stop" ? "" : stopsAt.toISOString().slice(0, 10)}`
  );
  for (const group of groups.values()) {
    const kind = group[0]?.kind ?? "notice";
    const limit = kind === "stop" ? "stop" : "notice";
    // oxlint-disable-next-line no-await-in-loop -- Each step depends on the limit that the last one used.
    const { allowed } = await consumeRateLimit({
      key: `mail-domain:ended-plans:${limit}`,
      limit: BILLS_PER_HOUR[limit],
      windowMs: HOUR_MS,
    });
    if (!allowed) {
      reportError(
        new Error(
          "Many plans ended within an hour. Check billing before raising the limit."
        ),
        { operation: `mail-domain:ended-plans:${limit}` }
      );
      return new Date(now.getTime() + HOUR_MS);
    }
    // oxlint-disable-next-line no-await-in-loop -- Emails and stops of one bill keep their order.
    await takeStep(subjectId, kind, group, now);
  }
  const remaining = await listSteps(subjectId, now);
  const [next] = remaining
    .map(({ dueAt }) => dueAt)
    .toSorted((left, right) => left.getTime() - right.getTime());
  return next ?? null;
};

/** Tells the payer which teams no longer receive mail when the email goes out. */
export const sendEndedPlanNotice = async (subjectId: string) => {
  const teams = await listReceivingTeams(subjectId, "plan", db);
  const stopped = teams.filter(({ pausedAt }) => pausedAt !== null);
  if (stopped.length > 0) {
    await notifyBill(subjectId, {
      reason: "plan",
      stopsAt: null,
      teamNames: stopped.map(({ name }) => name),
    });
  }
  return null;
};
