"use client";

import {
  SettingsCard,
  SettingsInsetRow,
  SettingsInsetRows,
  SettingsRowText,
  SettingsSection,
} from "@quieter/app/features/settings/components/settings-layout";
import { USER_BILLING_QUERY_KEY } from "@quieter/app/features/settings/domain/billing";
import type { UserBillingOverview } from "@quieter/app/features/settings/domain/billing";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import { openExternalUrl } from "@quieter/app/runtime";
import { TOP_UP_AMOUNTS_CENTS } from "@quieter/billing/plans";
import { ActionFooter } from "@quieter/ui/action-footer";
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
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { toast } from "@quieter/ui/toast";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { ReactNode } from "react";

type TopUps = UserBillingOverview["account"]["topUps"];

const moneyFormatter = new Intl.NumberFormat("en-US", {
  currency: "USD",
  style: "currency",
});
const wholeMoneyFormatter = new Intl.NumberFormat("en-US", {
  currency: "USD",
  maximumFractionDigits: 0,
  style: "currency",
});
const dateFormatter = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });

export const AmountRow = ({ children }: { children: ReactNode }) => (
  <SettingsInsetRow className="flex-col items-start justify-between sm:flex-row sm:items-center">
    {children}
  </SettingsInsetRow>
);

const AmountOptions = ({
  label,
  maximumCents,
  onChange,
  value,
}: {
  label: string;
  maximumCents: number;
  onChange: (amountCents: number) => void;
  value: number;
}) => (
  <Fieldset aria-label={label} bare className="shrink-0">
    <div className="flex gap-1">
      {TOP_UP_AMOUNTS_CENTS.map((amountCents) => (
        <Button
          aria-pressed={value === amountCents}
          disabled={amountCents > maximumCents}
          key={amountCents}
          onClick={() => {
            onChange(amountCents);
          }}
          size="sm"
          variant="option"
        >
          {wholeMoneyFormatter.format(amountCents / 100)}
        </Button>
      ))}
    </div>
  </Fieldset>
);

export const DollarField = ({
  label,
  maximum,
  minimum,
  onChange,
  value,
}: {
  label: string;
  maximum: number;
  minimum: number;
  onChange: (dollars: number | null) => void;
  value: number | null;
}) => (
  <NumberField
    className="w-44 shrink-0"
    format={{ currency: "USD", maximumFractionDigits: 0, style: "currency" }}
    max={maximum}
    min={minimum}
    onValueChange={onChange}
    step={5}
    value={value}
  >
    <NumberFieldGroup>
      <NumberFieldDecrement />
      <NumberFieldInput aria-label={label} />
      <NumberFieldIncrement />
    </NumberFieldGroup>
  </NumberField>
);

const AddCredits = ({ topUps }: { topUps: TopUps }) => {
  const [amountCents, setAmountCents] = useState<number>(
    TOP_UP_AMOUNTS_CENTS[0]
  );
  const checkoutMutation = useMutation({
    ...orpc.billing.createCreditsCheckout.mutationOptions(),
    onError: (error) => {
      toastError(error, {
        boundary: "billing",
        fallback: "Could not start checkout.",
      });
    },
    onSuccess: async (result) => {
      await openExternalUrl(result.checkoutUrl);
    },
  });
  return (
    <>
      <AmountRow>
        <SettingsRowText title="Add credits">
          {`You can add up to ${wholeMoneyFormatter.format(topUps.monthlyLimitCents / 100)} in 30 days, ${wholeMoneyFormatter.format(topUps.remainingThisMonthCents / 100)} of it now. The limit rises as your plan renews.`}
        </SettingsRowText>
        <AmountOptions
          label="Amount to add"
          maximumCents={topUps.remainingThisMonthCents}
          onChange={setAmountCents}
          value={amountCents}
        />
      </AmountRow>
      <SettingsInsetRow>
        <ActionFooter>
          <Button
            disabled={amountCents > topUps.remainingThisMonthCents}
            onClick={() => {
              checkoutMutation.mutate({ amountCents });
            }}
            pending={checkoutMutation.isPending}
            pendingLabel="Opening checkout…"
            size="sm"
          >
            {`Add ${wholeMoneyFormatter.format(amountCents / 100)}`}
          </Button>
        </ActionFooter>
      </SettingsInsetRow>
    </>
  );
};

