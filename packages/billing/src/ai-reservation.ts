import { ORPCError } from "@orpc/server";
import type { DatabaseTransaction } from "@quieter/database/client";
import { db } from "@quieter/database/client";
import { retryIdempotentDatabaseQuery } from "@quieter/database/retry";
import { aiCreditReservation, mailbox, user } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { reportError } from "@quieter/observability";
import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";

import { AiCreditAdmissionBusyError } from "./ai-credit-errors.ts";
import {
  AI_COST_RECOVERY_BASIS_POINTS,
  getAiUsageCostMicroCents,
  getReservedAiCostMicroCents,
} from "./ai-pricing.ts";
import { assertBillingMoney, getBillingBudget } from "./budget.ts";
import { lockBillingAccount, recordBillingCreditUsage } from "./credits.ts";
import type { BillingUsageKind } from "./credits.ts";
import { hasUserBillingFeature } from "./entitlements.ts";
import type { BillingAccount } from "./entitlements.ts";
import {
  lockMailHistoryRun,
  MAIL_HISTORY_LIMIT_MESSAGE,
  readMailHistoryUsage,
} from "./mail-history-budget.ts";
import { isPersonalGmailUsage } from "./personal-gmail.ts";

export {
  readMailHistoryUsage,
  MAIL_HISTORY_LIMIT_MESSAGE,
} from "./mail-history-budget.ts";

export type AiBillingContext =
  | { kind: "development" }
  | {
      kind: "team";
      account: BillingAccount | null;
      actorUserId?: string;
      admittedAt: Date;
      groupId: string;
      includedOnly?: boolean;
      mailboxId?: string;
      mailHistoryLeaseToken?: string;
      mailHistoryRunId?: string;
      mailStarter?: boolean;
      organizationId: string;
      strictAiPrivacy?: boolean;
      usageKind: BillingUsageKind;
    };

export const getStrictAiPrivacy = async (userId: string): Promise<boolean> => {
  const [account] = await db
    .select({ strictAiPrivacy: user.strictAiPrivacy })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  if (account === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Account not found." });
  }
  return account.strictAiPrivacy ?? false;
};

export const createMailboxAiBillingContext = async (input: {
  chatPreparation?: boolean;
  externalId: string;
  includedOnly?: boolean;
  mailboxId: string;
  mailHistoryLeaseToken?: string;
  mailHistoryRunId?: string;
  mailStarter?: boolean;
  subscriptionSource?: "stored";
  usageKind: BillingUsageKind;
  userId: string;
}): Promise<Extract<AiBillingContext, { kind: "team" }>> => {
  const [row] = await db
    .select({
      organizationId: mailbox.organizationId,
      strictAiPrivacy: user.strictAiPrivacy,
    })
    .from(mailbox)
    .innerJoin(user, eq(user.id, input.userId))
    .where(eq(mailbox.id, input.mailboxId))
    .limit(1);
  if (row === undefined) {
    throw new ORPCError("FORBIDDEN", {
      message: "This mailbox is no longer available.",
    });
  }
  if (row.organizationId === null) {
    throw new ORPCError("FORBIDDEN", {
      message: "Move this mailbox to a team to use AI features.",
    });
  }
  const entitlement = await hasUserBillingFeature({
    feature: "aiChat",
    organizationId: row.organizationId,
    subscriptionSource: input.subscriptionSource,
    userId: input.userId,
  });
  if (
    !entitlement.hasAccess ||
    (!entitlement.hasUnlimitedAccess && entitlement.account === null)
  ) {
    throw new ORPCError("FORBIDDEN", {
      message: "AI features require available usage balance.",
    });
  }
  return {
    account: entitlement.hasUnlimitedAccess ? null : entitlement.account,
    actorUserId: input.userId,
    admittedAt: new Date(),
    groupId: input.externalId,
    includedOnly: input.includedOnly,
    kind: "team",
    mailHistoryLeaseToken: input.mailHistoryLeaseToken,
    mailHistoryRunId: input.mailHistoryRunId,
    mailStarter: input.mailStarter,
    mailboxId: input.chatPreparation === true ? undefined : input.mailboxId,
    organizationId: row.organizationId,
    strictAiPrivacy: row.strictAiPrivacy ?? false,
    usageKind: input.usageKind,
  };
};

