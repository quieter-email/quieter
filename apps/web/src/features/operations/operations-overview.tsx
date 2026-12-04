import { ORPCError } from "@orpc/client";
import { orpc } from "@quieter/app/lib/orpc";
import type { rpc } from "@quieter/app/lib/orpc";
import { BarChart } from "@quieter/ui/bar-chart";
import type { BarChartPoint, BarChartSeries } from "@quieter/ui/bar-chart";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { CompositionChart } from "@quieter/ui/composition-chart";
import { DatePicker } from "@quieter/ui/date-picker";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectList,
  SelectScrollDownArrow,
  SelectScrollUpArrow,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { Surface } from "@quieter/ui/surface";
import { Text } from "@quieter/ui/text";
import { Toggle, ToggleGroup } from "@quieter/ui/toggle";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import type { CSSProperties, ReactElement } from "react";

type Overview = Awaited<ReturnType<typeof rpc.operations.overview>>;
type Period = Parameters<typeof rpc.operations.overview>[0];
type PresetDays = Extract<Period, { days: unknown }>["days"];
type CustomPeriod = Extract<Period, { from: string }>;
type ActivityKey = Exclude<
  keyof Overview["buckets"][number],
  "startDate" | "endDate"
>;
type ActivitySeries = BarChartSeries & { key: ActivityKey };
type ActivityView = (typeof activityViews)[number]["value"];

const presets = [
  { days: 1, label: "Today" },
  { days: 7, label: "Last 7 days" },
  { days: 14, label: "Last 14 days" },
  { days: 30, label: "Last 30 days" },
  { days: 90, label: "Last 90 days" },
  { days: 180, label: "Last 180 days" },
  { days: 365, label: "Last 365 days" },
  { days: "mtd", label: "Month to date" },
  { days: "ytd", label: "Year to date" },
  { days: "all", label: "All time" },
] as const satisfies readonly { days: PresetDays; label: string }[];
const customValue = "custom";
const periodOptions = [
  ...presets.map(({ days, label }) => ({ label, value: String(days) })),
  { label: "Custom range", value: customValue },
];

const activityViews = [
  { label: "Bars", value: "bars" },
  { label: "Running total", value: "running" },
  { label: "Table", value: "table" },
] as const;

const chartSkeletonHeights = [42, 68, 51, 84, 60, 47, 76, 55];
const pulseClass =
  "animate-pulse rounded-md bg-muted motion-reduce:animate-none";
const shortDate = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const mediumDate = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
  year: "numeric",
});
const multiYearDate = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
  year: "2-digit",
});
const longDate = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
  year: "numeric",
});

const activityCharts: {
  description: string;
  series: ActivitySeries[];
  title: string;
}[] = [
  {
    description:
      "Waitlist signups and accounts that still exist, grouped by signup date.",
    series: [
      {
        color: "var(--q-blue)",
        key: "retainedAccounts",
        label: "Accounts still present",
      },
      {
        color: "var(--q-purple)",
        key: "waitlistSignups",
        label: "Waitlist signups",
      },
    ],
    title: "Growth",
  },
  {
    description:
      "Onboarding and creation dates for accounts and mailboxes still present.",
    series: [
      {
        color: "var(--q-blue)",
        key: "onboardingCompletions",
        label: "Onboarding completed",
      },
      {
        color: "var(--q-purple)",
        key: "mailboxesCreated",
        label: "Mailboxes created",
      },
    ],
    title: "Onboarding and mailboxes",
  },
  {
    description: "Waitlist approvals and the approval notices recorded sent.",
    series: [
      {
        color: "var(--q-cyan)",
        key: "waitlistApprovals",
        label: "Approvals",
      },
      {
        color: "var(--q-purple)",
        key: "waitlistNoticesSent",
        label: "Notices recorded sent",
      },
    ],
    title: "Waitlist follow-up",
  },
  {
    description: "Incoming messages and outgoing recipients on managed mail.",
    series: [
      {
        color: "var(--q-cyan)",
        key: "managedInboundMessages",
        label: "Incoming messages",
      },
      {
        color: "var(--q-blue)",
        key: "managedOutboundRecipients",
        label: "Outgoing recipients",
      },
    ],
    title: "Managed mail",
  },
  {
    description: "AI usage events recorded for billing.",
    series: [
      {
        color: "var(--q-purple)",
        key: "aiUsageEvents",
        label: "AI usage events",
      },
    ],
    title: "AI activity",
  },
  {
    description: "Credits used, including usage covered by a plan.",
    series: [
      {
        color: "var(--q-pink)",
        key: "aiUsageCredits",
        label: "Credits used",
        valueFormat: { maximumFractionDigits: 6 },
      },
    ],
    title: "AI credit usage",
  },
];

