"use client";

import { Loading03Icon } from "@hugeicons/core-free-icons";
import {
  getOrganizationMailUsageQueryKey,
  organizationMailUsageQueryOptions,
} from "@quieter/app/features/settings/components/organization-settings/organization-mail-usage-query";
import {
  SettingsCard,
  SettingsInsetFieldRow,
  SettingsInsetRow,
  SettingsInsetRows,
  SettingsRowText,
  SettingsSection,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import type { UserBillingOverview } from "@quieter/app/features/settings/domain/billing";
import { toastError } from "@quieter/app/lib/error-toast";
import type { rpc } from "@quieter/app/lib/orpc";
import { orpc } from "@quieter/app/lib/orpc";
import { MAX_OVERAGE_LIMIT_CENTS } from "@quieter/billing/plans";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { Fieldset } from "@quieter/ui/fieldset";
import { Icon } from "@quieter/ui/icon";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "@quieter/ui/number-field";
import { Pill } from "@quieter/ui/pill";
import {
  Progress,
  ProgressIndicator,
  ProgressTrack,
} from "@quieter/ui/progress";
import { Surface } from "@quieter/ui/surface";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { Tooltip, TooltipContent, TooltipTrigger } from "@quieter/ui/tooltip";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

const centsPerDollar = 100;
const moneyFormatter = new Intl.NumberFormat("en-US", {
  currency: "USD",
  maximumFractionDigits: 2,
  minimumFractionDigits: 2,
  style: "currency",
});

const rateFormatter = new Intl.NumberFormat("en-US", {
  currency: "USD",
  maximumFractionDigits: 4,
  minimumFractionDigits: 3,
  style: "currency",
});

const periodFormatter = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  month: "short",
});

const formatMoney = (cents: number | null) =>
  cents === null ? "Unlimited" : moneyFormatter.format(cents / centsPerDollar);

const formatPeriodDate = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : periodFormatter.format(date);
};

const ManagedUsageLoading = ({ message }: { message: string }) => (
  <section className={settingsSurfaceVariants({ variant: "insetSection" })}>
    <SettingsRowText title="Usage">
      <span className="inline-flex items-center gap-2">
        <Icon aria-hidden animation="spin" icon={Loading03Icon} />
        {message}
      </span>
    </SettingsRowText>
  </section>
);

const ManagedUsageUnavailable = ({ message }: { message: string }) => (
  <section className={settingsSurfaceVariants({ variant: "insetSection" })}>
    <SettingsRowText title="Usage">{message}</SettingsRowText>
  </section>
);

const Price = ({
  label,
  suffix,
  value,
}: {
  label: string;
  suffix: string;
  value: number;
}) => (
  <div className="min-w-0">
    <p className="text-caption text-muted-fg">{label}</p>
    <p className="mt-1 font-mono text-body font-medium text-fg">
      {rateFormatter.format(value)}
      <span className="font-sans font-normal text-muted-fg"> {suffix}</span>
    </p>
  </div>
);

// Categorical, so it uses the q-* palette. Those tokens carry their own
// light/dark values, so no `dark:` variant is needed here.
const usageBreakdownConfig = [
  {
    className: "bg-q-blue",
    kind: "aiChat",
    label: "AI chat",
  },
  {
    className: "bg-q-cyan",
    kind: "aiMemory",
    label: "AI memory",
  },
  {
    className: "bg-q-blue",
    kind: "dictation",
    label: "Dictation",
  },
  {
    className: "bg-q-cyan",
    kind: "replySuggestion",
    label: "Reply suggestions",
  },
  {
    className: "bg-q-violet",
    kind: "semanticSearch",
    label: "History search",
  },
  {
    className: "bg-q-indigo",
    kind: "searchPreparation",
    label: "Search preparation",
  },
  {
    className: "bg-q-yellow",
    kind: "importance",
    label: "Important mail",
  },
  {
    className: "bg-q-blue",
    kind: "reminderSuggestion",
    label: "Reminder suggestions",
  },
  {
    className: "bg-q-yellow",
    kind: "usefulDetails",
    label: "Previous inbox details",
  },
  {
    className: "bg-q-pink",
    kind: "verificationCode",
    label: "Verification codes",
  },
  {
    className: "bg-q-purple",
    kind: "autoLabel",
    label: "Auto-label",
  },
  {
    className: "bg-q-red",
    kind: "mailAction",
    label: "Inbox actions",
  },
  {
    className: "bg-q-green",
    kind: "inboundMail",
    label: "Inbound mail",
  },
  {
    className: "bg-q-orange",
    kind: "outboundMail",
    label: "Outbound mail",
  },
  {
    className: "bg-q-gray",
    kind: "other",
    label: "Other",
  },
] as const;