const generationLookupDelayMs = 60_000;
// Unpriced background calls must leave capacity for live mail. Quieter
// absorbs any provider cost beyond this hold.
const historyOpenHoldMicroCents = 1_000_000;

/** After this long, a request without an answer no longer blocks new ones. */
const STALE_RESERVATION_MS = 15 * 60_000;
/**
 * Held for one request without a known maximum. It pays its real cost either
 * way, so a lost answer cannot lock everything the customer added.
 */
const MAX_OPEN_HOLD_MICRO_CENTS = 1_000_000_000;

const tryReserveAiCreditUsage = async (
  context: AiBillingContext,
  maximumCostUsd?: number
) => {
  const maximumCostMicroCents =
    maximumCostUsd === undefined
      ? undefined
      : getAiUsageCostMicroCents(maximumCostUsd);
  if (maximumCostMicroCents !== undefined) {
    assertBillingMoney(maximumCostMicroCents);
  }
  if (context.kind === "development") {
    if (serverEnv.QUIETER_DEPLOYMENT_ENV !== "local") {
      throw new Error(
        "Development AI billing is available only in local execution."
      );
    }
    return null;
  }
  // A tool call can fetch more mail after the user has opted out mid-run.
  if (
    context.actorUserId !== undefined &&
    context.strictAiPrivacy !== true &&
    (await getStrictAiPrivacy(context.actorUserId))
  ) {
    throw new ORPCError("CONFLICT", {
      message: "Your AI privacy settings changed. Please try again.",
    });
  }
  const { account, mailHistoryRunId, mailStarter = false, usageKind } = context;
  const mailboxId =
    usageKind === "searchPreparation" ||
    usageKind === "autoLabel" ||
    usageKind === "importance"
      ? context.mailboxId
      : undefined;
  if (
    (mailStarter &&
      (usageKind !== "searchPreparation" || mailHistoryRunId !== undefined)) ||
    ((mailStarter || mailHistoryRunId !== undefined) && mailboxId === undefined)
  ) {
    throw new Error("Invalid older mail billing request.");
  }
  return await db.transaction(async (tx) => {
    if (account === null || mailStarter) {
      if (mailHistoryRunId !== undefined) {
        await lockMailHistoryRun(tx, context, mailHistoryRunId);
      }
      const id = mailStarter
        ? `mail-starter:${crypto.randomUUID()}`
        : crypto.randomUUID();
      await tx.insert(aiCreditReservation).values({
        account: null,
        createdAt: context.admittedAt,
        groupId: context.groupId,
        id,
        mailHistoryRunId,
        mailboxId,
        organizationId: context.organizationId,
        reservedCostMicroCents: 0,
        status: "settled",
        strictAiPrivacy: context.strictAiPrivacy,
        usageKind,
      });
      return id;
    }
    await lockBillingAccount(account, tx, { admission: true });
    const budget = await getBillingBudget(account, tx);
    let authorizedCostMicroCents =
      context.includedOnly === true
        ? budget.includedRemainingMicroCents
        : budget.authorizedCostMicroCents;
    if (mailHistoryRunId !== undefined) {
      const maximum = await lockMailHistoryRun(tx, context, mailHistoryRunId);
      if (usageKind === "importance" || usageKind === "autoLabel") {
        const [paid] = await tx
          .select({ id: aiCreditReservation.id })
          .from(aiCreditReservation)
          .where(
            and(
              eq(aiCreditReservation.mailHistoryRunId, mailHistoryRunId),
              eq(aiCreditReservation.usageKind, usageKind),
              eq(aiCreditReservation.groupId, context.groupId),
              eq(aiCreditReservation.status, "settled")
            )
          )
          .limit(1);
        if (paid !== undefined) {
          // A retry after settlement but before saving the decision is on us.
          const id = crypto.randomUUID();
          await tx.insert(aiCreditReservation).values({
            account: null,
            createdAt: context.admittedAt,
            groupId: context.groupId,
            id,
            mailHistoryRunId,
            mailboxId,
            organizationId: context.organizationId,
            reservedCostMicroCents: 0,
            status: "settled",
            strictAiPrivacy: context.strictAiPrivacy,
            usageKind,
          });
          return id;
        }
      }
      const usage = await readMailHistoryUsage(tx, context, mailHistoryRunId);
      if (usage.spent >= maximum.max) {
        throw new ORPCError("FORBIDDEN", {
          message: MAIL_HISTORY_LIMIT_MESSAGE,
        });
      }
      authorizedCostMicroCents = Math.max(
        0,
        Math.min(
          authorizedCostMicroCents,
          budget.includedRemainingMicroCents +
            Math.max(0, maximum.added - usage.added),
          maximumCostMicroCents ?? historyOpenHoldMicroCents,
          maximum.max - usage.spent - usage.held
        )
      );
    }
    const [openReservation] = await tx
      .select({
        createdAt: aiCreditReservation.createdAt,
        id: aiCreditReservation.id,
      })
      .from(aiCreditReservation)
      .where(
        and(
          account.scope === "account" &&
            account.billingOwnerUserId !== undefined
            ? eq(aiCreditReservation.billingUserId, account.billingOwnerUserId)
            : eq(aiCreditReservation.organizationId, account.organizationId),
          eq(aiCreditReservation.status, "reserved"),
          mailHistoryRunId === undefined && authorizedCostMicroCents !== 0
            ? isNull(aiCreditReservation.mailHistoryRunId)
            : undefined,
          gte(aiCreditReservation.createdAt, account.currentPeriodStart),
          lt(aiCreditReservation.createdAt, account.currentPeriodEnd)
        )
      )
      .orderBy(desc(aiCreditReservation.createdAt))
      .limit(1);
    if (
      openReservation !== undefined &&
      ((maximumCostMicroCents === undefined &&
        Date.now() - openReservation.createdAt.getTime() <=
          STALE_RESERVATION_MS) ||
        authorizedCostMicroCents === 0)
    ) {
      return openReservation;
    }
    if (authorizedCostMicroCents === 0) {
      if (mailHistoryRunId !== undefined) {
        throw new ORPCError("FORBIDDEN", {
          message: MAIL_HISTORY_LIMIT_MESSAGE,
        });
      }
      throw new ORPCError("FORBIDDEN", {
        message:
          context.includedOnly === true
            ? "Search requires available included AI balance."
            : "AI features require available usage balance.",
      });
    }
    if (
      maximumCostMicroCents !== undefined &&
      maximumCostMicroCents > authorizedCostMicroCents &&
      openReservation !== undefined
    ) {
      return openReservation;
    }
    const reservedCostMicroCents = Math.min(
      maximumCostMicroCents ?? MAX_OPEN_HOLD_MICRO_CENTS,
      authorizedCostMicroCents
    );
    const id = crypto.randomUUID();
    await tx.insert(aiCreditReservation).values({
      account: {
        ...account,
        aiCostRecoveryBasisPoints: AI_COST_RECOVERY_BASIS_POINTS,
        authorizedCostMicroCents:
          maximumCostMicroCents === undefined
            ? authorizedCostMicroCents
            : reservedCostMicroCents,
        currentPeriodEnd: account.currentPeriodEnd.toISOString(),
        currentPeriodStart: account.currentPeriodStart.toISOString(),
        // Fixed now: a team without added credits never spends them, and a limit
        // lowered while the request runs does not make it free.
        includedOnly:
          context.includedOnly === true || budget.isPlanOnly ? true : undefined,
        topUpReservedMicroCents: Math.max(
          0,
          reservedCostMicroCents - budget.includedRemainingMicroCents
        ),
      },
      billingUserId: account.billingOwnerUserId ?? null,
      createdAt: context.admittedAt,
      groupId: context.groupId,
      id,
      mailHistoryRunId,
      mailboxId,
      organizationId: account.organizationId,
      reservedCostMicroCents,
      status: "reserved",
      strictAiPrivacy: context.strictAiPrivacy,
      usageKind: context.usageKind,
    });
    return id;
  });
};

