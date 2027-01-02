"use client";

import { Tick02Icon } from "@hugeicons/core-free-icons";
import { mailFeatures } from "@quieter/app/env";
import {
  SettingsCard,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import { formatBillingProduct } from "@quieter/app/features/settings/domain/billing";
import {
  BILLING_PRODUCT_IDS,
  BILLING_PRODUCTS,
  PLAN_LIMITS,
} from "@quieter/billing/plans";
import type { BillingProductId } from "@quieter/billing/plans";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { Text } from "@quieter/ui/text";

const moneyFormatter = new Intl.NumberFormat("en-US", {
  currency: "USD",
  maximumFractionDigits: 2,
  minimumFractionDigits: 2,
  style: "currency",
});

const planPriceFormatter = new Intl.NumberFormat("en-US", {
  currency: "USD",
  style: "currency",
  trailingZeroDisplay: "stripIfInteger",
});

const getPlanActionLabel = (
  productId: BillingProductId,
  currentProduct: BillingProductId | null
) => {
  if (currentProduct === productId) {
    return "Current plan";
  }
  const { name } = BILLING_PRODUCTS[productId];
  return currentProduct === null ? `Choose ${name}` : `Switch to ${name}`;
};

export const BillingPlans = ({
  currentProduct,
  disabled = false,
  onChoose,
  pendingProduct = null,
}: {
  currentProduct: BillingProductId | null;
  disabled?: boolean;
  onChoose: (productId: BillingProductId) => void;
  pendingProduct?: BillingProductId | null;
}) => (
  <div className="@container">
    <div className="grid gap-3 @lg:grid-cols-2">
      {BILLING_PRODUCT_IDS.map((productId) => {
        const product = BILLING_PRODUCTS[productId];
        const limits = PLAN_LIMITS[productId];
        const features = mailFeatures.assistant
          ? product.features
          : [
              `${planPriceFormatter.format(product.creditAmountCents / 100)} of usage each month`,
              `${limits.gmailAccounts} Gmail accounts`,
              `${limits.customDomains} domains and ${limits.hostedMailboxes} mailboxes`,
              `${limits.teams} teams`,
              `${limits.apiKeys} API keys`,
            ];
        const isCurrent = currentProduct === productId;
        return (
          <SettingsCard key={productId}>
            <article className="flex flex-col gap-5 p-5">
              <div>
                <Text as="h3" size="body" weight="medium">
                  {product.name}
                </Text>
                <Text className="mt-1" size="sm" tone="muted">
                  {!mailFeatures.assistant && productId === "pro"
                    ? "Higher limits for growing teams"
                    : product.description}
                </Text>
              </div>
              <p className="flex items-baseline gap-1.5">
                <span className="text-metric font-medium text-fg">
                  {planPriceFormatter.format(product.monthlyPriceCents / 100)}
                </span>
                <span className="text-body-sm text-muted-fg">per month</span>
              </p>
              <Button
                className="w-full"
                disabled={disabled || pendingProduct !== null || isCurrent}
                onClick={() => {
                  onChoose(productId);
                }}
                pending={pendingProduct === productId}
                variant={
                  product.highlight && !isCurrent ? "default" : "secondary"
                }
              >
                {getPlanActionLabel(productId, currentProduct)}
              </Button>
              <ul className="flex flex-col gap-2.5 text-body-sm/5 text-fg">
                {features.map((feature) => (
                  <li className="flex items-start gap-2" key={feature}>
                    <span className="flex h-lh shrink-0 items-center">
                      <Icon
                        aria-hidden
                        icon={Tick02Icon}
                        size={14}
                        tone="muted"
                      />
                    </span>
                    {feature}
                  </li>
                ))}
              </ul>
            </article>
          </SettingsCard>
        );
      })}
    </div>
  </div>
);

export const BillingCreditSummary = ({
  creditAmountCents,
  product,
  usage,
}: {
  creditAmountCents: number | null;
  product: BillingProductId | null;
  usage: {
    billableCostCents: number;
    costCents: number;
    remainingCreditCents: number | null;
  } | null;
}) => (
  <div
    className={cn(
      "flex flex-wrap gap-x-5 gap-y-1",
      settingsSurfaceVariants({ variant: "value" })
    )}
  >
    <span>{formatBillingProduct(product)}</span>
    {creditAmountCents !== null &&
      creditAmountCents !== undefined &&
      usage?.remainingCreditCents !== null &&
      usage?.remainingCreditCents !== undefined && (
        <span>
          <span className="font-mono font-medium text-fg">
            {moneyFormatter.format(usage.remainingCreditCents / 100)}
          </span>{" "}
          usage balance remaining
        </span>
      )}
    {(usage?.billableCostCents ?? 0) > 0 && (
      <span>
        <span className="font-mono font-medium text-fg">
          {moneyFormatter.format((usage?.billableCostCents ?? 0) / 100)}
        </span>{" "}
        beyond your monthly balance
      </span>
    )}
  </div>
);