const getAutoTopUpHint = (auto: TopUps["auto"], hasPlan: boolean) => {
  if (!hasPlan) {
    return "Paused while you have no plan. It starts again with your next plan unless you turn it off.";
  }
  return auto.isAvailable || auto.enabled
    ? "Charge your saved card when your credits run low. We turn this off if a payment fails."
    : "Available after you add credits once yourself.";
};

const AutoTopUp = ({
  hasPlan,
  topUps,
}: {
  hasPlan: boolean;
  topUps: TopUps;
}) => {
  const { auto } = topUps;
  const queryClient = useQueryClient();
  const saved = {
    amountCents: auto.amountCents ?? TOP_UP_AMOUNTS_CENTS[0],
    enabled: auto.enabled,
    monthlyLimitCents:
      auto.monthlyLimitCents ?? Math.min(5000, topUps.monthlyLimitCents),
    thresholdCents: auto.thresholdCents ?? 500,
  };
  const [enabled, setEnabled] = useState(saved.enabled);
  const [amountCents, setAmountCents] = useState<number>(saved.amountCents);
  const [threshold, setThreshold] = useState<number | null>(
    saved.thresholdCents / 100
  );
  const [limit, setLimit] = useState<number | null>(
    saved.monthlyLimitCents / 100
  );
  const mutation = useMutation({
    ...orpc.billing.updateAutoTopUp.mutationOptions(),
    onError: (error) => {
      toastError(error, {
        boundary: "billing",
        fallback: "Could not save automatic top-up.",
      });
    },
    onSuccess: async (_result, input) => {
      await queryClient.invalidateQueries({ queryKey: USER_BILLING_QUERY_KEY });
      toast.success(
        input.enabled ? "Automatic top-up is on." : "Automatic top-up is off."
      );
    },
  });
  const isLimitTooLow = limit !== null && limit * 100 < amountCents;
  const isAmountTooLow = threshold !== null && threshold * 100 > amountCents;
  const hasChanges =
    enabled !== saved.enabled ||
    (enabled &&
      (amountCents !== saved.amountCents ||
        threshold !== saved.thresholdCents / 100 ||
        limit !== saved.monthlyLimitCents / 100));
  return (
    <Fieldset bare disabled={mutation.isPending}>
      <SettingsCard>
        <SettingsInsetRows>
          <SettingsInsetRow className="justify-between">
            <SettingsRowText
              title={
                <label htmlFor="auto-top-up-toggle">Automatic top-up</label>
              }
            >
              {getAutoTopUpHint(auto, hasPlan)}
            </SettingsRowText>
            <Switch
              checked={enabled}
              className="shrink-0"
              disabled={!auto.isAvailable && !auto.enabled}
              id="auto-top-up-toggle"
              onCheckedChange={setEnabled}
            >
              <SwitchThumb />
            </Switch>
          </SettingsInsetRow>
          {enabled && (
            <>
              <AmountRow>
                <SettingsRowText title="When credits fall below">
                  Counts your monthly balance and added credits together.
                </SettingsRowText>
                <DollarField
                  label="Top up when credits fall below"
                  maximum={100}
                  minimum={1}
                  onChange={setThreshold}
                  value={threshold}
                />
              </AmountRow>
              <AmountRow>
                <SettingsRowText title="Add this much">
                  {isAmountTooLow && (
                    <span className="text-destructive" role="alert">
                      Add at least as much as the amount above.
                    </span>
                  )}
                </SettingsRowText>
                <AmountOptions
                  label="Amount to add automatically"
                  maximumCents={topUps.monthlyLimitCents}
                  onChange={setAmountCents}
                  value={amountCents}
                />
              </AmountRow>
              <AmountRow>
                <SettingsRowText title="Maximum in 30 days">
                  {isLimitTooLow ? (
                    <span className="text-destructive" role="alert">
                      This must cover at least one top-up.
                    </span>
                  ) : (
                    "Before tax. Automatic top-ups stop here until earlier ones are 30 days old."
                  )}
                </SettingsRowText>
                <DollarField
                  label="Maximum for automatic top-ups in 30 days"
                  maximum={topUps.monthlyLimitCents / 100}
                  minimum={10}
                  onChange={setLimit}
                  value={limit}
                />
              </AmountRow>
            </>
          )}
          {(enabled || saved.enabled) && (
            <SettingsInsetRow>
              <ActionFooter>
                <Button
                  disabled={
                    !hasChanges ||
                    (enabled &&
                      (threshold === null ||
                        limit === null ||
                        isAmountTooLow ||
                        isLimitTooLow))
                  }
                  onClick={() => {
                    mutation.mutate({
                      amountCents,
                      enabled,
                      monthlyLimitCents: Math.round(
                        (limit ?? saved.monthlyLimitCents / 100) * 100
                      ),
                      thresholdCents: Math.round(
                        (threshold ?? saved.thresholdCents / 100) * 100
                      ),
                    });
                  }}
                  pending={mutation.isPending}
                  pendingLabel="Saving…"
                  size="sm"
                >
                  Save changes
                </Button>
              </ActionFooter>
            </SettingsInsetRow>
          )}
        </SettingsInsetRows>
      </SettingsCard>
    </Fieldset>
  );
};

