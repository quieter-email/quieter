"use client";

import { Loading03Icon } from "@hugeicons/core-free-icons";
import { mailFeatures } from "@quieter/app/env";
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
import { MAX_TOP_UP_LIMIT_CENTS } from "@quieter/billing/plans";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@quieter/ui/collapsible";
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
import {
  SharedTooltip,
  SharedTooltipTrigger,
  useSharedTooltip,
} from "@quieter/ui/tooltip";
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
  <section className={settingsSurfaceVariants({ variant: "padding" })}>
    <SettingsRowText title="Usage">
      <span className="inline-flex items-center gap-2">
        <Icon aria-hidden animation="spin" icon={Loading03Icon} />
        {message}
      </span>
    </SettingsRowText>
  </section>
);

const ManagedUsageUnavailable = ({ message }: { message: string }) => (
  <section className={settingsSurfaceVariants({ variant: "padding" })}>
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
const usageCategories = [
  { className: "bg-q-blue", id: "assistant", label: "Assistant" },
  { className: "bg-q-purple", id: "search", label: "Search" },
  { className: "bg-q-yellow", id: "inbox", label: "Inbox automation" },
  { className: "bg-q-green", id: "mail", label: "Mail delivery" },
  { className: "bg-q-gray", id: "other", label: "Other" },
] as const;

const usageActivities = [
  { category: "assistant", kind: "aiChat", label: "AI chat" },
  { category: "assistant", kind: "aiMemory", label: "AI memory" },
  { category: "assistant", kind: "dictation", label: "Dictation" },
  {
    category: "assistant",
    kind: "replySuggestion",
    label: "Reply suggestions",
  },
  { category: "search", kind: "semanticSearch", label: "History search" },
  {
    category: "search",
    kind: "searchPreparation",
    label: "Search preparation",
  },
  { category: "inbox", kind: "importance", label: "Important mail" },
  { category: "inbox", kind: "autoLabel", label: "Auto-label" },
  { category: "inbox", kind: "mailAction", label: "Inbox actions" },
  {
    category: "inbox",
    kind: "reminderSuggestion",
    label: "Reminder suggestions",
  },
  { category: "inbox", kind: "usefulDetails", label: "Previous inbox details" },
  { category: "inbox", kind: "verificationCode", label: "Verification codes" },
  { category: "mail", kind: "inboundMail", label: "Inbound mail" },
  { category: "mail", kind: "outboundMail", label: "Outbound mail" },
  { category: "other", kind: "other", label: "Other" },
] as const satisfies readonly {
  category: (typeof usageCategories)[number]["id"];
  kind: string;
  label: string;
}[];

type UsageOrganizations = NonNullable<
  UserBillingOverview["account"]["usage"]
>["organizations"];

type UsageCategory = {
  activities: { costCents: number; kind: string; label: string }[];
  costCents: number;
  label: string;
};

const UsageBreakdown = ({
  breakdown,
  organizations,
}: {
  breakdown: {
    costCents: number;
    kind: (typeof usageActivities)[number]["kind"];
  }[];
  organizations?: UsageOrganizations;
}) => {
  const tooltip = useSharedTooltip<UsageCategory>();
  const costs = new Map(breakdown.map((item) => [item.kind, item.costCents]));
  const showTeamSplit = organizations !== undefined && organizations.length > 1;
  const categories = usageCategories
    .map((category) => {
      const activities = usageActivities
        .filter((activity) => activity.category === category.id)
        .map((activity) => ({
          ...activity,
          costCents: costs.get(activity.kind) ?? 0,
          teams: showTeamSplit
            ? organizations.flatMap((organization) => {
                const costCents =
                  organization.breakdown.find(
                    (entry) => entry.kind === activity.kind
                  )?.costCents ?? 0;
                return costCents > 0
                  ? [
                      {
                        costCents,
                        id: organization.organizationId ?? "deleted",
                        name: organization.organizationName,
                      },
                    ]
                  : [];
              })
            : [],
        }));
      return {
        ...category,
        activities,
        costCents: activities.reduce(
          (total, activity) => total + activity.costCents,
          0
        ),
      };
    })
    .filter(
      (category) =>
        mailFeatures.assistant ||
        category.costCents > 0 ||
        category.id === "mail" ||
        category.id === "other"
    );
  const totalCostCents = categories.reduce(
    (total, category) => total + category.costCents,
    0
  );
  return (
    <div className="p-4">
      <p className="mb-2 text-caption text-muted-fg">
        Measured cost by activity
      </p>
      <div className="flex h-8 overflow-hidden rounded-xl bg-detail">
        <div className="flex h-full w-full overflow-hidden">
          {categories.map((category) =>
            category.costCents > 0 ? (
              <SharedTooltipTrigger
                aria-label={`${category.label}, ${formatMoney(category.costCents)}`}
                // oxlint-disable-next-line shadcn/no-arbitrary-values, shadcn/no-restyle, shadcn/require-static-classes -- Segments are measured per cost slice with a brightness hover.
                className={`${category.className} min-w-1 transition-[filter] hover:brightness-110`}
                handle={tooltip}
                key={category.id}
                payload={category}
                // oxlint-disable-next-line shadcn/no-inline-styles -- Segment flex is measured from cost data.
                style={{ flexBasis: 0, flexGrow: category.costCents }}
              />
            ) : null
          )}
        </div>
      </div>
      <SharedTooltip handle={tooltip}>
        {(category) => (
          <div className="min-w-34">
            <div className="flex items-center justify-between gap-5">
              <span>{category.label}</span>
              <span className="font-mono font-medium">
                {formatMoney(category.costCents)}
              </span>
            </div>
            <p className="mt-0.5 text-muted-fg">
              {Math.round((category.costCents / totalCostCents) * 100)}% of
              measured cost
            </p>
            <div className="mt-2 space-y-1">
              {category.activities.map((activity) =>
                activity.costCents > 0 ? (
                  <div
                    className="flex justify-between gap-5"
                    key={activity.kind}
                  >
                    <span className="text-muted-fg">{activity.label}</span>
                    <span className="font-mono">
                      {formatMoney(activity.costCents)}
                    </span>
                  </div>
                ) : null
              )}
            </div>
          </div>
        )}
      </SharedTooltip>

      <div className="mt-4 grid gap-x-5 gap-y-2 @md:grid-cols-2 @2xl:grid-cols-3">
        {categories.map((category) => (
          <div
            className="flex min-w-0 items-center gap-2 text-caption"
            key={category.id}
          >
            <span
              className={`size-2 shrink-0 rounded-full ${category.className}`}
            />
            <span className="min-w-0 flex-1 truncate text-muted-fg">
              {category.label}
            </span>
            <span className="font-mono text-fg">
              {formatMoney(category.costCents)}
            </span>
          </div>
        ))}
      </div>

      <Collapsible>
        <CollapsibleTrigger className="mt-3" variant="text">
          All activities
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="gap-x-5 pt-3 @md:columns-2">
            {categories.map((category) => (
              <section
                aria-label={category.label}
                className="mb-4 break-inside-avoid"
                key={category.id}
              >
                <div className="flex items-center gap-2 text-caption font-medium">
                  <span
                    className={`size-2 shrink-0 rounded-full ${category.className}`}
                  />
                  <span className="min-w-0 flex-1 truncate text-fg">
                    {category.label}
                  </span>
                  <span className="font-mono text-fg">
                    {formatMoney(category.costCents)}
                  </span>
                </div>
                {(category.activities.length > 1 ||
                  category.activities.some(
                    (activity) => activity.teams.length > 0
                  )) && (
                  <ul className="mt-1.5 space-y-1.5 ps-4 text-caption">
                    {category.activities.map((activity) => (
                      <li key={activity.kind}>
                        {category.activities.length > 1 && (
                          <div className="flex items-start gap-3">
                            <span className="min-w-0 flex-1 break-words text-muted-fg">
                              {activity.label}
                            </span>
                            <span className="font-mono text-fg">
                              {formatMoney(activity.costCents)}
                            </span>
                          </div>
                        )}
                        {activity.teams.length > 0 && (
                          <dl
                            className={cn("space-y-0.5 text-muted-fg", {
                              "mt-0.5 ps-3": category.activities.length > 1,
                            })}
                          >
                            {activity.teams.map((team) => (
                              <div
                                className="flex items-start gap-3"
                                key={team.id}
                              >
                                <dt className="min-w-0 flex-1 break-words">
                                  {team.name}
                                </dt>
                                <dd className="font-mono">
                                  {formatMoney(team.costCents)}
                                </dd>
                              </div>
                            ))}
                          </dl>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>
        </CollapsiblePanel>
      </Collapsible>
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
  const teamTooltip =
    useSharedTooltip<NonNullable<UsageOrganizations>[number]>();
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
      className="@container flex flex-col gap-2"
      padding="compact"
    >
      <Surface chrome="inset" variant="detail">
        <div className="flex flex-col gap-3 @md:flex-row @md:items-end @md:justify-between">
          <div>
            <Text size="title" weight="medium">
              <span className="tabular-nums">
                {formatMoney(managedUsageCostCents)}
              </span>
            </Text>
            <p className="mt-1 text-caption text-muted-fg">
              measured cost this period
            </p>
          </div>
          {includedUsageCents === null ? (
            <div className="space-y-2 @md:text-right">
              <Pill tone="green">Unlimited</Pill>
              <p className="text-caption text-muted-fg">No usage charges</p>
            </div>
          ) : (
            <p className="text-caption text-muted-fg @md:text-right">
              {formatMoney(includedUsageCents)} monthly usage balance
              <br />
              {formatMoney(usage.billableCostCents)} beyond the balance
            </p>
          )}
        </div>
      </Surface>

      {balance !== undefined && (
        <Surface chrome="inset" variant="detail">
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-body-sm">
            <span>{formatMoney(balance.coveredCents)} plan credits used</span>
            <span>
              {formatMoney(balance.heldCreditCents)} plan credits held
            </span>
            <span>{formatMoney(balance.availableCents)} plan credits left</span>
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
              <SharedTooltipTrigger
                handle={teamTooltip}
                key={organization.organizationId ?? "deleted"}
                payload={organization}
                // oxlint-disable-next-line shadcn/no-restyle -- The data row is the focusable tooltip target and owns no shared control treatment.
                className="flex w-full items-start justify-between gap-4 text-body-sm"
              >
                <span className="min-w-0 break-words">
                  {organization.organizationName}
                </span>
                <span className="shrink-0 font-mono">
                  {formatMoney(organization.costCents)}
                </span>
              </SharedTooltipTrigger>
            ))}
          </div>
          <SharedTooltip handle={teamTooltip}>
            {(organization) => (
              <>
                <p className="mb-2 font-medium">
                  {organization.organizationName}
                </p>
                <div className="space-y-1">
                  {usageActivities.map((activity) => {
                    const cost =
                      organization.breakdown.find(
                        (item) => item.kind === activity.kind
                      )?.costCents ?? 0;
                    return cost > 0 ? (
                      <div
                        className="flex justify-between gap-5"
                        key={activity.kind}
                      >
                        <span>{activity.label}</span>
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
              </>
            )}
          </SharedTooltip>
        </Surface>
      )}
      {rates && (
        <Surface chrome="inset" variant="detail">
          <div className="grid items-end gap-4 @2xl:grid-cols-3">
            <Price
              label="Outgoing recipients and incoming messages"
              suffix="/ 1K"
              value={rates.messagesPerThousandUsd}
            />
            <Price
              label="Outgoing message data"
              suffix="/ GB"
              value={rates.outgoingDataPerGbUsd}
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
  canRaiseLimits,
  organizationId,
  settings,
}: {
  canManageOrganizationMailUsage: boolean;
  canRaiseLimits: boolean;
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
                  Use added credits
                </label>
              }
            >
              <span>
                Let this team use credits added by the billing owner after the
                monthly balance runs out.
              </span>
            </SettingsRowText>
            <Switch
              checked={overageEnabled}
              className="shrink-0"
              disabled={
                !canManageOrganizationMailUsage ||
                (!canRaiseLimits && !settings.overageEnabled)
              }
              id="managed-overage-toggle"
              onCheckedChange={setOverageEnabled}
            >
              <SwitchThumb />
            </Switch>
          </SettingsInsetRow>

          <SettingsInsetFieldRow>
            <SettingsRowText
              className="max-w-xl"
              title="Monthly limit for added credits"
            >
              <span>
                The most this team can use from added credits each month.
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
                max={
                  (canRaiseLimits
                    ? MAX_TOP_UP_LIMIT_CENTS
                    : (settings.monthlyOverageLimitCents ??
                      MAX_TOP_UP_LIMIT_CENTS)) / centsPerDollar
                }
                min={0}
                onValueChange={setLimitDollars}
                step={5}
                value={limitDollars}
              >
                <NumberFieldGroup className="w-44">
                  <NumberFieldDecrement />
                  <NumberFieldInput
                    aria-label="Monthly limit for added credits"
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
                  limitDollars === null ||
                  (!canRaiseLimits &&
                    settings.monthlyOverageLimitCents !== null)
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
          canRaiseLimits={overview.canRaiseLimits}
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
      {!overview.hasUnlimitedAccess &&
        canManageOrganizationMailUsage &&
        !overview.canRaiseLimits && (
          <p className="px-4 pt-1 pb-3 text-caption text-muted-fg @md:px-6">
            You can lower these limits. Only the billing owner can raise them.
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