const mailboxDescription =
  "Current mailboxes created in the selected period, including disconnected mailboxes.";
const subscriptionDescription =
  "Current active and trial subscriptions created in the selected period, by plan.";

const chartPoints = (
  { buckets, endDate, startDate }: Overview,
  series: ActivitySeries[]
): BarChartPoint[] => {
  const axisDate =
    startDate.slice(0, 4) === endDate.slice(0, 4) ? shortDate : multiYearDate;
  return buckets.map(({ startDate: from, endDate: to, ...values }) => {
    const first = new Date(from);
    const last = new Date(to);
    return {
      label:
        from === to
          ? longDate.format(first)
          : longDate.formatRange(first, last),
      shortLabel: axisDate.format(first),
      values: Object.fromEntries(series.map(({ key }) => [key, values[key]])),
    };
  });
};

const runningTotals = (points: BarChartPoint[]): BarChartPoint[] => {
  const totals: Record<string, number> = {};
  return points.map((point) => ({
    ...point,
    values: Object.fromEntries(
      Object.entries(point.values).map(([key, value]) => {
        totals[key] = (totals[key] ?? 0) + value;
        return [key, totals[key]];
      })
    ),
  }));
};

const periodBounds = ({ endDate, startDate }: Overview) =>
  `${
    startDate === endDate
      ? mediumDate.format(new Date(startDate))
      : mediumDate.formatRange(new Date(startDate), new Date(endDate))
  }, UTC`;

const activityCaption = (bucketSize: number) => {
  const grouping =
    bucketSize === 1 ? "Daily" : `Up to ${bucketSize} days per group`;
  return `${grouping}, UTC`;
};

type SkeletonStyle = CSSProperties & { "--skeleton-size"?: string };

const ChartSkeleton = ({ label }: { label: string }) => (
  <output aria-label={label} className="flex h-48 items-end gap-2">
    <span className="sr-only">{label}</span>
    {chartSkeletonHeights.map((height) => (
      <span
        aria-hidden
        className={cn(pulseClass, "h-(--skeleton-size) w-full rounded-t-sm")}
        key={height}
        style={{ "--skeleton-size": `${height}%` } as SkeletonStyle}
      />
    ))}
  </output>
);

const MetricSkeleton = ({ label }: { label: string }) => (
  <output aria-label={label} className="block">
    <span className="sr-only">{label}</span>
    <span aria-hidden className={cn(pulseClass, "block h-8 w-16")} />
  </output>
);

const MixSkeleton = ({ label }: { label: string }) => (
  <output aria-label={label} className="block space-y-4">
    <span className="sr-only">{label}</span>
    <span aria-hidden className={cn(pulseClass, "block h-2.5 w-full")} />
    <span className="block space-y-2">
      {["mix-a", "mix-b", "mix-c"].map((key) => (
        <span
          aria-hidden
          className={cn(pulseClass, "block h-4 w-full")}
          key={key}
        />
      ))}
    </span>
  </output>
);

const BreakdownCard = ({
  children,
  description,
  failed,
  label,
  loading,
}: {
  children: ReactElement | null;
  description: string;
  failed: boolean;
  label: string;
  loading: boolean;
}) => {
  if (loading) {
    return (
      <Surface className="min-w-0" padding="comfortable">
        <div className="space-y-4">
          <header className="space-y-1">
            <Text as="h3" size="sm" weight="medium">
              {label}
            </Text>
            <Text size="caption" tone="muted">
              {description}
            </Text>
          </header>
          <MixSkeleton label={`Loading ${label}`} />
        </div>
      </Surface>
    );
  }
  if (failed) {
    return (
      <Surface className="min-w-0" padding="comfortable">
        <Text size="caption" tone="muted">
          {label} didn’t load.
        </Text>
      </Surface>
    );
  }
  return children;
};

