"use client";

import { cva } from "class-variance-authority";
import { format } from "date-fns";
import type { ComponentProps } from "react";
import { DayPicker, getDefaultClassNames } from "react-day-picker";
import type { ChevronProps } from "react-day-picker";

import { cn } from "../../lib/cn";
import { useDateTimePreferences } from "./date-time-preferences";
import { ChevronDownIcon } from "./icons";

const defaultClassNames = getDefaultClassNames();

const calendarChevronVariants = cva("size-4", {
  defaultVariants: {
    orientation: "left",
  },
  variants: {
    orientation: {
      down: "",
      left: "rotate-90",
      right: "-rotate-90",
      up: "rotate-180",
    },
  },
});

const CalendarChevron = ({ className, orientation = "left" }: ChevronProps) => (
  <ChevronDownIcon
    className={cn(calendarChevronVariants({ orientation }), className)}
  />
);

const calendarNavButtonVariants = cva(
  "focus-inset absolute top-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-md bg-transparent p-0 text-muted-fg transition-transform duration-100 ease-out select-none hover:bg-muted hover:text-fg focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden active:scale-[0.97] active:bg-control-active disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none motion-reduce:active:scale-100 [&_svg]:pointer-events-none [&_svg]:size-3.5 [&_svg]:shrink-0",
  {
    compoundVariants: [
      { button: "previous", className: "left-0", navPlacement: "around" },
      { button: "previous", className: "right-8", navPlacement: "end" },
    ],
    variants: {
      button: { next: "right-0", previous: null },
      navPlacement: { around: null, end: null },
    },
  }
);

export type CalendarProps = ComponentProps<typeof DayPicker> & {
  density?: "default" | "compact";
  highlightedRange?: { from: Date; to: Date };
  navPlacement?: "around" | "end";
};

export const Calendar = ({
  animate = false,
  className,
  classNames,
  components,
  density = "default",
  fixedWeeks = true,
  formatters,
  highlightedRange,
  modifiers,
  modifiersClassNames,
  navLayout = "around",
  navPlacement = "around",
  showOutsideDays = true,
  ...props
}: CalendarProps) => {
  const { weekStartsOn } = useDateTimePreferences();
  const compact = density === "compact";
  return (
    <DayPicker
      animate={animate}
      className={cn("w-fit", { "w-70 max-w-full": compact }, className)}
      classNames={{
        ...defaultClassNames,
        button_next: cn(
          calendarNavButtonVariants({ button: "next", navPlacement }),
          defaultClassNames.button_next
        ),
        button_previous: cn(
          calendarNavButtonVariants({ button: "previous", navPlacement }),
          defaultClassNames.button_previous
        ),
        caption_label: cn(
          "text-body-sm font-medium text-fg",
          defaultClassNames.caption_label
        ),
        chevron: cn("text-current", defaultClassNames.chevron),
        day: cn(
          "flex size-8 items-center justify-center p-0 text-body",
          { "h-7 w-full": compact },
          defaultClassNames.day
        ),
        day_button: cn(
          "inline-flex size-8 shrink-0 items-center justify-center rounded-md bg-transparent p-0 text-body-sm font-normal text-fg tabular-nums transition-transform duration-100 ease-out select-none hover:bg-muted hover:text-fg focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none motion-reduce:active:scale-100 [&_svg]:pointer-events-none [&_svg]:shrink-0",
          { "size-7 text-caption": compact },
          defaultClassNames.day_button
        ),
        disabled: cn(
          "text-muted-fg [&>button]:cursor-not-allowed [&>button]:opacity-50",
          defaultClassNames.disabled
        ),
        hidden: cn("invisible", defaultClassNames.hidden),
        month: cn(
          "relative flex w-full flex-col gap-4",
          { "gap-1": compact },
          defaultClassNames.month
        ),
        month_caption: cn(
          "flex h-8 items-center",
          {
            "justify-center px-8": navPlacement === "around",
            "ps-2 pe-16": navPlacement === "end",
          },
          defaultClassNames.month_caption
        ),
        month_grid: cn("w-full border-collapse", defaultClassNames.month_grid),
        months: cn("flex flex-col gap-4 sm:flex-row", defaultClassNames.months),
        nav: cn(
          "absolute inset-x-0 top-0 flex h-8 items-center justify-between",
          defaultClassNames.nav
        ),
        outside: cn(
          "text-muted-fg [&>button]:text-muted-fg",
          defaultClassNames.outside
        ),
        root: cn("text-body text-fg", defaultClassNames.root),
        selected: cn(
          "[&:not([data-today])>button]:bg-secondary [&:not([data-today])>button]:text-secondary-fg [&:not([data-today])>button]:shadow-sm [&:not([data-today])>button]:hover:bg-secondary-hover [&:not([data-today])>button]:hover:text-secondary-fg [&:not([data-today])>button]:focus:bg-secondary [&:not([data-today])>button]:focus:text-secondary-fg",
          defaultClassNames.selected
        ),
        today: cn(
          "[&>button]:bg-primary [&>button]:font-medium [&>button]:text-primary-fg [&>button]:shadow-sm [&>button]:hover:bg-primary-hover [&>button]:hover:text-primary-fg [&>button]:focus:bg-primary [&>button]:focus:text-primary-fg",
          defaultClassNames.today
        ),
        week: cn("grid grid-cols-7 gap-0.5", defaultClassNames.week),
        weekday: cn(
          "flex h-8 items-center justify-center text-micro font-medium text-muted-fg",
          { "h-6": compact },
          defaultClassNames.weekday
        ),
        weekdays: cn("grid grid-cols-7 gap-0.5", defaultClassNames.weekdays),
        weeks: cn("flex flex-col gap-0.5", defaultClassNames.weeks),
        ...classNames,
      }}
      components={{
        Chevron: CalendarChevron,
        ...components,
      }}
      fixedWeeks={fixedWeeks}
      modifiers={
        highlightedRange
          ? {
              ...modifiers,
              highlightedRange,
              highlightedRangeEnd: highlightedRange.to,
              highlightedRangeStart: highlightedRange.from,
            }
          : modifiers
      }
      modifiersClassNames={{
        // The band bleeds into the grid gap so highlighted days read as one continuous row.
        highlightedRange:
          "relative isolate before:absolute before:inset-y-0 before:-inset-x-px before:-z-10 before:bg-selection",
        highlightedRangeEnd: "before:end-0 before:rounded-e-md",
        highlightedRangeStart: "before:start-0 before:rounded-s-md",
        ...modifiersClassNames,
      }}
      formatters={{
        formatWeekdayName: (date) => format(date, "EEEEE"),
        ...formatters,
      }}
      navLayout={navLayout}
      showOutsideDays={showOutsideDays}
      weekStartsOn={weekStartsOn}
      {...props}
    />
  );
};