const withLockedAiReservation = async <T>(
  reservationId: string,
  action: (
    row: typeof aiCreditReservation.$inferSelect,
    tx: DatabaseTransaction
  ) => Promise<T>
) => {
  const [identity] = await db
    .select()
    .from(aiCreditReservation)
    .where(eq(aiCreditReservation.id, reservationId))
    .limit(1);
  if (identity === undefined) {
    throw new Error("The AI billing reservation is unavailable.");
  }
  return await db.transaction(async (tx) => {
    await lockBillingAccount(
      {
        billingOwnerUserId:
          identity.account?.billingOwnerUserId ??
          identity.billingUserId ??
          undefined,
        organizationId: identity.organizationId,
        scope: identity.account?.scope ?? "team",
      },
      tx
    );
    const [row] = await tx
      .select()
      .from(aiCreditReservation)
      .where(eq(aiCreditReservation.id, reservationId))
      .for("update");
    if (
      row === undefined ||
      (row.account?.billingOwnerUserId ?? row.billingUserId) !==
        (identity.account?.billingOwnerUserId ?? identity.billingUserId)
    ) {
      throw new Error("The AI billing reservation changed. Please try again.");
    }
    return await action(row, tx);
  });
};

export const recordAiCreditProviderGeneration = async (input: {
  reservationId: string | null;
  generationId: string | undefined;
}) => {
  if (input.reservationId === null || input.generationId === undefined) {
    return;
  }
  const { reservationId } = input;
  const [row] = await db
    .update(aiCreditReservation)
    .set({
      providerGenerationId: sql`coalesce(${aiCreditReservation.providerGenerationId}, ${input.generationId})`,
    })
    .where(eq(aiCreditReservation.id, reservationId))
    .returning({ id: aiCreditReservation.id });
  if (row === undefined) {
    throw new Error("The AI billing reservation is unavailable.");
  }
};