const ActivityTable = ({
  points,
  series,
  title,
}: {
  points: BarChartPoint[];
  series: ActivitySeries[];
  title: string;
}) => {
  const cell = "py-1.5 pl-3 text-right font-normal";
  return (
    <section
      aria-label={`${title} by date`}
      className="max-h-64 overflow-auto rounded-md focus-visible:outline-1 focus-visible:outline-ring"
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Scrollable data region must be reachable by keyboard.
      tabIndex={0}
    >
      <table className="w-full text-caption tabular-nums">
        <caption className="sr-only">
          {title} by date, with totals for the selected period
        </caption>
        <thead className="sticky top-0 bg-section text-muted-fg">
          <tr>
            <th className="py-1.5 pr-3 text-left font-normal" scope="col">
              Date
            </th>
            {series.map(({ key, label }) => (
              <th className={cell} key={key} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {points.map((point) => (
            <tr className="border-t border-border" key={point.label}>
              <th className="py-1.5 pr-3 text-left font-normal" scope="row">
                {point.label}
              </th>
              {series.map(({ key, valueFormat }) => (
                <td className={cell} key={key}>
                  {(point.values[key] ?? 0).toLocaleString(
                    undefined,
                    valueFormat
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot className="sticky bottom-0 bg-section">
          <tr className="border-t border-border">
            <th className="py-1.5 pr-3 text-left font-medium" scope="row">
              Period total
            </th>
            {series.map(({ key, valueFormat }) => (
              <td className={cn(cell, "font-medium")} key={key}>
                {points
                  .reduce((total, point) => total + (point.values[key] ?? 0), 0)
                  .toLocaleString(undefined, valueFormat)}
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </section>
  );
};

const ActivityChartBody = ({
  data,
  failed,
  loading,
  series,
  title,
  view,
}: {
  data: Overview | undefined;
  failed: boolean;
  loading: boolean;
  series: ActivitySeries[];
  title: string;
  view: ActivityView;
}) => {
  if (loading) {
    return <ChartSkeleton label={`Loading ${title}`} />;
  }
  if (failed || data === undefined) {
    return (
      <Text size="caption" tone="muted">
        This chart didn’t load.
      </Text>
    );
  }
  const points = chartPoints(data, series);
  if (view === "table") {
    return <ActivityTable points={points} series={series} title={title} />;
  }
  return view === "running" ? (
    <BarChart
      data={runningTotals(points)}
      label={`${title}, running total`}
      series={series}
    />
  ) : (
    <BarChart data={points} label={title} series={series} />
  );
};

const CurrentTotals = ({
  failed,
  kpis,
}: {
  failed: boolean;
  kpis: Overview["kpis"] | undefined;
}) => {
  const totals = [
    {
      caption:
        kpis === undefined
          ? "Finished onboarding"
          : `${kpis.completedOnboardingUsers.toLocaleString()} finished onboarding`,
      label: "Accounts",
      value: kpis?.totalUsers,
    },
    {
      caption: "Across all mailbox types",
      label: "Connected mailboxes",
      value: kpis?.connectedMailboxes,
    },
    {
      caption: "Includes trials",
      label: "Active subscriptions",
      value: kpis?.activeSubscriptions,
    },
    {
      caption:
        kpis === undefined
          ? "Approved, awaiting notice"
          : `${kpis.waitlistAwaitingNotice.toLocaleString()} approved, awaiting notice`,
      label: "Waitlist awaiting approval",
      value: kpis?.waitlistPending,
    },
  ];
  return (
    <Surface padding="comfortable">
      <section aria-labelledby="operations-totals" className="space-y-3">
        <Text as="h2" id="operations-totals" size="sm" weight="medium">
          Current totals
        </Text>
        <dl className="grid grid-cols-2 gap-5 sm:grid-cols-4">
          {totals.map(({ caption, label, value }) => (
            <div className="min-w-0 space-y-1" key={label}>
              <dt className="text-caption text-muted-fg">{label}</dt>
              <dd className="text-metric tabular-nums">
                {value === undefined && failed ? (
                  <Text as="span" size="caption" tone="muted">
                    Unavailable
                  </Text>
                ) : null}
                {value === undefined && !failed ? (
                  <MetricSkeleton label={`Loading ${label}`} />
                ) : null}
                {value?.toLocaleString()}
              </dd>
              <dd className="text-micro text-muted-fg">{caption}</dd>
            </div>
          ))}
        </dl>
      </section>
    </Surface>
  );
};

const CustomPeriodForm = ({
  applied,
  draft,
  onApply,
  onDraftChange,
  today,
}: {
  applied: Period;
  draft: CustomPeriod;
  onApply: () => void;
  onDraftChange: (draft: CustomPeriod) => void;
  today: string;
}) => {
  const fromId = useId();
  const toId = useId();
  const valid =
    draft.from !== "" && draft.from <= draft.to && draft.to <= today;
  const unchanged =
    "from" in applied && applied.from === draft.from && applied.to === draft.to;
  return (
    <form
      aria-label="Custom reporting period"
      className="flex flex-wrap items-center gap-x-3 gap-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid && !unchanged) {
          onApply();
        }
      }}
    >
      <div className="flex items-center gap-2">
        <label className="text-caption text-muted-fg" htmlFor={fromId}>
          From
        </label>
        <DatePicker
          className="w-36"
          id={fromId}
          max={draft.to}
          onValueChange={(from) => {
            onDraftChange({ ...draft, from });
          }}
          required
          value={draft.from}
        />
      </div>
      <div className="flex items-center gap-2">
        <label className="text-caption text-muted-fg" htmlFor={toId}>
          To
        </label>
        <DatePicker
          className="w-36"
          id={toId}
          max={today}
          min={draft.from}
          onValueChange={(to) => {
            onDraftChange({ ...draft, to });
          }}
          required
          value={draft.to}
        />
      </div>
      <Button disabled={!valid || unchanged} type="submit">
        Apply
      </Button>
    </form>
  );
};

const RangeStatus = ({
  asOf,
  failed,
  fetching,
  onRefresh,
}: {
  asOf: string | undefined;
  failed: boolean;
  fetching: boolean;
  onRefresh: () => void;
}) => (
  <div className="ml-auto flex flex-wrap items-center gap-3">
    {failed ? (
      <Text role="alert" size="caption" tone="destructive">
        Couldn’t load the overview.
      </Text>
    ) : null}
    {asOf === undefined ? null : (
      <Text size="caption" tone="muted">
        Updated{" "}
        <time dateTime={asOf}>
          {new Date(asOf).toLocaleString(undefined, {
            dateStyle: "medium",
            timeStyle: "short",
          })}
        </time>
      </Text>
    )}
    <Button
      disabled={fetching}
      onClick={onRefresh}
      size="sm"
      type="button"
      variant="secondary"
    >
      {fetching ? "Refreshing…" : "Refresh"}
    </Button>
  </div>
);

export const OperationsOverview = () => {
  const [period, setPeriod] = useState<Period>({ days: 30 });
  const [draft, setDraft] = useState<CustomPeriod | null>(null);
  const [view, setView] = useState<ActivityView>("bars");
  const [today, setToday] = useState("");
  const overview = useQuery({
    ...orpc.operations.overview.queryOptions({
      gcTime: 5 * 60_000,
      input: period,
      staleTime: 30_000,
    }),
    placeholderData: keepPreviousData,
  });
  const rangeLoading =
    overview.isPending || (overview.isPlaceholderData && !overview.isError);
  const rangeFailed = overview.isError;
  if (
    overview.error instanceof ORPCError &&
    (overview.error.code === "FORBIDDEN" ||
      overview.error.code === "UNAUTHORIZED")
  ) {
    return <Text role="alert">Your access to Operations has changed.</Text>;
  }
  const { data } = overview;
  const current = overview.isPlaceholderData ? undefined : data;
  const bounds = current === undefined ? undefined : periodBounds(current);
  const bucketSize = current?.bucketSize;
  const refreshedDate = current?.asOf.slice(0, 10);
  const latestDate =
    refreshedDate !== undefined && refreshedDate > today
      ? refreshedDate
      : today;
  const editingDates =
    draft !== null &&
    (!("from" in period) ||
      draft.from !== period.from ||
      draft.to !== period.to);
  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Select
            items={periodOptions}
            onValueChange={(value) => {
              if (value === customValue) {
                const now = Date.now();
                const todayUtc = new Date(now).toISOString().slice(0, 10);
                setToday(todayUtc);
                setDraft(
                  "from" in period
                    ? period
                    : {
                        from:
                          current?.startDate ??
                          new Date(now - 29 * 86_400_000)
                            .toISOString()
                            .slice(0, 10),
                        to: current?.endDate ?? todayUtc,
                      }
                );
                return;
              }
              const preset = presets.find(({ days }) => String(days) === value);
              if (preset !== undefined) {
                setDraft(null);
                setPeriod({ days: preset.days });
              }
            }}
            value={
              draft !== null || "from" in period
                ? customValue
                : String(period.days)
            }
          >
            <SelectTrigger
              aria-label="Reporting period"
              className="w-auto"
              size="sm"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectScrollUpArrow />
              <SelectList>
                {periodOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectList>
              <SelectScrollDownArrow />
            </SelectContent>
          </Select>
          <Text size="caption" tone="muted">
            {editingDates && bounds !== undefined ? "Showing " : null}
            {bounds ?? (rangeFailed ? "Dates unavailable" : "Loading dates…")}
          </Text>
          <RangeStatus
            asOf={current?.asOf}
            failed={rangeFailed}
            fetching={overview.isFetching}
            onRefresh={() => void overview.refetch()}
          />
        </div>
        {draft === null ? null : (
          <CustomPeriodForm
            applied={period}
            draft={draft}
            onApply={() => {
              setPeriod(draft);
            }}
            onDraftChange={setDraft}
            today={latestDate}
          />
        )}
      </div>
      <div className="space-y-6">
        <CurrentTotals failed={rangeFailed} kpis={data?.kpis} />
        <section aria-labelledby="operations-activity" className="space-y-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Text as="h2" id="operations-activity" size="sm" weight="medium">
              Activity
            </Text>
            {bucketSize === undefined ? null : (
              <Text size="caption" tone="muted">
                {activityCaption(bucketSize)}
              </Text>
            )}
            <ToggleGroup
              aria-label="Activity view"
              className="ml-auto"
              onValueChange={(values) => {
                const next = activityViews.find(
                  ({ value }) => value === values[0]
                );
                if (next !== undefined) {
                  setView(next.value);
                }
              }}
              size="compact"
              value={[view]}
              variant="subtle"
            >
              {activityViews.map(({ label, value }) => (
                <Toggle key={value} size="compact" value={value}>
                  {label}
                </Toggle>
              ))}
            </ToggleGroup>
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            {activityCharts.map(({ description, series, title }) => (
              <Surface className="min-w-0" key={title} padding="comfortable">
                <div className="space-y-4">
                  <header className="space-y-1">
                    <Text as="h3" size="sm" weight="medium">
                      {title}
                    </Text>
                    <Text size="caption" tone="muted">
                      {title === "AI activity" &&
                      current !== undefined &&
                      !rangeFailed
                        ? `${current.kpis.aiUsageEvents.toLocaleString()} usage events recorded for billing in this period.`
                        : description}
                    </Text>
                  </header>
                  <ActivityChartBody
                    data={current}
                    failed={rangeFailed}
                    loading={rangeLoading}
                    series={series}
                    title={title}
                    view={view}
                  />
                </div>
              </Surface>
            ))}
          </div>
        </section>
        <section aria-labelledby="operations-breakdown" className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <Text as="h2" id="operations-breakdown" size="sm" weight="medium">
              Breakdown
            </Text>
            {bounds === undefined ? null : (
              <Text size="caption" tone="muted">
                {bounds}
              </Text>
            )}
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            <BreakdownCard
              description={mailboxDescription}
              failed={rangeFailed || current === undefined}
              label="Mailbox mix"
              loading={rangeLoading}
            >
              {current === undefined ? null : (
                <CompositionChart
                  description={mailboxDescription}
                  segments={[
                    {
                      color: "var(--q-blue)",
                      label: "Gmail",
                      value: current.mailboxMix.gmail,
                    },
                    {
                      color: "var(--q-cyan)",
                      label: "Managed private",
                      value: current.mailboxMix.managedPrivate,
                    },
                    {
                      color: "var(--q-purple)",
                      label: "Managed shared",
                      value: current.mailboxMix.managedShared,
                    },
                  ]}
                  title="Mailbox mix"
                />
              )}
            </BreakdownCard>
            <BreakdownCard
              description={subscriptionDescription}
              failed={rangeFailed || current === undefined}
              label="Subscription mix"
              loading={rangeLoading}
            >
              {current === undefined ? null : (
                <CompositionChart
                  description={subscriptionDescription}
                  segments={[
                    {
                      color: "var(--q-purple)",
                      label: "Pro",
                      value: current.subscriptionMix.pro,
                    },
                    {
                      color: "var(--q-cyan)",
                      label: "Managed",
                      value: current.subscriptionMix.managed,
                    },
                  ]}
                  title="Subscription mix"
                />
              )}
            </BreakdownCard>
          </div>
        </section>
      </div>
    </div>
  );
};
