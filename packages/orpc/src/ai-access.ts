import { ORPCError } from "@orpc/server";
import { getBillingCreditUsage } from "@quieter/billing/credits";
import { hasUserBillingFeature } from "@quieter/billing/entitlements";
import { BILLING_FEATURES } from "@quieter/billing/plans";

export const assertCanUseAi = async ({
  organizationId,
  userId,
}: {
  organizationId: string | null;
  userId: string;
}) => {
  if (organizationId === null) {
    throw new ORPCError("FORBIDDEN", {
      message: "Move this mailbox to a team to use AI features.",
    });
  }

  const entitlement = await hasUserBillingFeature({
    feature: "aiChat",
    organizationId,
    userId,
  });

  if (!entitlement.hasAccess) {
    throw new ORPCError("FORBIDDEN", {
      message: `AI features require ${BILLING_FEATURES.aiChat.requirementLabel}.`,
    });
  }

  if (entitlement.hasUnlimitedAccess) {
    return;
  }

  if (entitlement.account === null) {
    throw new ORPCError("FORBIDDEN", {
      message:
        "AI features are unavailable until team billing usage is available.",
    });
  }

  const usage = await getBillingCreditUsage(entitlement.account);
  if (usage.costMicroCents >= usage.creditAmountMicroCents) {
    throw new ORPCError("FORBIDDEN", {
      message: "AI features require available usage balance.",
    });
  }
};