const generationCostSchema = z.object({
  data: z.union([
    z.object({
      finish_reason: z.string().trim().min(1),
      id: z.string(),
      total_cost: z.number().nonnegative(),
    }),
    // Interrupted streams can have metered usage without a model stop reason.
    z
      .object({
        created_at: z.iso.datetime({ offset: true }),
        finish_reason: z.null(),
        generation_time: z.number().positive(),
        id: z.string(),
        native_tokens_completion: z.number().int().positive(),
        streamed: z.literal(true),
        total_cost: z.number().positive(),
        usage: z.number().positive(),
      })
      .refine(
        (generation) =>
          generation.usage === generation.total_cost &&
          Date.parse(generation.created_at) +
            generation.generation_time +
            generationLookupDelayMs <
            Date.now()
      ),
  ]),
});

// Personal Gmail rows never bill anyone, so they are settled from the start.
// Recovering their cost only corrects the daily testing allowance.
const awaitsProviderCost = and(
  or(
    eq(aiCreditReservation.status, "reserved"),
    and(eq(aiCreditReservation.status, "settled"), isPersonalGmailUsage)
  ),
  isNull(aiCreditReservation.actualCostMicroCents)
);

const settleKnownAiCosts = async (input: {
  limit?: number;
  recovered: boolean;
  reservationId?: string;
}) => {
  const rows = await retryIdempotentDatabaseQuery(
    async () =>
      await db
        .select()
        .from(aiCreditReservation)
        .where(
          and(
            eq(aiCreditReservation.status, "reserved"),
            isNotNull(aiCreditReservation.actualCostMicroCents),
            input.reservationId === undefined
              ? undefined
              : eq(aiCreditReservation.id, input.reservationId)
          )
        )
        .orderBy(
          sql`${aiCreditReservation.lastReconciledAt} asc nulls first`,
          aiCreditReservation.id
        )
        .limit(input.limit ?? 100)
  );
  let settled = 0;
  for (const row of rows) {
    try {
      if (row.actualCostMicroCents === null) {
        throw new Error("The AI billing reservation is incomplete.");
      }
      if (row.account === null) {
        await withLockedAiReservation(row.id, async (current, tx) => {
          if (
            current.status === "reserved" &&
            current.actualCostMicroCents !== null
          ) {
            await tx
              .update(aiCreditReservation)
              .set({ status: "settled" })
              .where(
                and(
                  eq(aiCreditReservation.id, row.id),
                  eq(aiCreditReservation.status, "reserved"),
                  isNotNull(aiCreditReservation.actualCostMicroCents)
                )
              );
          }
        });
        settled += 1;
        continue;
      }
      const account: BillingAccount = {
        ...row.account,
        billingOwnerUserId:
          row.account.billingOwnerUserId ?? row.billingUserId ?? undefined,
        currentPeriodEnd: new Date(row.account.currentPeriodEnd),
        currentPeriodStart: new Date(row.account.currentPeriodStart),
      };
      const usage = {
        account,
        aiReservationId: row.id,
        category: "ai",
        costMicroCents: row.actualCostMicroCents,
        createdAt: row.createdAt,
        dedupeKey: `ai:reservation:${row.id}`,
        metadata: { usageKind: row.usageKind },
      } satisfies Parameters<typeof recordBillingCreditUsage>[0];
      if (input.recovered) {
        // Recovered usage must pass subscription eligibility in the reporting sync.
        await db.transaction(
          async (transaction) =>
            await recordBillingCreditUsage(usage, transaction)
        );
      } else {
        await recordBillingCreditUsage(usage);
      }
      settled += 1;
    } catch (error) {
      if (!input.recovered) {
        throw error;
      }
      await db
        .update(aiCreditReservation)
        .set({ lastReconciledAt: new Date() })
        .where(
          and(
            eq(aiCreditReservation.id, row.id),
            eq(aiCreditReservation.status, "reserved")
          )
        );
      reportError(error, { operation: "billing:settle-recovered-ai-usage" });
    }
  }
  return settled;
};

