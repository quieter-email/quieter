"use client";

import { mailFeatures } from "@quieter/app/env";
import { AccountCreditsSettings } from "@quieter/app/features/settings/components/account-credits-settings";
import { AccountIncomingMailSettings } from "@quieter/app/features/settings/components/account-incoming-mail-settings";
import { AccountMailStorage } from "@quieter/app/features/settings/components/account-mail-storage";
import { BillingPlans } from "@quieter/app/features/settings/components/billing-product-card";
import { ManagedUsageSummary } from "@quieter/app/features/settings/components/organization-settings/organization-mail-usage-settings";
import {
  SettingsErrorState,
  SettingsPageHeader,
  SettingsSection,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import {
  getBillingStatusMessage,
  normalizeBillingProduct,
  userBillingQueryOptions,
  USER_BILLING_QUERY_KEY,
} from "@quieter/app/features/settings/domain/billing";
import type { UserBillingOverview } from "@quieter/app/features/settings/domain/billing";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import { openExternalUrl } from "@quieter/app/runtime";
import { BILLING_PRODUCTS } from "@quieter/billing/plans";
import { Button } from "@quieter/ui/button";
import { SettingsRowsLoading } from "@quieter/ui/settings-layout";
import { toast } from "@quieter/ui/toast";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

type AccountBilling = UserBillingOverview["account"];

const periodFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
});

const getAccountBillingDescription = (account: AccountBilling) => {
  if (account.hasUnlimitedAccess) {
    return "Unlimited access across the teams you pay for. Usage is tracked without charges or spending limits.";
  }
  if (account.isClosing) {
    return account.canResumeBilling
      ? "Billing is paused while this account is closing. Resume billing to keep an existing subscription and restore paid service."
      : "This account began deletion. Contact support for help with a deletion that could not finish.";
  }
  if (!account.isAvailable) {
    return "Could not check your plan or usage. Open Manage billing to review an existing subscription.";
  }
  const statusMessage = getBillingStatusMessage(account);
  if (statusMessage !== null) {
    return statusMessage;
  }
  const currentProduct = normalizeBillingProduct(account.product);
  return account.hasAccess && currentProduct !== null
    ? `You're on ${BILLING_PRODUCTS[currentProduct].name}. One plan covers every team you pay for.`
    : "You don't have a paid plan yet. One plan covers every team you pay for.";
};

const sharedUsageDescription = mailFeatures.assistant
  ? "Usage is shared across your teams. When your credits run out, sending and AI pause."
  : "Usage is shared across your teams. When your credits run out, sending pauses.";

