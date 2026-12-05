"use client";

import { useId, useRef, useState } from "react";
import type { CSSProperties } from "react";

import { cn } from "../../lib/cn";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

export type BarChartSeries = {
  color: string;
  key: string;
  label: string;
  valueFormat?: Intl.NumberFormatOptions;
};

export type BarChartPoint = {
  label: string;
  shortLabel: string;
  values: Record<string, number>;
};

type ChartStyle = CSSProperties & {
  "--chart-color"?: string;
  "--chart-column"?: string;
  "--chart-columns"?: string;
  "--chart-height"?: string;
};

export const BarChart = ({
  data,
  emptyMessage = "No activity in this period",
  label,
  series,
}: {
  data: BarChartPoint[];
  emptyMessage?: string;
  label: string;
  series: BarChartSeries[];
}) => {
  const [activeIndex, setActiveIndex] = useState(0);
  const triggers = useRef<(HTMLButtonElement | null)[]>([]);
  const navigationHint = useId();
  const tabIndex = Math.min(activeIndex, data.length - 1);
  const maximum = Math.max(
    0,
    ...data.flatMap((point) =>
      series.map((item) => point.values[item.key] ?? 0)
    )
  );
  const axisStep =
    maximum > 0 && maximum < 1 ? 10 ** Math.floor(Math.log10(maximum)) : 1;
  const ceiling = Math.max(
    2 * axisStep,
    Math.ceil(maximum / (2 * axisStep)) * 2 * axisStep
  );
  const dense = data.length > 14;
  const tickLayouts = [5, 4, 3]
    .filter((count) => count <= data.length)
    .map((count) => {
      const indexes = Array.from({ length: count }, (_, tick) =>
        Math.round((tick * (data.length - 1)) / (count - 1))
      );
      const gaps = indexes
        .slice(1)
        .map((index, tick) => index - (indexes[tick] ?? 0));
      return { indexes, unevenness: Math.max(...gaps) - Math.min(...gaps) };
    });
  const ticks = new Set(
    tickLayouts.toSorted(
      (first, second) => first.unevenness - second.unevenness
    )[0]?.indexes ?? data.keys()
  );

  return (
    <figure
      aria-label={label}
      className="flex min-w-0 flex-col gap-4"
      style={
        {
          "--chart-columns": `repeat(${data.length}, minmax(0, 1fr))`,
        } as ChartStyle
      }
    >
      <div className="flex h-48 gap-3">
        <div
          aria-hidden="true"
          className="flex w-8 shrink-0 flex-col justify-between text-right text-micro leading-none text-muted-fg tabular-nums"
        >
          {[ceiling, ceiling / 2, 0].map((value) => (
            <span key={value}>
              {value.toLocaleString(undefined, { notation: "compact" })}
            </span>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex flex-col justify-between"
          >
            {[0, 1, 2].map((line) => (
              <div
                className="border-t border-dashed border-border"
                key={line}
              />
            ))}
          </div>
          {maximum === 0 ? (
            <div className="absolute inset-0 flex items-center justify-center text-caption text-muted-fg">
              {emptyMessage}
            </div>
          ) : (
            <>
              <p className="sr-only" id={navigationHint}>
                Use the left and right arrow keys to explore dates.
              </p>
              <div
                className={cn(
                  "relative grid h-full grid-cols-(--chart-columns)",
                  {
                    "gap-1": !dense,
                    "gap-px": dense,
                  }
                )}
              >
                {data.map((point, index) => (
                  <Tooltip key={point.label}>
                    <TooltipTrigger
                      aria-describedby={navigationHint}
                      aria-label={`${point.label}, ${series.map((item) => `${item.label} ${(point.values[item.key] ?? 0).toLocaleString(undefined, item.valueFormat)}`).join(", ")}`}
                      className={cn(
                        "flex h-full min-w-0 items-end justify-center gap-px rounded-sm hover:bg-fg/5 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-ring",
                        { "px-0.5": !dense, "px-px": dense }
                      )}
                      onFocus={() => {
                        setActiveIndex(index);
                      }}
                      onKeyDown={(event) => {
                        const destinations = {
                          ArrowLeft: Math.max(0, index - 1),
                          ArrowRight: Math.min(data.length - 1, index + 1),
                          End: data.length - 1,
                          Home: 0,
                        };
                        if (
                          event.key === "ArrowLeft" ||
                          event.key === "ArrowRight" ||
                          event.key === "Home" ||
                          event.key === "End"
                        ) {
                          event.preventDefault();
                          triggers.current[destinations[event.key]]?.focus();
                        }
                      }}
                      ref={(trigger: HTMLButtonElement | null) => {
                        triggers.current[index] = trigger;
                      }}
                      tabIndex={index === tabIndex ? 0 : -1}
                    >
                      {series.map((item) => {
                        const value = point.values[item.key] ?? 0;
                        return (
                          <span
                            aria-hidden="true"
                            className="h-(--chart-height) w-full max-w-4 rounded-t-sm bg-(--chart-color)"
                            key={item.key}
                            style={
                              {
                                "--chart-color": item.color,
                                "--chart-height": `${(value / ceiling) * 100}%`,
                              } as ChartStyle
                            }
                          />
                        );
                      })}
                    </TooltipTrigger>
                    <TooltipContent>
                      <p className="mb-2 font-medium">{point.label}</p>
                      <div className="flex min-w-32 flex-col gap-1.5">
                        {series.map((item) => (
                          <div
                            className="flex items-center gap-2"
                            key={item.key}
                          >
                            <span
                              aria-hidden="true"
                              className="size-2 rounded-xs bg-(--chart-color)"
                              style={
                                { "--chart-color": item.color } as ChartStyle
                              }
                            />
                            <span className="flex-1">{item.label}</span>
                            <span className="tabular-nums">
                              {(point.values[item.key] ?? 0).toLocaleString(
                                undefined,
                                item.valueFormat
                              )}
                            </span>
                          </div>
                        ))}
                      </div>
                    </TooltipContent>
                  </Tooltip>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
      {/* Grid items overflow their alignment area symmetrically, so interior
          labels center on their column while the outer labels stay inside the
          plot edges. */}
      <div
        aria-hidden="true"
        className={cn(
          "ml-11 grid grid-cols-(--chart-columns) text-micro text-muted-fg",
          { "gap-1": !dense, "gap-px": dense }
        )}
      >
        {data.map((point, index) =>
          ticks.has(index) ? (
            <span
              className={cn(
                "col-start-(--chart-column) row-start-1 whitespace-nowrap",
                {
                  "justify-self-center":
                    data.length === 1 || (index > 0 && index < data.length - 1),
                  "justify-self-end":
                    data.length > 1 && index === data.length - 1,
                  "justify-self-start": data.length > 1 && index === 0,
                }
              )}
              key={point.label}
              style={{ "--chart-column": String(index + 1) } as ChartStyle}
            >
              {point.shortLabel}
            </span>
          ) : null
        )}
      </div>
      <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-caption text-muted-fg">
        {series.map((item) => (
          <span className="inline-flex items-center gap-2" key={item.key}>
            <span
              aria-hidden="true"
              className="size-2 rounded-xs bg-(--chart-color)"
              style={{ "--chart-color": item.color } as ChartStyle}
            />
            {item.label}
          </span>
        ))}
      </div>
    </figure>
  );
};
