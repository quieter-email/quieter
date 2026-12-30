import { ORPCError } from "@orpc/server";
import type { db, DatabaseTransaction } from "@quieter/database/client";
import {
  aiCreditReservation,
  billingCreditUsageEvent,
  mailbox,
  mailHistoryRun,
} from "@quieter/database/schema";
import { and, eq, gt, sql } from "drizzle-orm";

import type { AiBillingContext } from "./ai-reservation.ts";
import { assertBillingMoney } from "./budget.ts";

type TeamContext = Extract<AiBillingContext, { kind: "team" }>;

export const MAIL_HISTORY_LIMIT_MESSAGE =
  "Older mail is paused because the approved maximum or available balance has been reached.";

export const lockMailHistoryRun = async (
  tx: DatabaseTransaction,
  context: TeamContext,
  runId: string
) => {
  if (!context.mailHistoryLeaseToken) {
    throw new ORPCError("CONFLICT");
  }
  const [run] = await tx
    .select({
      billingUserId: mailHistoryRun.billingUserId,
      mailboxId: mailHistoryRun.mailboxId,
      maxMicroCents: mailHistoryRun.maxMicroCents,
      maxTopUpMicroCents: mailHistoryRun.maxTopUpMicroCents,
      periodStart: mailHistoryRun.periodStart,
      userId: mailHistoryRun.userId,
    })
    .from(mailHistoryRun)
    .innerJoin(mailbox, eq(mailbox.id, mailHistoryRun.mailboxId))
    .where(
      and(
        eq(mailHistoryRun.id, runId),
        eq(mailHistoryRun.state, "running"),
        eq(mailHistoryRun.leaseToken, context.mailHistoryLeaseToken),
        gt(
          mailHistoryRun.leaseExpiresAt,
          sql`timezone('UTC',clock_timestamp())`
        ),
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
  return { added: run.maxTopUpMicroCents ?? 0, max: run.maxMicroCents };
};

export const readMailHistoryUsage = async (
  client: Pick<typeof db, "select">,
  context: TeamContext,
  runId?: string
) => {
  if (runId === undefined || context.mailboxId === undefined) {
    return { added: 0, addedSpent: 0, held: 0, spent: 0 };
  }
  const reservation = aiCreditReservation;
  const event = billingCreditUsageEvent;
  const [usage] = await client
    .select({
      added:
        sql`coalesce(sum(case when ${reservation.status} = 'reserved' then (${reservation.account}->>'topUpReservedMicroCents')::bigint else ${event.topUpCostMicroCents} end), 0)`.mapWith(
          Number
        ),
      addedSpent: sql`coalesce(sum(${event.topUpCostMicroCents}),0)`.mapWith(
        Number
      ),
      held: sql`coalesce(sum(${reservation.reservedCostMicroCents}) filter (where ${reservation.status} = 'reserved'), 0)`.mapWith(
        Number
      ),
      spent: sql`coalesce(sum(${event.chargeableCostMicroCents}), 0)`.mapWith(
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
        eq(reservation.organizationId, context.organizationId),
        eq(reservation.mailboxId, context.mailboxId),
        eq(reservation.mailHistoryRunId, runId)
      )
    );
  if (usage === undefined) {
    throw new Error("Older mail usage is unavailable.");
  }
  assertBillingMoney(usage.held, usage.spent, usage.added);
  return usage;
};