export const reconcileAiCreditReservations = async (
  input: { limit?: number; reservationId?: string } = {}
) => {
  const abandoned = and(
    input.reservationId === undefined
      ? undefined
      : eq(aiCreditReservation.id, input.reservationId),
    isNotNull(aiCreditReservation.mailHistoryRunId),
    eq(aiCreditReservation.status, "reserved"),
    isNull(aiCreditReservation.providerGenerationId),
    isNull(aiCreditReservation.actualCostMicroCents),
    lt(
      aiCreditReservation.createdAt,
      new Date(Date.now() - STALE_RESERVATION_MS)
    )
  );
  const stale = await db
    .select({ id: aiCreditReservation.id })
    .from(aiCreditReservation)
    .where(abandoned)
    .limit(input.limit ?? 100);
  for (const { id } of stale) {
    await withLockedAiReservation(id, async (_row, tx) => {
      await tx
        .update(aiCreditReservation)
        .set({ status: "released" })
        .where(and(eq(aiCreditReservation.id, id), abandoned));
    });
  }
  if (serverEnv.OPENROUTER_API_KEY || serverEnv.OPENROUTER_STRICT_API_KEY) {
    const unknown = await retryIdempotentDatabaseQuery(
      async () =>
        await db
          .select()
          .from(aiCreditReservation)
          .where(
            and(
              input.reservationId === undefined
                ? undefined
                : eq(aiCreditReservation.id, input.reservationId),
              awaitsProviderCost,
              isNotNull(aiCreditReservation.providerGenerationId),
              lt(
                aiCreditReservation.createdAt,
                new Date(Date.now() - generationLookupDelayMs)
              ),
              or(
                isNull(aiCreditReservation.lastReconciledAt),
                lt(
                  aiCreditReservation.lastReconciledAt,
                  new Date(Date.now() - 5 * 60_000)
                )
              )
            )
          )
          .orderBy(
            sql`${aiCreditReservation.lastReconciledAt} asc nulls first`,
            aiCreditReservation.id
          )
          .limit(input.limit ?? 100)
    );
    for (const row of unknown) {
      const apiKey =
        row.strictAiPrivacy === true
          ? serverEnv.OPENROUTER_STRICT_API_KEY
          : serverEnv.OPENROUTER_API_KEY;
      if (!apiKey || row.providerGenerationId === null) {
        continue;
      }
      try {
        const eligible = await withLockedAiReservation(
          row.id,
          async (current, tx) => {
            if (
              current.status !== row.status ||
              current.actualCostMicroCents !== null ||
              current.lastReconciledAt?.getTime() !==
                row.lastReconciledAt?.getTime()
            ) {
              return false;
            }
            await tx
              .update(aiCreditReservation)
              .set({ lastReconciledAt: sql`clock_timestamp()` })
              .where(eq(aiCreditReservation.id, row.id));
            return true;
          }
        );
        if (!eligible) {
          continue;
        }
        const url = new URL("https://openrouter.ai/api/v1/generation");
        url.searchParams.set("id", row.providerGenerationId);
        const response = await fetch(url, {
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(3000),
        });
        if (!response.ok) {
          continue;
        }
        const result = generationCostSchema.safeParse(await response.json());
        if (
          result.success &&
          result.data.data.id === row.providerGenerationId
        ) {
          const actualCostMicroCents = getReservedAiCostMicroCents(
            row.account,
            result.data.data.total_cost
          );
          assertBillingMoney(actualCostMicroCents);
          await withLockedAiReservation(row.id, async (_current, tx) => {
            await tx
              .update(aiCreditReservation)
              .set({
                actualCostMicroCents,
              })
              .where(
                and(eq(aiCreditReservation.id, row.id), awaitsProviderCost)
              );
          });
        }
      } catch (error) {
        reportError(error, { operation: "billing:reconcile-ai-generation" });
      }
    }
  }
  return await settleKnownAiCosts({ ...input, recovered: true });
};

