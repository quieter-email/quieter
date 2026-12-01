"use client";

import { InformationCircleIcon } from "@hugeicons/core-free-icons";
import type { MailDeliveryMetricsRange } from "@quieter/app/features/settings/components/organization-settings/mail-delivery";
import type { rpc } from "@quieter/app/lib/orpc";
import { BarChart } from "@quieter/ui/bar-chart";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { Surface } from "@quieter/ui/surface";
import { Tooltip, TooltipContent, TooltipTrigger } from "@quieter/ui/tooltip";

const deliverySeries = [
  { color: "var(--q-blue)", key: "sent", label: "Sent" },
  { color: "var(--q-green)", key: "delivered", label: "Delivered" },
  { color: "var(--q-orange)", key: "bounced", label: "Bounced" },
];

export const MailDeliveryMetrics = ({
  metrics,
  range,
}: {
  metrics:
    | Awaited<ReturnType<typeof rpc.organization.getMailDeliveryMetrics>>
    | undefined;
  range: MailDeliveryMetricsRange;
}) => {
  const days = range === "7d" ? 7 : 30;
  const today = new Date(metrics?.to ?? 0);
  today.setUTCHours(0, 0, 0, 0);
  const dailyEvents = new Map(
    metrics?.dailyEvents.map((day) => [day.date, day.eventsByType])
  );
  const data = Array.from({ length: days }, (_, index) => {
    const date = new Date(today);
    date.setUTCDate(today.getUTCDate() - days + index + 1);
    const counts = dailyEvents.get(date.toISOString().slice(0, 10));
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
      values: {
        bounced: counts?.bounced ?? 0,
        delivered: counts?.delivered ?? 0,
        sent: counts?.sent ?? 0,
      },
    };
  });
  const stats = [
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
  ];

  return (
    <div className="flex flex-col gap-4">
      <Surface padding="none">
        <div className="p-2">
          <Surface chrome="inset" variant="detail">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-5 @lg:grid-cols-4">
              {stats.map((stat) => (
                <div className="flex min-w-0 flex-col gap-2" key={stat.label}>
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
                  <dd className="text-metric text-fg tabular-nums">
                    {stat.value.toLocaleString()}
                  </dd>
                </div>
              ))}
            </dl>
          </Surface>
        </div>

        <div className="flex flex-col gap-4">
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
            <BarChart
              data={data}
              label="Daily sent, delivered, and bounced mail"
              series={deliverySeries}
            />
          </div>
        </div>
        <dl className="grid grid-cols-2">
          {[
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
          ].map((stat) => (
            <div
              className="flex flex-wrap items-center gap-2 px-6 py-4"
              key={stat.label}
            >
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
              <dd className="ml-auto text-body-sm text-fg tabular-nums">
                {stat.value.toLocaleString()}
              </dd>
            </div>
          ))}
        </dl>
      </Surface>
      <p className="text-micro text-muted-fg">
        Counts are per recipient, by event date. Opens are estimates per
        message.
      </p>
    </div>
  );
};
