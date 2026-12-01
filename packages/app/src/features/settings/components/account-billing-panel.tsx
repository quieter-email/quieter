"use client";

import {
  BillingCreditSummary,
  BillingProductCard,
} from "@quieter/app/features/settings/components/billing-product-card";
import { ManagedUsageSummary } from "@quieter/app/features/settings/components/organization-settings/organization-mail-usage-settings";
import {
  SettingsCard,
  SettingsErrorState,
  SettingsInsetFieldRow,
  SettingsInsetRow,
  SettingsInsetRows,
  SettingsRowText,
  SettingsSection,
} from "@quieter/app/features/settings/components/settings-layout";
import { SettingsPanelSkeleton } from "@quieter/app/features/settings/components/settings-loading-page";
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
import { MAX_OVERAGE_LIMIT_CENTS } from "@quieter/billing/plans";
import { ActionFooter } from "@quieter/ui/action-footer";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@quieter/ui/alert-dialog";
import { Button } from "@quieter/ui/button";
import { Fieldset } from "@quieter/ui/fieldset";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "@quieter/ui/number-field";
import { Pill } from "@quieter/ui/pill";
import { Surface } from "@quieter/ui/surface";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { toast } from "@quieter/ui/toast";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

type AccountBilling = UserBillingOverview["account"];

const periodFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
});
const AccountUsageSettings = ({
  settings,
}: {
  settings: AccountBilling["settings"];
}) => {
  const queryClient = useQueryClient();
  const [confirmUncapped, setConfirmUncapped] = useState(false);
  const [overageEnabled, setOverageEnabled] = useState(settings.overageEnabled);
  const savedLimitCents =
    settings.monthlyOverageLimitMicroCents === null
      ? null
      : settings.monthlyOverageLimitMicroCents / 1_000_000;
  const [limitDollars, setLimitDollars] = useState<number | null>(
    savedLimitCents === null ? null : savedLimitCents / 100
  );
  const limitCents =
    limitDollars === null ? null : Math.round(limitDollars * 100);
  const hasChanges =
    overageEnabled !== settings.overageEnabled ||
    limitCents !== savedLimitCents;
  const needsUncappedConfirmation =
    overageEnabled &&
    limitCents === null &&
    (!settings.overageEnabled || savedLimitCents !== null);
  const updateMutation = useMutation({
    ...orpc.billing.updateAccountUsageSettings.mutationOptions(),
    onError: (error) => {
      toastError(error, {
        boundary: "billing",
        fallback: "Could not save usage settings.",
      });
    },
    onSuccess: async () => {
      setConfirmUncapped(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: USER_BILLING_QUERY_KEY }),
        queryClient.invalidateQueries({
          queryKey: ["organization-mail-usage"],
        }),
      ]);
      toast.success("Usage settings saved.");
    },
  });

  return (
    <SettingsSection
      title="Account spending limits"
      description="These settings apply across every team you pay for. Team safety limits can stop usage sooner."
    >
      <Fieldset bare disabled={updateMutation.isPending}>
        <SettingsCard>
          <SettingsInsetRows>
            <SettingsInsetRow className="justify-between">
              <SettingsRowText
                title={
                  <label htmlFor="account-overage-toggle">Allow overage</label>
                }
              >
                Continue paid usage after your shared monthly balance runs out.
              </SettingsRowText>
              <Switch
                checked={overageEnabled}
                className="shrink-0"
                id="account-overage-toggle"
                onCheckedChange={setOverageEnabled}
              >
                <SwitchThumb />
              </Switch>
            </SettingsInsetRow>
            <SettingsInsetFieldRow>
              <SettingsRowText title="Monthly overage limit">
                Maximum extra spend across your teams each billing period.
              </SettingsRowText>
              <div className="flex items-center gap-2">
                <NumberField
                  disabled={!overageEnabled}
                  format={{
                    currency: "USD",
                    maximumFractionDigits: 2,
                    minimumFractionDigits: 2,
                    style: "currency",
                  }}
                  max={MAX_OVERAGE_LIMIT_CENTS / 100}
                  min={0}
                  onValueChange={setLimitDollars}
                  step={5}
                  value={limitDollars}
                >
                  <NumberFieldGroup className="w-44">
                    <NumberFieldDecrement />
                    <NumberFieldInput
                      aria-label="Account monthly overage limit"
                      placeholder="No limit"
                    />
                    <NumberFieldIncrement />
                  </NumberFieldGroup>
                </NumberField>
                <Button
                  disabled={!overageEnabled || limitDollars === null}
                  onClick={() => {
                    setLimitDollars(null);
                  }}
                  size="sm"
                  variant="ghost"
                >
                  Clear
                </Button>
              </div>
            </SettingsInsetFieldRow>
            <SettingsInsetRow>
              <ActionFooter>
                <Button
                  disabled={!hasChanges || updateMutation.isPending}
                  onClick={() => {
                    if (needsUncappedConfirmation) {
                      setConfirmUncapped(true);
                      return;
                    }
                    updateMutation.mutate({
                      monthlyOverageLimitCents: limitCents,
                      overageEnabled,
                    });
                  }}
                  pending={updateMutation.isPending}
                  pendingLabel="Saving…"
                  size="sm"
                >
                  Save changes
                </Button>
              </ActionFooter>
            </SettingsInsetRow>
          </SettingsInsetRows>
        </SettingsCard>
      </Fieldset>
      <AlertDialog open={confirmUncapped} onOpenChange={setConfirmUncapped}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Allow overage without a monthly limit?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Paid usage across the teams you fund can continue after your
              shared credits run out. Your account will have no monthly limit on
              these extra charges. Team limits still apply.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              disabled={updateMutation.isPending}
              onClick={() => {
                setConfirmUncapped(false);
              }}
              variant="secondary"
            >
              Cancel
            </Button>
            <Button
              onClick={() => {
                updateMutation.mutate({
                  confirmUncapped: true,
                  monthlyOverageLimitCents: null,
                  overageEnabled: true,
                });
              }}
              pending={updateMutation.isPending}
              pendingLabel="Saving…"
            >
              Allow uncapped overage
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  );
};

