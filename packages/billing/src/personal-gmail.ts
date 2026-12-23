import { AsyncLocalStorage } from "node:async_hooks";

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { aiCreditReservation } from "@quieter/database/schema";
import { and, eq, gte, sql } from "drizzle-orm";

import { AiCreditAdmissionBusyError } from "./ai-credit-errors.ts";
import type { AiBillingContext } from "./ai-reservation.ts";
import { assertBillingMoney } from "./budget.ts";
import { lockBillingAccount } from "./credits.ts";

const personal = new AsyncLocalStorage<{ mailboxId: string; open: boolean }>();

// Only the trusted mailbox coordinator enters this scope, after owner admission.
export const withPersonalGmailBilling = async <T>(
  mailboxId: string,
  run: () => Promise<T>
): Promise<T> => {
  const scope = { mailboxId, open: true };
  try {
    return await personal.run(scope, run);
  } finally {
    scope.open = false;
  }
};

export const personalBillingMailbox = (mailboxId?: string) => {
  const scope = personal.getStore();
  if (scope && (!scope.open || scope.mailboxId !== mailboxId)) {
    throw new ORPCError("CONFLICT", {
      message: "Personal Gmail billing is unavailable for this request.",
    });
  }
  return scope?.mailboxId;
};

const prefix = "personal-gmail:";
const unknownPrefix = `${prefix}unknown:`;
export const isPersonalGmailUsage = sql`starts_with(${aiCreditReservation.id}, ${prefix})`;

// One dollar including overhead per team in a rolling day. A request without
// a verified ceiling holds the entire remainder until its cost is known, so
// only one can run at a time.
const dailyBudgetMicroCents = 100 * 1_000_000;
const maxUnresolvedUnknownRequests = 5;
// A hold older than this belongs to a crashed or interrupted request. It still
// counts in full, but waiting for it will not free the allowance.
const inFlight = sql`${aiCreditReservation.createdAt} > timezone('UTC', now()) - interval '15 minutes'`;
const unresolved = sql`${aiCreditReservation.actualCostMicroCents} is null`;
const unresolvedUnknown = sql`${unresolved} and starts_with(${aiCreditReservation.id}, ${unknownPrefix})`;

export const reservePersonalGmailUsage = async (
  context: Extract<AiBillingContext, { kind: "team" }>,
  maximumCostMicroCents: number | undefined
) =>
  await db.transaction(async (tx) => {
    const { organizationId } = context;
    await lockBillingAccount({ organizationId, scope: "team" }, tx, {
      admission: true,
    });
    const [usage] = await tx
      .select({
        cost: sql`coalesce(sum(coalesce(${aiCreditReservation.actualCostMicroCents}, ${aiCreditReservation.reservedCostMicroCents})), 0)`.mapWith(
          Number
        ),
        inFlightCost:
          sql`coalesce(sum(${aiCreditReservation.reservedCostMicroCents}) filter (where ${unresolved} and ${inFlight}), 0)`.mapWith(
            Number
          ),
        inFlightUnknown:
          sql`count(*) filter (where ${unresolvedUnknown} and ${inFlight})`.mapWith(
            Number
          ),
        unknown: sql`count(*) filter (where ${unresolvedUnknown})`.mapWith(
          Number
        ),
      })
      .from(aiCreditReservation)
      .where(
        and(
          eq(aiCreditReservation.organizationId, organizationId),
          eq(aiCreditReservation.status, "settled"),
          gte(
            aiCreditReservation.createdAt,
            sql`timezone('UTC', now()) - interval '24 hours'`
          ),
          isPersonalGmailUsage
        )
      );
    if (usage === undefined) {
      throw new Error("Personal Gmail usage is unavailable.");
    }
    assertBillingMoney(usage.cost, usage.inFlightCost, usage.unknown);
    const remaining = dailyBudgetMicroCents - usage.cost;
    const required = maximumCostMicroCents ?? 1;
    const abandonedUnknown = usage.unknown - usage.inFlightUnknown;
    if (
      required <= 0 ||
      required > remaining + usage.inFlightCost ||
      (maximumCostMicroCents === undefined &&
        abandonedUnknown >= maxUnresolvedUnknownRequests)
    ) {
      throw new ORPCError("FORBIDDEN", {
        message: "Personal Gmail testing has reached its daily AI limit.",
      });
    }
    if (
      required > remaining ||
      (maximumCostMicroCents === undefined && usage.inFlightUnknown > 0)
    ) {
      throw new AiCreditAdmissionBusyError();
    }
    const id =
      (maximumCostMicroCents === undefined ? unknownPrefix : prefix) +
      crypto.randomUUID();
    // Like unlimited-account requests these are already financially settled.
    // Unknown outcomes consume the full estimate, including after a crash.
    await tx.insert(aiCreditReservation).values({
      account: null,
      createdAt: sql`timezone('UTC', now())`,
      groupId: context.groupId,
      id,
      organizationId,
      reservedCostMicroCents: maximumCostMicroCents ?? remaining,
      status: "settled",
      strictAiPrivacy: context.strictAiPrivacy,
      usageKind: context.usageKind,
    });
    return id;
  });
