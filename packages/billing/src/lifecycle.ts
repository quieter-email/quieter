import { ORPCError } from "@orpc/server";
import type { models, Polar } from "@polar-sh/sdk/2026-04";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import { lockOrganizationMailboxAccess } from "@quieter/database/mailbox-access-lock";
import { blocksMailboxOwnerDeparture } from "@quieter/database/mailbox-ownership";
import {
  aiCreditReservation,
  billingAccountSettings,
  billingCreditUsageEvent,
  billingSubscription,
  billingTopUp,
  mailbox,
  member,
  organization,
  organizationMailSendIdempotency,
  organizationMailUsageEvent,
  user,
} from "@quieter/database/schema";
import { reportError } from "@quieter/observability";
import {
  and,
  asc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  ne,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import { getTopUpBalanceMicroCents } from "./budget.ts";
import { recoverBillingCheckout } from "./checkout-recovery.ts";
import { getBillingExternalIdentity } from "./polar-config.ts";
import { getPolarClient } from "./polar.ts";
import { syncBillingSubscription } from "./subscription-sync.ts";

const getUnresolvedFinancialWork = async (
  transaction: DatabaseTransaction,
  target: { organizationId: string } | { userId: string }
) => {
  const [reservation] = await transaction
    .select({ id: aiCreditReservation.id })
    .from(aiCreditReservation)
    .where(
      and(
        "organizationId" in target
          ? eq(aiCreditReservation.organizationId, target.organizationId)
          : eq(aiCreditReservation.billingUserId, target.userId),
        eq(aiCreditReservation.status, "reserved")
      )
    )
    .limit(1);
  if (reservation !== undefined) {
    return "Wait for pending AI work to finish before deleting. Then try again.";
  }
  const [send] = await transaction
    .select({ id: organizationMailSendIdempotency.id })
    .from(organizationMailSendIdempotency)
    .where(
      and(
        "organizationId" in target
          ? eq(
              organizationMailSendIdempotency.organizationId,
              target.organizationId
            )
          : eq(organizationMailSendIdempotency.billingUserId, target.userId),
        inArray(organizationMailSendIdempotency.status, [
          "pending",
          "prepared",
          "submitting",
          "accepted",
          "unknown",
        ])
      )
    )
    .limit(1);
  if (send !== undefined) {
    return "Wait for pending mail deliveries to be resolved before deleting. Then try again.";
  }
  const [event] = await transaction
    .select({ id: billingCreditUsageEvent.id })
    .from(billingCreditUsageEvent)
    .where(
      and(
        "organizationId" in target
          ? or(
              eq(billingCreditUsageEvent.organizationId, target.organizationId),
              eq(
                billingCreditUsageEvent.sourceOrganizationId,
                target.organizationId
              )
            )
          : eq(billingCreditUsageEvent.userId, target.userId),
        gt(billingCreditUsageEvent.billableCostMicroCents, 0),
        isNull(billingCreditUsageEvent.polarEventReportedAt)
      )
    )
    .limit(1);
  if (event !== undefined) {
    return "Outstanding usage charges must be reconciled before deleting. Please try again later or contact support.";
  }
  if ("organizationId" in target) {
    const [mailEvent] = await transaction
      .select({ id: organizationMailUsageEvent.id })
      .from(organizationMailUsageEvent)
      .where(
        and(
          eq(organizationMailUsageEvent.organizationId, target.organizationId),
          gt(organizationMailUsageEvent.billableCostMicroCents, 0),
          isNull(organizationMailUsageEvent.polarEventReportedAt),
          sql`not exists (select 1 from ${billingCreditUsageEvent}
            where ${billingCreditUsageEvent.dedupeKey} = 'mail:' || ${organizationMailUsageEvent.dedupeKey})`
        )
      )
      .limit(1);
    if (mailEvent !== undefined) {
      return "Outstanding mail charges must be reconciled before deleting. Please try again later or contact support.";
    }
  }
  return null;
};

/** Added credits above $10 are worth a refund. Smaller amounts are given up. */
const MAX_FORFEITED_CREDIT_MICRO_CENTS = 1_000_000_000;

const getUnresolvedTopUp = async (
  transaction: DatabaseTransaction,
  userId: string
) => {
  const [topUp] = await transaction
    .select({ status: billingTopUp.status })
    .from(billingTopUp)
    .where(
      and(
        eq(billingTopUp.userId, userId),
        or(
          eq(billingTopUp.status, "held"),
          and(eq(billingTopUp.kind, "auto"), eq(billingTopUp.status, "pending"))
        )
      )
    )
    .limit(1);
  if (topUp !== undefined) {
    return topUp.status === "held"
      ? "A credit purchase is still being reviewed. Contact support before deleting your account."
      : "An automatic top-up is still running. Try again in a few minutes.";
  }
  return (await getTopUpBalanceMicroCents(userId, transaction)) >
    MAX_FORFEITED_CREDIT_MICRO_CENTS
    ? "You still have more than $10 of added credits. Contact support for a refund before deleting your account."
    : null;
};

/**
 * "close" stops everything that could add to the bill, and can be undone.
 * "cleanup" confirms that the plan has ended, and cannot.
 */
type DeletionStep =
  | { closingAt: Date; step: "cleanup" | "close" }
  | { step: "check" };

const checkAccountDeletion = async (userId: string, input: DeletionStep) =>
  await db.transaction(async (transaction) => {
    const [payer] = await transaction
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, userId))
      .for("update");
    if (payer === undefined) {
      return null;
    }
    const [ownedMailbox] = await transaction
      .select({ id: mailbox.id })
      .from(mailbox)
      .leftJoin(organization, eq(organization.id, mailbox.organizationId))
      .where(
        and(
          eq(mailbox.provider, "managed"),
          blocksMailboxOwnerDeparture(userId),
          or(
            isNull(organization.billingOwnerUserId),
            ne(organization.billingOwnerUserId, userId)
          )
        )
      )
      .limit(1);
    if (ownedMailbox !== undefined) {
      return "Assign another owner to your team mailboxes and remove your owner access before deleting your account.";
    }
    const fundedTeams = await transaction
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.billingOwnerUserId, userId))
      .orderBy(asc(organization.id))
      .for("update");
    for (const team of fundedTeams) {
      const [otherMember] = await transaction
        .select({ id: member.id })
        .from(member)
        .where(
          and(eq(member.organizationId, team.id), ne(member.userId, userId))
        )
        .limit(1);
      if (otherMember !== undefined) {
        return "Transfer billing for shared teams to another owner before deleting your account.";
      }
    }
    const accountFailure = await getUnresolvedFinancialWork(transaction, {
      userId,
    });
    if (accountFailure !== null) {
      return accountFailure;
    }
    const topUpFailure = await getUnresolvedTopUp(transaction, userId);
    if (topUpFailure !== null) {
      return topUpFailure;
    }
    for (const team of fundedTeams) {
      const failure = await getUnresolvedFinancialWork(transaction, {
        organizationId: team.id,
      });
      if (failure !== null) {
        return failure;
      }
    }
    if (input.step === "check") {
      return null;
    }
    const [checkout] = await transaction
      .select({ id: billingAccountSettings.checkoutAttemptId })
      .from(billingAccountSettings)
      .where(
        and(
          eq(billingAccountSettings.userId, userId),
          isNotNull(billingAccountSettings.checkoutAttemptId)
        )
      )
      .limit(1);
    const [subscription] = await transaction
      .select({ id: billingSubscription.id })
      .from(billingSubscription)
      .where(
        and(
          eq(billingSubscription.userId, userId),
          notInArray(billingSubscription.status, ["canceled", "expired"])
        )
      )
      .limit(1);
    if (
      checkout !== undefined ||
      (input.step === "cleanup" && subscription !== undefined)
    ) {
      return "Your billing account changed. Check for an open checkout or subscription before deleting.";
    }
    const { closingAt } = input;
    await transaction
      .insert(billingAccountSettings)
      .values({
        deletionCleanupStartedAt: input.step === "cleanup" ? closingAt : null,
        deletionRequestedAt: closingAt,
        updatedAt: closingAt,
        userId,
      })
      .onConflictDoUpdate({
        set: {
          deletionCleanupStartedAt: sql`coalesce(${billingAccountSettings.deletionCleanupStartedAt}, excluded."deletionCleanupStartedAt")`,
          deletionRequestedAt: sql`coalesce(${billingAccountSettings.deletionRequestedAt}, excluded."deletionRequestedAt")`,
          updatedAt: closingAt,
        },
        target: billingAccountSettings.userId,
      });
    for (const team of fundedTeams) {
      await transaction
        .update(organization)
        .set({ billingDeletionRequestedAt: closingAt })
        .where(
          and(
            eq(organization.id, team.id),
            isNull(organization.billingDeletionRequestedAt)
          )
        );
    }
    return null;
  });