const AccountBillingContent = ({ account }: { account: AccountBilling }) => {
  const queryClient = useQueryClient();
  const currentProduct = normalizeBillingProduct(account.product);
  const statusMessage = getBillingStatusMessage(account);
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
    <div className="@container space-y-6">
      <SettingsSection
        title="Your plan"
        description={
          account.hasUnlimitedAccess
            ? "Unlimited access across the teams you pay for. Usage is tracked without charges or spending limits."
            : "Managed mail and AI share one monthly credit balance across the teams you pay for. Sending and paid AI pause when credits run out unless you enable overage and the spending limits allow it. Gmail accounts have a separate limit for each team."
        }
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <BillingCreditSummary
              creditAmountCents={account.creditAmountCents}
              product={currentProduct}
              usage={account.usage}
            />
            {account.hasUnlimitedAccess && <Pill tone="green">Unlimited</Pill>}
          </div>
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
        </div>
        {!account.isAvailable && (
          <p className="text-body text-muted-fg">
            Could not check your plan or usage. Open Manage billing to review an
            existing subscription.
          </p>
        )}
        {account.hasAccess && !account.hasUnlimitedAccess && (
          <p className="text-body text-muted-fg">
            A plan change affects every team you pay for. Review its price and
            timing in Manage billing.
          </p>
        )}
        {statusMessage && (
          <p className="text-body text-muted-fg">{statusMessage}</p>
        )}
        {account.isClosing && (
          <div className="space-y-2">
            <p className="text-body text-muted-fg">
              {account.canResumeBilling
                ? "Billing is paused while this account is closing. Resume billing to keep an existing subscription and restore paid service."
                : "This account began deletion. Contact support for help with a deletion that could not finish."}
            </p>
            {account.canResumeBilling && (
              <Button
                onClick={() => {
                  resumeMutation.mutate();
                }}
                pending={resumeMutation.isPending}
                pendingLabel="Restoring billing…"
                size="sm"
                variant="secondary"
              >
                Resume billing
              </Button>
            )}
          </div>
        )}
        {!account.hasUnlimitedAccess && (
          <Surface padding="none">
            {(["managed", "pro"] as const).map((product) => (
              <BillingProductCard
                compact
                canChoose={
                  !account.isClosing &&
                  account.isAvailable &&
                  !account.hasAccess &&
                  (account.subscription === null ||
                    account.subscription.status === "canceled" ||
                    account.subscription.status === "expired")
                }
                currentProduct={account.hasAccess ? currentProduct : null}
                isAnyCheckoutPending={checkoutMutation.isPending}
                isStartingCheckout={
                  checkoutMutation.isPending &&
                  checkoutMutation.variables?.product === product
                }
                key={product}
                onCheckout={() => {
                  checkoutMutation.mutate({ product });
                }}
                productId={product}
              />
            ))}
          </Surface>
        )}
      </SettingsSection>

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
      {!account.hasUnlimitedAccess && account.hasAccess && (
        <AccountUsageSettings
          key={`${account.settings.overageEnabled}-${account.settings.monthlyOverageLimitMicroCents}`}
          settings={account.settings}
        />
      )}
    </div>
  );
};

export const AccountBillingPanel = () => {
  const billingQuery = useQuery(userBillingQueryOptions());
  if (billingQuery.isPending) {
    return <SettingsPanelSkeleton label="Loading billing" />;
  }
  if (billingQuery.isError) {
    return (
      <SettingsErrorState
        message="Could not load billing."
        onRetry={() => {
          void billingQuery.refetch();
        }}
      />
    );
  }
  return <AccountBillingContent account={billingQuery.data.account} />;
};
