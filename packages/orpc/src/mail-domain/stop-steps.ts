import { scheduleAccountDeadline } from "@quieter/billing/deadlines";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import { consumeRateLimit } from "@quieter/database/rate-limit";
import { inboundMailPause } from "@quieter/database/schema";
import { reportError } from "@quieter/observability";
import { and, eq, inArray } from "drizzle-orm";

import {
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

/**
 * A wrong setting or a provider fault can hit every bill at once. The rest
 * waits, and the alert lets a person look first.
 */
const BILLS_PER_HOUR = { notice: 50, stop: 20 } as const;

/** Reasons that stop mail after 30 days and two warnings. */
type StopReason = "plan" | "storage";
type Subject = {
  /** Asked again under the bill's lock, because emails take a while. */
  isStillTrue: (transaction: DatabaseTransaction) => Promise<boolean>;
  reason: StopReason;
  subjectId: string;
};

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
  if (
    noticeSentAt === null ||
    team.isForPreviousPayer ||
    // That one promised that mail keeps arriving.
    team.noticeOnly === true
  ) {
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
  { reason, subjectId }: Subject,
  now: Date,
  client: Pick<typeof db, "select"> = db
) => {
  const teams = await listReceivingTeams(subjectId, reason, client);
  return teams.flatMap((team) => getNextStep(team, now));
};

const isPauseOf = (teamIds: string[], reason: StopReason) =>
  and(
    inArray(inboundMailPause.organizationId, teamIds),
    eq(inboundMailPause.reason, reason)
  );

/** Removes notices and stops, and lets mail in again. Call it under the bill's lock. */
export const clearStops = async (
  transaction: DatabaseTransaction,
  { reason, subjectId }: Pick<Subject, "reason" | "subjectId">
) => {
  const teams = await listReceivingTeams(subjectId, reason, transaction);
  const told = teams.filter(({ noticeSentAt }) => noticeSentAt !== null);
  if (told.length === 0) {
    return;
  }
  await transaction.delete(inboundMailPause).where(
    isPauseOf(
      told.map(({ id }) => id),
      reason
    )
  );
  await rerouteTeams(
    told.filter(({ pausedAt }) => pausedAt !== null).map(({ id }) => id),
    transaction
  );
};

/**
 * Runs one kind of step for teams that share a date. The waiting time starts
 * once the email is out, so a failed email never shortens it.
 */
const takeStep = async (
  subject: Subject,
  kind: Step["kind"],
  steps: Step[],
  now: Date
) => {
  const { isStillTrue, reason, subjectId } = subject;
  const [first] = steps;
  if (first === undefined) {
    return;
  }
  if (kind !== "stop") {
    await notifyBill(subjectId, {
      reason,
      stopsAt: first.stopsAt,
      teamNames: steps.map(({ team }) => team.name),
    });
  }
  const told = new Set(steps.map(({ team }) => team.id));
  await db.transaction(async (transaction) => {
    await lockBill(transaction, subjectId);
    if (!(await isStillTrue(transaction))) {
      return;
    }
    const current = await listSteps(subject, now, transaction);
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
            reason,
          }))
        )
        .onConflictDoUpdate({
          set: { finalNoticeSentAt: null, noticeOnly: null, noticeSentAt: now },
          target: [inboundMailPause.organizationId, inboundMailPause.reason],
        });
      return;
    }
    await transaction
      .update(inboundMailPause)
      .set(kind === "stop" ? { pausedAt: now } : { finalNoticeSentAt: now })
      .where(isPauseOf(teamIds, reason));
    if (kind === "stop") {
      await rerouteTeams(teamIds, transaction);
      await scheduleAccountDeadline(transaction, {
        dueAt: now,
        kind: `${reason}Notice`,
        subjectId,
      });
    }
  });
};

/**
 * Takes the steps that are due for the teams of one bill: a warning, a final
 * warning, and the stop. Returns when the next one is due.
 */
export const runStopSteps = async (subject: Subject, now: Date) => {
  const steps = await listSteps(subject, now);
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
    const operation = `mail-domain:${subject.reason}:${limit}`;
    // oxlint-disable-next-line no-await-in-loop -- Each step depends on the limit that the last one used.
    const { allowed } = await consumeRateLimit({
      key: operation,
      limit: BILLS_PER_HOUR[limit],
      windowMs: HOUR_MS,
    });
    if (!allowed) {
      reportError(
        new Error(
          "Many bills would lose incoming mail within an hour. Check billing before raising the limit."
        ),
        { operation }
      );
      return new Date(now.getTime() + HOUR_MS);
    }
    // oxlint-disable-next-line no-await-in-loop -- Emails and stops of one bill keep their order.
    await takeStep(subject, kind, group, now);
  }
  const remaining = await listSteps(subject, now);
  const [next] = remaining
    .map(({ dueAt }) => dueAt)
    .toSorted((left, right) => left.getTime() - right.getTime());
  return next ?? null;
};

/** Tells the payer which teams no longer receive mail when the email goes out. */
export const sendStopNotice = async (subjectId: string, reason: StopReason) => {
  const teams = await listReceivingTeams(subjectId, reason, db);
  const stopped = teams.filter(({ pausedAt }) => pausedAt !== null);
  if (stopped.length > 0) {
    await notifyBill(subjectId, {
      reason,
      stopsAt: null,
      teamNames: stopped.map(({ name }) => name),
    });
  }
  return null;
};
