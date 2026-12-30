import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import {
  aiCreditReservation,
  billingCreditUsageEvent,
  mailbox,
  mailHistoryRun,
} from "@quieter/database/schema";
import { and, eq, gte, isNotNull, lt, or, sql } from "drizzle-orm";

import type { AiBillingContext } from "./ai-reservation.ts";
import { assertBillingMoney, getBillingBudget } from "./budget.ts";

type TeamContext = Extract<AiBillingContext, { kind: "team" }>;

export const MAIL_HISTORY_TEAM_LIMIT_MICRO_CENTS = 200_000_000;
export const MAIL_HISTORY_LIMIT_MESSAGE =
  "Older mail is paused because the spending limit or included balance has been reached.";

export const lockMailHistoryRun = async (
  tx: DatabaseTransaction,
  context: TeamContext,
  runId: string
) => {
  const [run] = await tx
    .select({
      billingUserId: mailHistoryRun.billingUserId,
      mailboxId: mailHistoryRun.mailboxId,
      maxMicroCents: mailHistoryRun.maxMicroCents,
      periodStart: mailHistoryRun.periodStart,
      userId: mailHistoryRun.userId,
    })
    .from(mailHistoryRun)
    .innerJoin(mailbox, eq(mailbox.id, mailHistoryRun.mailboxId))
    .where(
      and(
        eq(mailHistoryRun.id, runId),
        eq(mailHistoryRun.state, "running"),
        sql`${mailHistoryRun.features} ? ${context.usageKind === "searchPreparation" ? "search" : context.usageKind}`,
        eq(mailHistoryRun.organizationId, context.organizationId),
        eq(mailbox.organizationId, context.organizationId),
        eq(mailbox.status, "connected")
      )
    )
    .for("update", { of: mailHistoryRun });
  const { account, admittedAt } = context;
  if (
    run === undefined ||
    run.userId !== context.actorUserId ||
    run.mailboxId !== context.mailboxId ||
    run.billingUserId !== (account?.billingOwnerUserId ?? null) ||
    run.periodStart?.getTime() !== account?.currentPeriodStart.getTime() ||
    (account !== null &&
      (context.organizationId !== account.organizationId ||
        admittedAt < account.currentPeriodStart ||
        admittedAt >= account.currentPeriodEnd))
  ) {
    throw new ORPCError("CONFLICT", {
      message:
        "Older mail settings or billing changed. Review before continuing.",
    });
  }
  assertBillingMoney(run.maxMicroCents);
  return run.maxMicroCents;
};

export const readMailHistoryUsage = async (
  client: Pick<typeof db, "select">,
  context: TeamContext,
  runId?: string
) => {
  const { account, mailboxId, organizationId } = context;
  const reservation = aiCreditReservation;
  const event = billingCreditUsageEvent;
  const inPeriod =
    account === null
      ? sql`false`
      : and(
          gte(reservation.createdAt, account.currentPeriodStart),
          lt(reservation.createdAt, account.currentPeriodEnd)
        );
  const inRun =
    runId !== undefined && mailboxId !== undefined
      ? and(
          eq(reservation.mailboxId, mailboxId),
          eq(reservation.mailHistoryRunId, runId)
        )
      : sql`false`;
  const held = sql`case when ${reservation.status} = 'reserved' then ${reservation.reservedCostMicroCents} else 0 end`;
  const spent = sql`coalesce(${event.chargeableCostMicroCents}, 0)`;
  const [usage] = await client
    .select({
      held: sql`coalesce(sum(${held}) filter (where ${inRun}), 0)`.mapWith(
        Number
      ),
      spent: sql`coalesce(sum(${spent}) filter (where ${inRun}), 0)`.mapWith(
        Number
      ),
      team: sql`coalesce(sum(${held} + ${spent}) filter (where ${inPeriod}), 0)`.mapWith(
        Number
      ),
    })
    .from(reservation)
    .leftJoin(
      event,
      eq(event.dedupeKey, sql`'ai:reservation:' || ${reservation.id}`)
    )
    .where(
      and(
        eq(reservation.organizationId, organizationId),
        isNotNull(reservation.mailHistoryRunId),
        or(inRun, inPeriod)
      )
    );
  if (usage === undefined) {
    throw new Error("Older mail usage is unavailable.");
  }
  assertBillingMoney(usage.held, usage.spent, usage.team);
  return {
    heldMicroCents: usage.held,
    spentMicroCents: usage.spent,
    teamRemainingMicroCents: Math.max(
      0,
      MAIL_HISTORY_TEAM_LIMIT_MICRO_CENTS - usage.team
    ),
  };
};

export const getMailHistoryBudget = async (
  context: TeamContext,
  runId?: string
) => {
  const { account } = context;
  const [budget, usage] = await Promise.all([
    account === null ? null : getBillingBudget(account, db),
    readMailHistoryUsage(db, context, runId),
  ]);
  return {
    ...usage,
    remainingMicroCents: budget?.includedRemainingMicroCents ?? null,
  };
};
