import { hasUsageBalance } from "@quieter/billing/credits";
import { hasUserBillingFeature } from "@quieter/billing/entitlements";
import { BILLING_FEATURES } from "@quieter/billing/plans";
import { serverEnv } from "@quieter/env/server";

export const MAIL_AUTOMATION_AI_PAUSED_MESSAGE =
  "AI automation is paused until usage balance is available.";

export const mailAutomationAiRuntimeEnabled = () =>
  serverEnv.QUIETER_GMAIL_AI_AUTOMATION_ENABLED ??
  (serverEnv.QUIETER_DEPLOYMENT_ENV === "production" &&
    serverEnv.QUIETER_SELF_HOSTED !== true);

export const resolveMailAutomationAiBudgetStatus = (input: {
  hasAccess: boolean;
  hasAccount: boolean;
  hasBalance?: boolean;
  hasUnlimitedAccess: boolean;
  missingOrganization?: boolean;
  runtimeEnabled: boolean;
}) => {
  if (!input.runtimeEnabled) {
    return {
      allowed: false,
      message: "AI automation is disabled in this environment.",
      reason: "environment_disabled",
    } as const;
  }

  if (input.missingOrganization === true) {
    return {
      allowed: false,
      message: "AI automation requires a mailbox assigned to a team.",
      reason: "missing_organization",
    } as const;
  }

  if (!input.hasAccess) {
    return {
      allowed: false,
      message: `AI automation requires ${BILLING_FEATURES.gmailAutomation.requirementLabel}.`,
      reason: "plan_ineligible",
    } as const;
  }

  if (input.hasUnlimitedAccess) {
    return { allowed: true, reason: "allowed" } as const;
  }

  if (!input.hasAccount || input.hasBalance === undefined) {
    return {
      allowed: false,
      message:
        "AI automation is unavailable until team billing usage is available.",
      reason: "billing_usage_unavailable",
    } as const;
  }

  if (!input.hasBalance) {
    return {
      allowed: false,
      message: MAIL_AUTOMATION_AI_PAUSED_MESSAGE,
      reason: "credits_exhausted",
    } as const;
  }

  return { allowed: true, reason: "allowed" } as const;
};

export const getMailAutomationAiBudgetStatus = async (input: {
  organizationId: string | null | undefined;
  userId: string;
}) => {
  const runtimeEnabled = mailAutomationAiRuntimeEnabled();
  if (!runtimeEnabled) {
    return resolveMailAutomationAiBudgetStatus({
      hasAccess: false,
      hasAccount: false,
      hasUnlimitedAccess: false,
      runtimeEnabled,
    });
  }
  if (!input.organizationId) {
    return resolveMailAutomationAiBudgetStatus({
      hasAccess: false,
      hasAccount: false,
      hasUnlimitedAccess: false,
      missingOrganization: true,
      runtimeEnabled,
    });
  }

  const entitlement = await hasUserBillingFeature({
    feature: "gmailAutomation",
    organizationId: input.organizationId,
    userId: input.userId,
  });

  return resolveMailAutomationAiBudgetStatus({
    hasAccess: entitlement.hasAccess,
    hasAccount: !!entitlement.account,
    hasBalance:
      entitlement.hasAccess &&
      !entitlement.hasUnlimitedAccess &&
      entitlement.account
        ? await hasUsageBalance(entitlement.account)
        : undefined,
    hasUnlimitedAccess: entitlement.hasUnlimitedAccess,
    runtimeEnabled,
  });
};