const isSubscriptionOpen = ({ status }: Pick<models.Subscription, "status">) =>
  status !== "canceled" && status !== "incomplete_expired";

/**
 * Finds subscriptions that can still charge the account. With `cancel` they end
 * right away. Without it they are only reported, so that people can be told.
 */
const closeProviderSubscriptions = async (
  userId: string,
  { cancel }: { cancel: boolean }
): Promise<{ blocker: string | null; endsPlan: boolean }> => {
  const subscriptions = await db
    .select({
      customerId: billingSubscription.providerCustomerId,
      subscriptionId: billingSubscription.providerSubscriptionId,
    })
    .from(billingSubscription)
    .where(eq(billingSubscription.userId, userId));
  const [settings] = await db
    .select({
      activatedAt: billingAccountSettings.activatedAt,
      checkoutId: billingAccountSettings.checkoutId,
    })
    .from(billingAccountSettings)
    .where(eq(billingAccountSettings.userId, userId));
  const usage = await db
    .selectDistinct({
      externalCustomerId: billingCreditUsageEvent.externalCustomerId,
    })
    .from(billingCreditUsageEvent)
    .where(
      and(
        eq(billingCreditUsageEvent.userId, userId),
        gt(billingCreditUsageEvent.billableCostMicroCents, 0)
      )
    );
  if (
    subscriptions.length === 0 &&
    (settings?.activatedAt === null || settings?.activatedAt === undefined) &&
    (settings?.checkoutId === null || settings?.checkoutId === undefined) &&
    usage.length === 0
  ) {
    return { blocker: null, endsPlan: false };
  }
  let endsPlan = false;
  try {
    const deadline = Date.now() + 15_000;
    const polar = await getPolarClient();
    const customers = new Set<string>();
    for (const subscription of subscriptions) {
      if (subscription.customerId !== null) {
        customers.add(subscription.customerId);
      }
      const remaining = (deadline - Date.now()) / 1000;
      if (remaining <= 0) {
        throw new Error("Account deletion billing confirmation timed out.");
      }
      let current = await polar.subscriptions.get(subscription.subscriptionId, {
        timeout: remaining,
      });
      customers.add(current.customer_id);
      if (
        current.customer_id !== subscription.customerId ||
        current.metadata.quieterUserId !== userId
      ) {
        throw new Error(
          "The subscription billing owner could not be verified."
        );
      }
      if (isSubscriptionOpen(current)) {
        endsPlan = true;
        if (!cancel) {
          continue;
        }
        current = await polar.subscriptions.revoke(
          subscription.subscriptionId,
          { timeout: remaining }
        );
      }
      const synchronized = await syncBillingSubscription(current);
      if (!synchronized.synced) {
        throw new Error("The canceled subscription could not be reconciled.");
      }
    }
    const externalCustomers = new Set([
      getBillingExternalIdentity("user", userId),
      ...usage.flatMap((event) =>
        event.externalCustomerId === null ? [] : [event.externalCustomerId]
      ),
    ]);
    const queries: Parameters<Polar["subscriptions"]["list"]>[0][] = [
      ...[...externalCustomers].map((externalCustomerId) => ({
        external_customer_id: externalCustomerId,
      })),
      ...[...customers].map((customerId) => ({ customer_id: customerId })),
    ];
    for (const query of queries) {
      let page = 1;
      while (true) {
        const remaining = (deadline - Date.now()) / 1000;
        if (remaining <= 0) {
          throw new Error("Account deletion billing confirmation timed out.");
        }
        const result = await polar.subscriptions.list(
          { ...query, limit: 100, page },
          { timeout: remaining }
        );
        for (const subscription of result.items.filter(isSubscriptionOpen)) {
          if (subscription.metadata.quieterUserId !== userId) {
            return {
              blocker:
                "Another subscription uses your billing account. Contact support before deleting your account.",
              endsPlan,
            };
          }
          endsPlan = true;
          if (cancel) {
            await polar.subscriptions.revoke(subscription.id, {
              timeout: remaining,
            });
          }
        }
        if (page >= result.pagination.max_page) {
          break;
        }
        page += 1;
      }
    }
    return { blocker: null, endsPlan };
  } catch (error) {
    reportError(error, { operation: "billing:confirm-account-deletion" });
    return {
      blocker:
        "We could not confirm your plan with the payment provider. Try again later or contact support before deleting your account.",
      endsPlan,
    };
  }
};