type UsageOrganizations = NonNullable<
  UserBillingOverview["account"]["usage"]
>["organizations"];

const UsageBreakdown = ({
  breakdown,
  organizations,
}: {
  breakdown: {
    costCents: number;
    kind: (typeof usageBreakdownConfig)[number]["kind"];
  }[];
  organizations?: UsageOrganizations;
}) => {
  const costs = new Map(breakdown.map((item) => [item.kind, item.costCents]));
  const items = usageBreakdownConfig.map((item) => ({
    ...item,
    costCents: costs.get(item.kind) ?? 0,
  }));
  const totalCostCents = items.reduce(
    (total, item) => total + item.costCents,
    0
  );
  return (
    <div className="p-4">
      <p className="mb-2 text-caption text-muted-fg">
        Measured cost by activity
      </p>
      <div className="flex h-8 overflow-hidden rounded-xl bg-detail">
        <div className="flex h-full w-full overflow-hidden">
          {items.flatMap((item) => {
            if (item.costCents <= 0) {
              return [];
            }

            const percentage =
              totalCostCents > 0
                ? Math.round((item.costCents / totalCostCents) * 100)
                : 0;

            return [
              <Tooltip key={item.kind}>
                <TooltipTrigger
                  aria-label={`${item.label}, ${formatMoney(item.costCents)}`}
                  delay={0}
                  // oxlint-disable-next-line shadcn/no-arbitrary-values, shadcn/no-restyle -- Segments are measured per cost slice with a brightness hover.
                  className={`${item.className} min-w-1 transition-[filter] hover:brightness-110`}
                  // oxlint-disable-next-line shadcn/no-inline-styles -- Segment flex is measured from cost data.
                  style={{ flexBasis: 0, flexGrow: item.costCents }}
                />
                <TooltipContent
                  // oxlint-disable-next-line shadcn/no-restyle -- Usage tooltip keeps its card metrics.
                  className="min-w-40 px-3 py-2"
                >
                  <div className="flex items-center justify-between gap-5">
                    <span>{item.label}</span>
                    <span className="font-mono font-medium">
                      {moneyFormatter.format(item.costCents / centsPerDollar)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-muted-fg">
                    {percentage}% of measured cost
                  </p>
                  {organizations && (
                    <div className="mt-2 space-y-1">
                      {organizations.map((organization) => {
                        const contribution =
                          organization.breakdown.find(
                            (entry) => entry.kind === item.kind
                          )?.costCents ?? 0;
                        return (
                          <div
                            className="flex items-start justify-between gap-5"
                            key={organization.organizationId ?? "deleted"}
                          >
                            <span className="min-w-0 break-words">
                              {organization.organizationName}
                            </span>
                            <div className="shrink-0 text-right">
                              <p className="font-mono">
                                {formatMoney(contribution)}
                              </p>
                              <p className="text-muted-fg">
                                {formatMoney(organization.costCents)} team total
                              </p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </TooltipContent>
              </Tooltip>,
            ];
          })}
        </div>
      </div>

      <div className="mt-4 grid gap-x-5 gap-y-2 @sm:grid-cols-2 @md:grid-cols-3">
        {items.map((item) => (
          <div
            className="flex min-w-0 items-center gap-2 text-caption"
            key={item.kind}
          >
            <span
              className={`size-2 shrink-0 rounded-full ${item.className}`}
            />
            <span className="min-w-0 flex-1 truncate text-muted-fg">
              {item.label}
            </span>
            <span className="font-mono text-fg">
              {moneyFormatter.format(item.costCents / centsPerDollar)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};

export const ManagedUsageSummary = ({
  balance,
  includedUsageCents,
  organizations,
  rates,
  usage,
}: {
  balance?: {
    availableCents: number;
    coveredCents: number;
    heldCreditCents: number;
    heldUsageCents: number;
    unresolvedAiRequests: number;
  };
  includedUsageCents: number | null;
  organizations?: UsageOrganizations;
  rates?: Awaited<
    ReturnType<typeof rpc.organizationMailUsage.overview>
  >["managedUsageRates"];
  usage: Pick<
    Awaited<ReturnType<typeof rpc.organizationMailUsage.overview>>["usage"],
    "managedUsageCostCents" | "billableCostCents" | "breakdown"
  >;
}) => {
  const managedUsageCostCents = usage.managedUsageCostCents ?? 0;
  const usagePercent =
    balance !== undefined &&
    includedUsageCents !== null &&
    includedUsageCents > 0
      ? Math.min(
          100,
          Math.round((balance.coveredCents / includedUsageCents) * 100)
        )
      : 0;
  return (
    <Surface
      // oxlint-disable-next-line shadcn/no-restyle -- Flow and gap arrange the groups without changing the shared surface appearance.
      className="flex flex-col gap-2"
      padding="compact"
    >
      <Surface chrome="inset" variant="detail">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <Text family="mono" size="metric" weight="medium">
              {formatMoney(managedUsageCostCents)}
            </Text>
            <p className="mt-1 text-caption text-muted-fg">
              measured cost this period
            </p>
          </div>
          {includedUsageCents === null ? (
            <div className="space-y-2 text-right">
              <Pill tone="green">Unlimited</Pill>
              <p className="text-caption text-muted-fg">No usage charges</p>
            </div>
          ) : (
            <p className="text-right text-caption text-muted-fg">
              {formatMoney(includedUsageCents)} monthly usage balance
              <br />
              {formatMoney(usage.billableCostCents)} recorded overage
            </p>
          )}
        </div>
      </Surface>

      {balance !== undefined && (
        <Surface chrome="inset" variant="detail">
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-body-sm">
            <span>{formatMoney(balance.coveredCents)} paid from credits</span>
            <span>{formatMoney(balance.heldCreditCents)} credits held</span>
            <span>{formatMoney(balance.availableCents)} credits available</span>
            {balance.heldUsageCents > balance.heldCreditCents && (
              <span>{formatMoney(balance.heldUsageCents)} in total holds</span>
            )}
          </div>
          {balance.unresolvedAiRequests > 0 && (
            <p className="mt-2 text-caption text-muted-fg">
              Pending AI usage settles when the final cost is confirmed. Contact
              support if an interrupted request keeps funds held.
            </p>
          )}
        </Surface>
      )}

      <UsageBreakdown
        breakdown={usage.breakdown}
        organizations={organizations}
      />

      {balance !== undefined && (
        <Progress
          aria-label="Included credits used"
          className="sr-only"
          max={100}
          value={usagePercent}
        >
          <ProgressTrack>
            <ProgressIndicator />
          </ProgressTrack>
        </Progress>
      )}
      {organizations && organizations.length > 0 && (
        <Surface chrome="inset" variant="detail">
          <p className="mb-3 text-caption text-muted-fg">Usage by team</p>
          <div className="space-y-2">
            {organizations.map((organization) => (
              <Tooltip key={organization.organizationId ?? "deleted"}>
                <TooltipTrigger
                  delay={0}
                  // oxlint-disable-next-line shadcn/no-restyle -- The data row is the focusable tooltip target and owns no shared control treatment.
                  className="flex w-full items-start justify-between gap-4 text-body-sm"
                >
                  <span className="min-w-0 break-words">
                    {organization.organizationName}
                  </span>
                  <span className="shrink-0 font-mono">
                    {formatMoney(organization.costCents)}
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  <p className="mb-2 font-medium">
                    {organization.organizationName}
                  </p>
                  <div className="space-y-1">
                    {usageBreakdownConfig.map((category) => {
                      const cost =
                        organization.breakdown.find(
                          (item) => item.kind === category.kind
                        )?.costCents ?? 0;
                      return cost > 0 ? (
                        <div
                          className="flex justify-between gap-5"
                          key={category.kind}
                        >
                          <span>{category.label}</span>
                          <span className="font-mono">{formatMoney(cost)}</span>
                        </div>
                      ) : null;
                    })}
                    <div className="flex justify-between gap-5 font-medium">
                      <span>Total</span>
                      <span className="font-mono">
                        {formatMoney(organization.costCents)}
                      </span>
                    </div>
                  </div>
                </TooltipContent>
              </Tooltip>
            ))}
          </div>
        </Surface>
      )}
      {rates && (
        <Surface chrome="inset" variant="detail">
          <div className="grid gap-4 @md:grid-cols-3">
            <Price
              label="Outgoing recipients and incoming messages"
              suffix="/ 1K"
              value={rates.messagesPerThousandUsd}
            />
            <Price
              label="Attachment data"
              suffix="/ GB"
              value={rates.attachmentDataPerGbUsd}
            />
            <Price
              label="Incoming message data"
              suffix="/ 1K × 256 KiB"
              value={rates.inboundProcessingPerThousandUsd}
            />
          </div>
        </Surface>
      )}
    </Surface>
  );
};

const TeamSpendingSettings = ({
  canManageOrganizationMailUsage,
  organizationId,
  settings,
}: {
  canManageOrganizationMailUsage: boolean;
  organizationId: string;
  settings: Awaited<
    ReturnType<typeof rpc.organizationMailUsage.overview>
  >["settings"];
}) => {
  const queryClient = useQueryClient();
  const [overageEnabled, setOverageEnabled] = useState(settings.overageEnabled);
  const [limitDollars, setLimitDollars] = useState(
    settings.monthlyOverageLimitCents === null
      ? null
      : settings.monthlyOverageLimitCents / centsPerDollar
  );
  const limitCents =
    limitDollars === null ? null : Math.round(limitDollars * centsPerDollar);
  const updateQuery = async () => {
    await queryClient.invalidateQueries({
      queryKey: getOrganizationMailUsageQueryKey(organizationId),
    });
  };
  const mutation = useMutation({
    ...orpc.organizationMailUsage.updateSettings.mutationOptions(),
    onError: (error) => {
      toastError(error, {
        boundary: "mail-usage",
        fallback: "Could not update spending limits.",
      });
      void updateQuery();
    },
    onSuccess: async (overview) => {
      queryClient.setQueryData(
        getOrganizationMailUsageQueryKey(organizationId),
        overview
      );
      await updateQuery();
      toast.success("Team spending limits saved.");
    },
  });
  const changedOverage = overageEnabled !== settings.overageEnabled;
  const changedLimit = limitCents !== settings.monthlyOverageLimitCents;
  return (
    <Fieldset bare disabled={mutation.isPending}>
      <SettingsCard>
        <SettingsInsetRows>
          <SettingsInsetRow className="justify-between">
            <SettingsRowText
              className="max-w-xl"
              title={
                <label htmlFor="managed-overage-toggle">
                  Allow team overage
                </label>
              }
            >
              <span>
                Let this team use paid overage when the billing account allows
                it.
              </span>
            </SettingsRowText>
            <Switch
              checked={overageEnabled}
              className="shrink-0"
              disabled={!canManageOrganizationMailUsage}
              id="managed-overage-toggle"
              onCheckedChange={setOverageEnabled}
            >
              <SwitchThumb />
            </Switch>
          </SettingsInsetRow>

          <SettingsInsetFieldRow>
            <SettingsRowText
              className="max-w-xl"
              title="Team monthly overage limit"
            >
              <span>
                An additional safety limit for this team. The account limit
                still applies.
              </span>
            </SettingsRowText>

            <div className="flex items-center gap-2">
              <NumberField
                disabled={!canManageOrganizationMailUsage || !overageEnabled}
                format={{
                  currency: "USD",
                  maximumFractionDigits: 2,
                  minimumFractionDigits: 2,
                  style: "currency",
                }}
                max={MAX_OVERAGE_LIMIT_CENTS / centsPerDollar}
                min={0}
                onValueChange={setLimitDollars}
                step={5}
                value={limitDollars}
              >
                <NumberFieldGroup className="w-44">
                  <NumberFieldDecrement />
                  <NumberFieldInput
                    aria-label="Monthly overage limit"
                    // oxlint-disable-next-line shadcn/no-restyle -- Limit reads as a numeral.
                    className="font-mono"
                    placeholder="No limit"
                  />
                  <NumberFieldIncrement />
                </NumberFieldGroup>
              </NumberField>
              <Button
                disabled={
                  !canManageOrganizationMailUsage ||
                  !overageEnabled ||
                  limitDollars === null
                }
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
          {canManageOrganizationMailUsage && (
            <SettingsInsetRow>
              <ActionFooter>
                <Button
                  disabled={
                    (!changedOverage && !changedLimit) || mutation.isPending
                  }
                  onClick={() => {
                    mutation.mutate({
                      organizationId,
                      spending: {
                        expectedRevision: settings.revision,
                        monthlyOverageLimitCents: changedLimit
                          ? limitCents
                          : undefined,
                        overageEnabled: changedOverage
                          ? overageEnabled
                          : undefined,
                      },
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

const ManagedUsageSettingsForm = ({
  canManageOrganizationMailUsage,
  organizationId,
  overview,
}: {
  canManageOrganizationMailUsage: boolean;
  organizationId: string;
  overview: Awaited<ReturnType<typeof rpc.organizationMailUsage.overview>>;
}) => {
  const includedUsageCents = overview.includedManagedUsageCents ?? 0;
  const periodStart = formatPeriodDate(overview.period.start);
  const periodEnd = formatPeriodDate(overview.period.end);

  return (
    <SettingsSection
      title={
        overview.hasUnlimitedAccess
          ? "Team usage"
          : "Team usage & safety limits"
      }
      description={
        periodStart !== null && periodEnd !== null
          ? `${periodStart} to ${periodEnd}`
          : undefined
      }
    >
      <ManagedUsageSummary
        includedUsageCents={
          overview.hasUnlimitedAccess ? null : includedUsageCents
        }
        rates={overview.managedUsageRates}
        usage={overview.usage}
      />

      {!overview.hasUnlimitedAccess && (
        <TeamSpendingSettings
          canManageOrganizationMailUsage={canManageOrganizationMailUsage}
          key={overview.settings.revision ?? "initial"}
          organizationId={organizationId}
          settings={overview.settings}
        />
      )}

      {!overview.hasUnlimitedAccess && !canManageOrganizationMailUsage && (
        <p className="px-4 pt-1 pb-3 text-caption text-muted-fg @md:px-6">
          Only admins and owners can change team credit settings.
        </p>
      )}
    </SettingsSection>
  );
};

export const OrganizationMailUsageSettings = ({
  billingAccessUnknown,
  billingPending,
  canManageOrganizationMailUsage,
  canUseOrganizationMail,
  organizationId,
}: {
  billingAccessUnknown: boolean;
  billingPending: boolean;
  canManageOrganizationMailUsage: boolean;
  canUseOrganizationMail: boolean;
  organizationId: string;
}) => {
  const {
    data: usage,
    error: usageError,
    isError: isUsageError,
    isPending: isUsagePending,
  } = useQuery(
    organizationMailUsageQueryOptions(organizationId, canUseOrganizationMail)
  );

  if (billingPending) {
    return <ManagedUsageLoading message="Loading billing access…" />;
  }

  if (billingAccessUnknown) {
    return <ManagedUsageUnavailable message="Could not load billing access." />;
  }

  if (!canUseOrganizationMail) {
    return <ManagedUsageUnavailable message="Available with Team billing." />;
  }

  if (isUsagePending) {
    return <ManagedUsageLoading message="Loading usage…" />;
  }

  if (isUsageError) {
    return (
      <ManagedUsageUnavailable
        message={usageError.message ?? "Could not load Managed Usage."}
      />
    );
  }

  if (!usage.hasAccess) {
    return <ManagedUsageUnavailable message="Available with Team billing." />;
  }

  return (
    <ManagedUsageSettingsForm
      canManageOrganizationMailUsage={canManageOrganizationMailUsage}
      key={organizationId}
      organizationId={organizationId}
      overview={usage}
    />
  );
};
