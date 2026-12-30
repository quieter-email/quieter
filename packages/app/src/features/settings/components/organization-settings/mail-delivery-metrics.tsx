"use client";

import { InformationCircleIcon } from "@hugeicons/core-free-icons";
import { appName } from "@quieter/app/env";
import type { MailDeliveryMetricsRange } from "@quieter/app/features/settings/components/organization-settings/mail-delivery";
import type { rpc } from "@quieter/app/lib/orpc";
import { BarChart } from "@quieter/ui/bar-chart";
import type { BarChartPoint, BarChartSeries } from "@quieter/ui/bar-chart";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { Surface } from "@quieter/ui/surface";
import { Tooltip, TooltipContent, TooltipTrigger } from "@quieter/ui/tooltip";

type DeliveryStat = { hint: string; label: string; value: number };

const deliverySeries = [
  { color: "var(--q-blue)", key: "sent", label: "Sent" },
  { color: "var(--q-green)", key: "delivered", label: "Delivered" },
  { color: "var(--q-orange)", key: "bounced", label: "Bounced" },
];

const gmailSeries = [
  { color: "var(--q-blue)", key: "sent", label: "Sent" },
  { color: "var(--q-green)", key: "opened", label: "Estimated opens" },
];

const dailyChartData = (
  to: Date | undefined,
  range: MailDeliveryMetricsRange,
  valuesForDate: (date: string) => Record<string, number>
): BarChartPoint[] => {
  const days = range === "7d" ? 7 : 30;
  const today = new Date(to ?? 0);
  today.setUTCHours(0, 0, 0, 0);
  return Array.from({ length: days }, (_, index) => {
    const date = new Date(today);
    date.setUTCDate(today.getUTCDate() - days + index + 1);
    return {
      label: date.toLocaleDateString(undefined, {
        day: "numeric",
        month: "long",
        timeZone: "UTC",
        year: "numeric",
      }),
      shortLabel: date.toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      }),
      values: valuesForDate(date.toISOString().slice(0, 10)),
    };
  });
};

const StatLabel = ({ stat }: { stat: DeliveryStat }) => (
  <dt className="flex items-center gap-1 text-caption text-muted-fg">
    {stat.label}
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            aria-label={`About ${stat.label.toLowerCase()}`}
            size="icon-xs"
            variant="ghost"
          />
        }
      >
        <Icon icon={InformationCircleIcon} />
      </TooltipTrigger>
      <TooltipContent>{stat.hint}</TooltipContent>
    </Tooltip>
  </dt>
);