const getLocalDeletionBlocker = async (userId: string) => {
  const failure = await checkAccountDeletion(userId, { step: "check" });
  if (failure !== null) {
    return failure;
  }
  try {
    const checkout = await recoverBillingCheckout({ userId });
    if (checkout.status === "open" || checkout.status === "pending") {
      return "A checkout is still pending. Wait for it to finish or expire, then try deleting your account again.";
    }
  } catch (error) {
    reportError(error, {
      operation: "billing:confirm-checkout-before-deletion",
    });
    return "We could not confirm your pending checkout. Please try again before deleting your account.";
  }
  return null;
};

/** Changes nothing. Says what stops the deletion, or what it will take away. */
export const preflightAccountDeletion = async (userId: string) => {
  const unusedCreditCents = Math.floor(
    (await getTopUpBalanceMicroCents(userId, db)) / 1_000_000
  );
  const blocker = await getLocalDeletionBlocker(userId);
  return blocker === null
    ? {
        ...(await closeProviderSubscriptions(userId, { cancel: false })),
        unusedCreditCents,
      }
    : { blocker, endsPlan: false, unusedCreditCents };
};

const reopenAccount = async (
  userId: string,
  closingAt: Date | SQL<Date>,
  transaction: DatabaseTransaction
) => {
  const [closing] = await transaction
    .select({
      cleanupStartedAt: billingAccountSettings.deletionCleanupStartedAt,
    })
    .from(billingAccountSettings)
    .where(
      and(
        eq(billingAccountSettings.userId, userId),
        eq(billingAccountSettings.deletionRequestedAt, closingAt)
      )
    )
    .for("update");
  // Another request may have closed the account, or already gone further.
  if (closing === undefined || closing.cleanupStartedAt !== null) {
    return;
  }
  await transaction
    .update(organization)
    .set({ billingDeletionRequestedAt: null })
    .where(
      and(
        eq(organization.billingOwnerUserId, userId),
        eq(organization.billingDeletionRequestedAt, closingAt)
      )
    );
  await transaction
    .update(billingAccountSettings)
    .set({ deletionRequestedAt: null, updatedAt: new Date() })
    .where(eq(billingAccountSettings.userId, userId));
};