const AccountBillingContent = ({ account }: { account: AccountBilling }) => {
  const queryClient = useQueryClient();
  const currentProduct = account.hasAccess
    ? normalizeBillingProduct(account.product)
    : null;
  const canStartCheckout =
    !account.hasAccess &&
    (account.subscription === null ||
      account.subscription.status === "canceled" ||
      account.subscription.status === "expired");
  const canSwitchPlan = account.hasAccess && account.hasBillingCustomer;
  const checkoutMutation = useMutation({
    ...orpc.billing.createCheckout.mutationOptions(),
    onError: (error) => {
      toastError(error, {
        boundary: "billing",
        fallback: "Could not start checkout.",
      });
    },
    onSuccess: async (result) => {
      void queryClient.invalidateQueries({ queryKey: USER_BILLING_QUERY_KEY });
      await openExternalUrl(result.checkoutUrl);
    },
  });
  const portalMutation = useMutation({
    ...orpc.billing.createPortal.mutationOptions(),
    onError: (error) => {
      toastError(error, {
        boundary: "billing",
        fallback: "Could not open billing.",
      });
    },
    onSuccess: async (result) => {
      await openExternalUrl(result.portalUrl);
    },
  });
  const resumeMutation = useMutation({
    ...orpc.billing.resumeAccountBilling.mutationOptions(),
    onError: (error) => {
      toastError(error, {
        boundary: "billing",
        fallback: "Could not restore billing.",
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: USER_BILLING_QUERY_KEY });
      toast.success("Account billing resumed.");
    },
  });
  return (
    <div className={settingsSurfaceVariants({ variant: "page" })}>
      <SettingsPageHeader
        action={
          <div className="flex flex-wrap gap-2">
            {account.hasBillingCustomer && (
              <Button
                disabled={portalMutation.isPending}
                onClick={() => {
                  portalMutation.mutate({});
                }}
                size="sm"
                variant="secondary"
              >
                Manage billing
              </Button>
            )}
            {account.isClosing && account.canResumeBilling && (
              <Button
                onClick={() => {
                  resumeMutation.mutate();
                }}
                pending={resumeMutation.isPending}
                pendingLabel="Restoring billing…"
                size="sm"
              >
                Resume billing
              </Button>
            )}
          </div>
        }
        title="Billing"
      >
        {getAccountBillingDescription(account)}
      </SettingsPageHeader>

      {!account.hasUnlimitedAccess && (
        <section className="space-y-3">
          <h2 className="sr-only">Plans</h2>
          <BillingPlans
            currentProduct={currentProduct}
            disabled={
              account.isClosing ||
              !account.isAvailable ||
              portalMutation.isPending ||
              !(canStartCheckout || canSwitchPlan)
            }
            onChoose={(product) => {
              // An existing subscription can only change in the billing portal.
              if (account.hasAccess) {
                portalMutation.mutate({});
                return;
              }
              checkoutMutation.mutate({ product });
            }}
            pendingProduct={
              checkoutMutation.isPending
                ? checkoutMutation.variables.product
                : null
            }
          />
          <p className="text-caption/5 text-muted-fg">
            {account.hasAccess
              ? "Switching affects every team you pay for. Review the price and timing in Manage billing."
              : sharedUsageDescription}
          </p>
        </section>
      )}

      {account.usage !== null && (
        <SettingsSection
          title="Shared usage"
          description={
            account.currentPeriodStart && account.currentPeriodEnd
              ? `${periodFormatter.format(new Date(account.currentPeriodStart))} to ${periodFormatter.format(new Date(account.currentPeriodEnd))}. Hover or focus a category to see each team's contribution.`
              : "Hover or focus a category to see each team's contribution."
          }
        >
          <ManagedUsageSummary
            includedUsageCents={
              account.hasUnlimitedAccess
                ? null
                : (account.creditAmountCents ?? 0)
            }
            organizations={account.usage.organizations}
            rates={account.managedUsageRates}
            balance={
              account.usage.remainingCreditCents === null
                ? undefined
                : {
                    availableCents: account.usage.remainingCreditCents,
                    coveredCents: account.usage.coveredCreditCents ?? 0,
                    heldCreditCents: account.usage.heldCreditCents ?? 0,
                    heldUsageCents: account.usage.heldUsageCents ?? 0,
                    unresolvedAiRequests: account.usage.unresolvedAiRequests,
                  }
            }
            usage={{
              ...account.usage,
              managedUsageCostCents: account.usage.costCents,
            }}
          />
        </SettingsSection>
      )}
      {account.incomingMail !== null && !account.isClosing && (
        <AccountIncomingMailSettings
          incomingMail={account.incomingMail}
          key={account.incomingMail.creditLimitCents}
        />
      )}
      {account.mailStorage !== null && !account.isClosing && (
        <AccountMailStorage mailStorage={account.mailStorage} />
      )}
      {!account.hasUnlimitedAccess && !account.isClosing && (
        <AccountCreditsSettings
          hasPlan={account.hasAccess}
          topUps={account.topUps}
        />
      )}
    </div>
  );
};

export const AccountBillingPanel = () => {
  const billingQuery = useQuery(userBillingQueryOptions());
  if (billingQuery.isSuccess) {
    return <AccountBillingContent account={billingQuery.data.account} />;
  }
  return (
    <div className={settingsSurfaceVariants({ variant: "page" })}>
      <SettingsPageHeader title="Billing" />
      {billingQuery.isPending ? (
        <SettingsRowsLoading label="Loading billing" />
      ) : (
        <SettingsErrorState
          message="Could not load billing."
          onRetry={() => {
            void billingQuery.refetch();
          }}
        />
      )}
    </div>
  );
};