const DeliveryDashboard = ({
  chartLabel,
  data,
  footnote,
  secondaryStats,
  series,
  stats,
}: {
  chartLabel: string;
  data: BarChartPoint[];
  footnote: string;
  secondaryStats?: DeliveryStat[];
  series: BarChartSeries[];
  stats: DeliveryStat[];
}) => (
  <div className="flex flex-col gap-4">
    <Surface padding="none">
      <div className="p-2">
        <Surface chrome="inset" variant="detail">
          <dl
            className={cn("grid grid-cols-2 gap-x-4 gap-y-5", {
              "@lg:grid-cols-4": stats.length > 2,
            })}
          >
            {stats.map((stat) => (
              <div className="flex min-w-0 flex-col gap-2" key={stat.label}>
                <StatLabel stat={stat} />
                <dd className="text-title-sm text-fg tabular-nums">
                  {stat.value.toLocaleString()}
                </dd>
              </div>
            ))}
          </dl>
        </Surface>
      </div>

      <div
        className={cn("flex flex-col gap-4", {
          "pb-6": secondaryStats === undefined,
        })}
      >
        <div className="px-2">
          <Surface chrome="inset" variant="detail">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-body-sm text-fg">Daily activity</h2>
              <span className="min-w-0 flex-1 text-right text-micro text-muted-fg tabular-nums">
                {data[0]?.shortLabel} to {data.at(-1)?.shortLabel}, UTC
              </span>
            </div>
          </Surface>
        </div>
        <div className="px-6">
          <BarChart data={data} label={chartLabel} series={series} />
        </div>
      </div>
      {secondaryStats === undefined ? null : (
        <dl className="grid grid-cols-2">
          {secondaryStats.map((stat) => (
            <div
              className="flex flex-wrap items-center gap-2 px-6 py-4"
              key={stat.label}
            >
              <StatLabel stat={stat} />
              <dd className="ml-auto text-body-sm text-fg tabular-nums">
                {stat.value.toLocaleString()}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </Surface>
    <p className="text-micro text-muted-fg">{footnote}</p>
  </div>
);

export const MailDeliveryMetrics = ({
  metrics,
  range,
}: {
  metrics:
    | Awaited<ReturnType<typeof rpc.organization.getMailDeliveryMetrics>>
    | undefined;
  range: MailDeliveryMetricsRange;
}) => {
  const dailyEvents = new Map(
    metrics?.dailyEvents.map((day) => [day.date, day.eventsByType])
  );

  return (
    <DeliveryDashboard
      chartLabel="Daily sent, delivered, and bounced mail"
      data={dailyChartData(metrics?.to, range, (date) => {
        const counts = dailyEvents.get(date);
        return {
          bounced: counts?.bounced ?? 0,
          delivered: counts?.delivered ?? 0,
          sent: counts?.sent ?? 0,
        };
      })}
      footnote="Counts are per recipient, by event date. Opens are estimates per message."
      secondaryStats={[
        {
          hint: "Recipients who reported spam. Future sends to them are blocked automatically.",
          label: "Complaints",
          value: metrics?.eventsByType.complained ?? 0,
        },
        {
          hint: "Recipients who opted out. Future sends to them are blocked automatically.",
          label: "Unsubscribes",
          value: metrics?.eventsByType.unsubscribed ?? 0,
        },
      ]}
      series={deliverySeries}
      stats={[
        {
          hint: "Each message counts once per recipient when accepted for sending.",
          label: "Sent",
          value: metrics?.eventsByType.sent ?? 0,
        },
        {
          hint: "The recipient's mail server accepted the message. This does not confirm it reached their inbox.",
          label: "Delivered",
          value: metrics?.eventsByType.delivered ?? 0,
        },
        {
          hint: "Messages with a permanent delivery failure, counted once per recipient.",
          label: "Bounced",
          value: metrics?.eventsByType.bounced ?? 0,
        },
        {
          hint: "Messages whose tracking image loaded. Privacy tools and bots can inflate or hide opens. An open never proves someone read a message.",
          label: "Opened",
          value: metrics?.openedMessages ?? 0,
        },
      ]}
    />
  );
};

export const GmailMailActivity = ({
  activity,
  range,
}: {
  activity:
    | Awaited<ReturnType<typeof rpc.organization.getGmailMailActivity>>
    | undefined;
  range: MailDeliveryMetricsRange;
}) => {
  const dailyActivity = new Map(
    activity?.dailyActivity.map((day) => [day.date, day])
  );

  return (
    <DeliveryDashboard
      chartLabel="Daily sent messages and estimated opens"
      data={dailyChartData(activity?.to, range, (date) => {
        const counts = dailyActivity.get(date);
        return { opened: counts?.opened ?? 0, sent: counts?.sent ?? 0 };
      })}
      footnote={`Counts messages sent from this mailbox using ${appName}. Mail sent from other apps is not included. Opens are estimates per message.`}
      series={gmailSeries}
      stats={[
        {
          hint: `Messages sent from this mailbox using ${appName}, counted once per message.`,
          label: "Sent",
          value: activity?.sentMessages ?? 0,
        },
        {
          hint: "Messages whose tracking image loaded for the first time. Privacy tools and bots can inflate or hide opens. An open never proves someone read a message.",
          label: "Estimated opens",
          value: activity?.openedMessages ?? 0,
        },
      ]}
    />
  );
};
