"use client";

import { Pill } from "@quieter/ui/pill";
import { Text } from "@quieter/ui/text";
import { Toggle, ToggleGroup } from "@quieter/ui/toggle";
import { useState } from "react";

import {
  SampleSchedule,
  scheduleViews,
  useScheduleView,
} from "../sections/data-sections";
import { SampleInbox } from "../sections/mail-sections";

export const InboxTile = () => {
  const [done, setDone] = useState<string[]>([]);
  return (
    <div className="size-full overflow-y-auto">
      <SampleInbox done={done} onDoneChange={setDone} />
    </div>
  );
};

const labels = [
  { label: "Work", tone: "blue" },
  { label: "Projects", tone: "purple" },
  { label: "Travel", tone: "orange" },
  { label: "Clients", tone: "pink" },
  { label: "Finance", tone: "green" },
  { label: "Reading", tone: "yellow" },
  { label: "Family", tone: "cyan" },
  { label: "Urgent", tone: "red" },
] as const;

export const LabelsTile = () => (
  <div className="flex max-w-60 flex-wrap justify-center gap-2">
    {labels.map(({ label, tone }, index) => (
      <Pill
        chrome={index % 3 === 1 ? "soft-dot" : "soft"}
        key={label}
        shape={index % 3 === 1 ? "round" : "square"}
        tone={tone}
      >
        {label}
      </Pill>
    ))}
  </div>
);

export const ScheduleTile = () => {
  const [view, setView] = useScheduleView();
  return (
    <div className="flex size-full flex-col">
      <div className="flex items-center justify-between gap-3 px-4 pt-3 pb-2">
        <Text as="span" size="body" weight="medium">
          October
        </Text>
        <ToggleGroup
          aria-label="Calendar view"
          onValueChange={([value]) => {
            const next = scheduleViews.find((option) => option === value);
            if (next !== undefined) {
              setView(next);
            }
          }}
          value={[view]}
        >
          {scheduleViews.map((option) => (
            <Toggle key={option} value={option}>
              {option.charAt(0).toUpperCase() + option.slice(1)}
            </Toggle>
          ))}
        </ToggleGroup>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        <SampleSchedule view={view} />
      </div>
    </div>
  );
};