export const reserveAiCreditUsage = async (
  context: AiBillingContext,
  maximumCostUsd?: number
) => {
  const attempt = await tryReserveAiCreditUsage(context, maximumCostUsd);
  if (attempt === null || typeof attempt === "string") {
    return attempt;
  }
  if (Date.now() - attempt.createdAt.getTime() <= generationLookupDelayMs) {
    throw new AiCreditAdmissionBusyError();
  }
  // Provider I/O must run outside the admission lock. Another worker may settle first.
  await reconcileAiCreditReservations({ reservationId: attempt.id });
  const retry = await tryReserveAiCreditUsage(context, maximumCostUsd);
  if (retry !== null && typeof retry !== "string") {
    throw new AiCreditAdmissionBusyError();
  }
  return retry;
};

export const settleAiCreditUsage = async (input: {
  billing: AiBillingContext;
  costUsd: number;
  reservationId: string | null;
}) => {
  if (input.reservationId === null) {
    return;
  }
  if (!Number.isFinite(input.costUsd) || input.costUsd < 0) {
    throw new Error("AI provider cost must be finite and nonnegative.");
  }
  const { reservationId } = input;
  if (
    input.billing.kind === "team" &&
    (input.billing.account === null || input.billing.mailStarter === true)
  ) {
    const actualCostMicroCents =
      input.costUsd === 0 ? 0 : getAiUsageCostMicroCents(input.costUsd);
    assertBillingMoney(actualCostMicroCents);
    const [row] = await db
      .update(aiCreditReservation)
      .set({
        actualCostMicroCents: sql`coalesce(${aiCreditReservation.actualCostMicroCents}, ${actualCostMicroCents})`,
      })
      .where(
        and(
          eq(aiCreditReservation.id, reservationId),
          isNull(aiCreditReservation.account),
          eq(aiCreditReservation.status, "settled")
        )
      )
      .returning({ id: aiCreditReservation.id });
    if (row !== undefined) {
      return;
    }
  }
  const hasBillingAccount = await withLockedAiReservation(
    reservationId,
    async (row, tx) => {
      if (row.status === "released") {
        throw new Error("The AI billing reservation is unavailable.");
      }
      const actualCostMicroCents = getReservedAiCostMicroCents(
        row.account,
        input.costUsd
      );
      assertBillingMoney(actualCostMicroCents);
      await tx
        .update(aiCreditReservation)
        .set({
          actualCostMicroCents,
          status: row.account === null ? "settled" : row.status,
        })
        .where(
          and(
            eq(aiCreditReservation.id, reservationId),
            eq(aiCreditReservation.status, row.status),
            isNull(aiCreditReservation.actualCostMicroCents)
          )
        );
      return row.account !== null;
    }
  );
  if (hasBillingAccount) {
    await settleKnownAiCosts({ recovered: false, reservationId });
  }
};

export const releaseAiCreditUsage = async (reservationId: string | null) => {
  if (reservationId === null) {
    return;
  }
  await withLockedAiReservation(reservationId, async (_row, tx) => {
    await tx
      .update(aiCreditReservation)
      .set({ status: "released" })
      .where(
        and(
          eq(aiCreditReservation.id, reservationId),
          or(
            eq(aiCreditReservation.status, "reserved"),
            and(
              eq(aiCreditReservation.status, "settled"),
              isNull(aiCreditReservation.account),
              isPersonalGmailUsage
            )
          ),
          isNull(aiCreditReservation.actualCostMicroCents)
        )
      );
  });
};

export const hasAiCreditReservationGroup = async (groupId: string) => {
  const [row] = await db
    .select({ id: aiCreditReservation.id })
    .from(aiCreditReservation)
    .where(
      inArray(
        aiCreditReservation.groupId,
        groupId
          .split(":")
          .map((_, index, parts) => parts.slice(0, index + 1).join(":"))
      )
    )
    .limit(1);
  return row !== undefined;
};
