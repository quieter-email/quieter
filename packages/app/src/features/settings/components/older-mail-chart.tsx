"use client";

import { cn } from "@quieter/ui/cn";
import {
  SharedTooltip,
  SharedTooltipTrigger,
  useSharedTooltip,
} from "@quieter/ui/tooltip";
import { useId, useRef, useState } from "react";
import type { CSSProperties } from "react";

import { formatDay, formatEmails, getDateDaysAgo } from "../domain/older-mail";

/** Bar indexes where each part starts. Every part runs to the newest day. */
export type OlderMailChartParts = {
  included: number;
  planned: number;
  range: number;
};

const barTones = {
  idle: { className: "bg-control-hover", label: "Not included" },
  included: { className: "bg-primary", label: "Included" },
  planned: { className: "bg-primary/50", label: "To be included" },
  range: { className: "bg-control-active", label: "Past the estimated reach" },
} as const;

const getBarTone = (index: number, parts: OlderMailChartParts) => {
  if (index >= parts.included) {
    return "included";
  }
  if (index >= parts.planned) {
    return "planned";
  }
  return index >= parts.range ? "range" : "idle";
};

type ChartStyle = CSSProperties & {
  "--bar-height"?: string;
  "--chart-columns"?: string;
};

export const OlderMailChart = ({
  estimated,
  now,
  parts,
  volume,
}: {
  estimated: boolean;
  now: Date;
  parts: OlderMailChartParts;
  volume: readonly number[];
}) => {
  const hintId = useId();
  const tooltip = useSharedTooltip<{
    date: string;
    emails: string;
    label: string;
  }>();
  const triggers = useRef<(HTMLButtonElement | null)[]>([]);
  const last = volume.length - 1;
  const [activeIndex, setActiveIndex] = useState(last);
  const maximum = Math.max(0, ...volume);

  return (
    <figure
      aria-label="Emails by day"
      className="flex min-w-0 flex-col gap-1.5"
    >
      <p className="sr-only" id={hintId}>
        Use the left and right arrow keys to explore dates.
      </p>
      <div className="relative">
        <div
          className="grid h-11 grid-cols-(--chart-columns) @md:h-13"
          style={
            {
              "--chart-columns": `repeat(${volume.length}, minmax(0, 1fr))`,
            } as ChartStyle
          }
        >
          {volume.map((count, index) => {
            const { className, label } = barTones[getBarTone(index, parts)];
            const date = formatDay(getDateDaysAgo(now, last - index));
            const emails = `${estimated ? "About " : ""}${formatEmails(count)}`;
            return (
              <SharedTooltipTrigger
                aria-describedby={hintId}
                aria-label={`${date}, ${emails}, ${label}`}
                variant="bar"
                handle={tooltip}
                key={date}
                onFocus={() => {
                  setActiveIndex(index);
                }}
                onKeyDown={(event) => {
                  const destinations: Record<string, number | undefined> = {
                    ArrowLeft: Math.max(0, index - 1),
                    ArrowRight: Math.min(last, index + 1),
                    End: last,
                    Home: 0,
                  };
                  const destination = destinations[event.key];
                  if (destination !== undefined) {
                    event.preventDefault();
                    triggers.current[destination]?.focus();
                  }
                }}
                payload={{ date, emails, label }}
                ref={(trigger: HTMLButtonElement | null) => {
                  triggers.current[index] = trigger;
                }}
                tabIndex={index === Math.min(activeIndex, last) ? 0 : -1}
              >
                <span
                  aria-hidden
                  className={cn(
                    "h-(--bar-height) min-h-1 w-2/3 rounded-full transition-all duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) group-hover/bar:opacity-75 motion-reduce:transition-none",
                    className
                  )}
                  style={
                    {
                      "--bar-height": `${maximum === 0 ? 0 : (count / maximum) * 100}%`,
                    } as ChartStyle
                  }
                />
              </SharedTooltipTrigger>
            );
          })}
        </div>
        {maximum === 0 && (
          <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-caption text-muted-fg">
            No daily counts yet
          </p>
        )}
      </div>
      <SharedTooltip handle={tooltip}>
        {({ date, emails, label }) => (
          <>
            <p className="font-medium">{date}</p>
            <p className="tabular-nums">{emails}</p>
            <p className="text-muted-fg">{label}</p>
          </>
        )}
      </SharedTooltip>
      <div
        aria-hidden
        className="grid grid-cols-3 text-micro text-muted-fg tabular-nums"
      >
        <span>{formatDay(getDateDaysAgo(now, last))}</span>
        <span>
          {formatDay(getDateDaysAgo(now, last - Math.round(volume.length / 3)))}
        </span>
        <span className="flex justify-between">
          <span>
            {formatDay(
              getDateDaysAgo(now, last - Math.round((volume.length * 2) / 3))
            )}
          </span>
          <span>Today</span>
        </span>
      </div>
    </figure>
  );
};