const TopUpHistory = ({ history }: { history: TopUps["history"] }) => (
  <SettingsCard>
    <SettingsInsetRows>
      {history.map((topUp) => (
        <SettingsInsetRow className="justify-between" key={topUp.id}>
          <SettingsRowText
            title={topUp.kind === "auto" ? "Automatic top-up" : "Credits added"}
          >
            {dateFormatter.format(new Date(topUp.createdAt))}
          </SettingsRowText>
          <div className="flex shrink-0 items-center gap-2">
            {topUp.status === "held" && <Pill tone="yellow">In review</Pill>}
            {topUp.reversedCents > 0 && (
              <Pill>
                {`${moneyFormatter.format(topUp.reversedCents / 100)} refunded`}
              </Pill>
            )}
            <span className="font-mono text-body-sm">
              {moneyFormatter.format(topUp.amountCents / 100)}
            </span>
          </div>
        </SettingsInsetRow>
      ))}
    </SettingsInsetRows>
  </SettingsCard>
);

export const AccountCreditsSettings = ({
  hasPlan,
  topUps,
}: {
  hasPlan: boolean;
  topUps: TopUps;
}) => {
  const canBuy = topUps.isAvailable && hasPlan && !topUps.isBlocked;
  if (!canBuy && !topUps.auto.enabled && topUps.history.length === 0) {
    return null;
  }
  return (
    <SettingsSection
      title="Added credits"
      description="Used once your monthly balance runs out. They stay until you use them."
    >
      <SettingsCard>
        <SettingsInsetRows>
          <SettingsInsetRow className="justify-between">
            <SettingsRowText title="Credits left">
              {hasPlan
                ? "Shared across every team you pay for."
                : "You can use these again when you have a plan."}
            </SettingsRowText>
            <span className="shrink-0 font-mono text-body font-medium text-fg">
              {moneyFormatter.format(topUps.balanceCents / 100)}
            </span>
          </SettingsInsetRow>
          {topUps.owedCents > 0 && (
            <SettingsInsetRow className="justify-between">
              <SettingsRowText title="Refunded after use">
                The next credits you add cover this first. Automatic top-up
                waits until then.
              </SettingsRowText>
              <span className="shrink-0 font-mono text-body font-medium text-fg">
                {moneyFormatter.format(topUps.owedCents / 100)}
              </span>
            </SettingsInsetRow>
          )}
          {topUps.isBlocked && (
            <SettingsInsetRow>
              <SettingsRowText title="Adding credits is paused">
                We need to review a payment first. Contact support to turn it
                back on.
              </SettingsRowText>
            </SettingsInsetRow>
          )}
          {canBuy && <AddCredits topUps={topUps} />}
        </SettingsInsetRows>
      </SettingsCard>
      {/* Turning it off must work even when nothing can be bought. */}
      {(topUps.auto.enabled || (canBuy && topUps.auto.isOffered)) && (
        <AutoTopUp
          hasPlan={hasPlan}
          key={`${topUps.auto.enabled}-${topUps.auto.amountCents}-${topUps.auto.monthlyLimitCents}-${topUps.auto.thresholdCents}`}
          topUps={topUps}
        />
      )}
      {topUps.history.length > 0 && <TopUpHistory history={topUps.history} />}
    </SettingsSection>
  );
};