/**
 * Ending the plan cannot be undone, so the account closes first. Nothing new
 * can then be charged that would refuse the deletion after the plan is gone.
 */
export const requestAccountDeletion = async (userId: string) => {
  const failure = await getLocalDeletionBlocker(userId);
  if (failure !== null) {
    return failure;
  }
  const preview = await closeProviderSubscriptions(userId, { cancel: false });
  if (preview.blocker !== null) {
    return preview.blocker;
  }
  const closingAt = new Date();
  const refused = await checkAccountDeletion(userId, {
    closingAt,
    step: "close",
  });
  if (refused !== null) {
    return refused;
  }
  const { blocker } = await closeProviderSubscriptions(userId, {
    cancel: true,
  });
  const remaining =
    blocker ??
    (await checkAccountDeletion(userId, { closingAt, step: "cleanup" }));
  if (remaining !== null) {
    // Only undoes what this request closed.
    await db.transaction(async (transaction) => {
      await reopenAccount(userId, closingAt, transaction);
    });
  }
  return remaining;
};

export const resumeAccountBilling = async (userId: string) =>
  await db.transaction(async (transaction) => {
    await transaction
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, userId))
      .for("update");
    const [settings] = await transaction
      .select({
        cleanupStartedAt: billingAccountSettings.deletionCleanupStartedAt,
        closingAt: billingAccountSettings.deletionRequestedAt,
      })
      .from(billingAccountSettings)
      .where(eq(billingAccountSettings.userId, userId));
    if (!settings?.closingAt) {
      return { resumed: true };
    }
    if (settings.cleanupStartedAt !== null) {
      throw new ORPCError("CONFLICT", {
        message:
          "Account deletion already reached cleanup. Contact support for help.",
      });
    }
    const closingRequest = transaction
      .select({ at: billingAccountSettings.deletionRequestedAt })
      .from(billingAccountSettings)
      .where(eq(billingAccountSettings.userId, userId));
    const closingAt = sql<Date>`(${closingRequest})`;
    // Only resume a legacy closure that was blocked while a subscription remained open.
    const [subscription] = await transaction
      .select({ id: billingSubscription.id })
      .from(billingSubscription)
      .where(
        and(
          eq(billingSubscription.userId, userId),
          inArray(billingSubscription.status, [
            "active",
            "trialing",
            "past_due",
            "pending",
          ]),
          gt(billingSubscription.currentPeriodEnd, closingAt)
        )
      )
      .limit(1);
    if (subscription === undefined) {
      throw new ORPCError("CONFLICT", {
        message:
          "We could not confirm an open subscription. Contact support to restore billing.",
      });
    }
    await reopenAccount(userId, closingAt, transaction);
    return { resumed: true };
  });

