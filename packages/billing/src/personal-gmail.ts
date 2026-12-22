import { AsyncLocalStorage } from "node:async_hooks";

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { aiCreditReservation } from "@quieter/database/schema";
import { and, eq, gte, sql } from "drizzle-orm";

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
// a verified ceiling holds the entire remainder until its cost is known.
const dailyBudgetMicroCents = 100 * 1_000_000;
const maxUnknownRequests = 5;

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
        unknown:
          sql`count(*) filter (where starts_with(${aiCreditReservation.id}, ${unknownPrefix}))`.mapWith(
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
    assertBillingMoney(usage.cost, usage.unknown);
    const remaining = dailyBudgetMicroCents - usage.cost;
    if (
      remaining <= 0 ||
      (maximumCostMicroCents === undefined
        ? usage.unknown >= maxUnknownRequests
        : maximumCostMicroCents <= 0 || maximumCostMicroCents > remaining)
    ) {
      throw new ORPCError("FORBIDDEN", {
        message: "Personal Gmail testing has reached its daily AI limit.",
      });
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