export const preflightOrganizationDeletion = async (organizationId: string) =>
  await db.transaction(
    async (transaction) =>
      await getUnresolvedFinancialWork(transaction, { organizationId })
  );

export const withOrganizationDeletion = async <Result>(
  organizationId: string,
  deleteResources: (transaction: DatabaseTransaction) => Promise<Result>
) => {
  const [initialTeam] = await db
    .select({ payerId: organization.billingOwnerUserId })
    .from(organization)
    .where(eq(organization.id, organizationId));
  return await db.transaction(async (transaction) => {
    // The same order as everything that adds to a bill: payer, team, mailboxes.
    // The weaker lock lets rows that refer to them be written meanwhile. Those
    // writers already hold mailbox access, so a full lock could deadlock.
    if (initialTeam?.payerId) {
      await transaction
        .select({ id: user.id })
        .from(user)
        .where(eq(user.id, initialTeam.payerId))
        .for("no key update");
    }
    const [team] = await transaction
      .select()
      .from(organization)
      .where(eq(organization.id, organizationId))
      .for("no key update");
    await lockOrganizationMailboxAccess(transaction, organizationId);
    if (team === undefined) {
      return {
        resources: await deleteResources(transaction),
        status: "ready" as const,
      };
    }
    if (team.billingOwnerUserId !== initialTeam?.payerId) {
      return {
        blocker: "Team billing changed. Please try deleting the team again.",
        status: "blocked" as const,
      };
    }
    const blocker = await getUnresolvedFinancialWork(transaction, {
      organizationId,
    });
    if (blocker !== null) {
      return { blocker, status: "blocked" as const };
    }
    await transaction
      .update(organization)
      .set({
        billingDeletionRequestedAt:
          team.billingDeletionRequestedAt ?? new Date(),
      })
      .where(eq(organization.id, organizationId));
    return {
      resources: await deleteResources(transaction),
      status: "ready" as const,
    };
  });
};
