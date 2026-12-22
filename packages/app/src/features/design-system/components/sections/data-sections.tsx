"use client";

import { ManagedUsageSummary } from "@quieter/app/features/settings/components/organization-settings/organization-mail-usage-settings";
import { BarChart } from "@quieter/ui/bar-chart";
import { Button } from "@quieter/ui/button";
import { CompositionChart } from "@quieter/ui/composition-chart";
import { Schedule } from "@quieter/ui/schedule";
import type { ScheduleItem, ScheduleProps } from "@quieter/ui/schedule";
import { WorkspaceSection } from "@quieter/ui/workspace-section";
import { useState } from "react";

export const UsageSummaryShowcase = () => (
  <ManagedUsageSummary
    includedUsageCents={2000}
    organizations={[
      {
        breakdown: [
          { costCents: 365, kind: "aiChat" },
          { costCents: 95, kind: "aiMemory" },
          { costCents: 48, kind: "importance" },
          { costCents: 62, kind: "autoLabel" },
          { costCents: 56, kind: "inboundMail" },
          { costCents: 84, kind: "outboundMail" },
        ],
        costCents: 710,
        organizationId: "sample-studio",
        organizationName: "Design studio",
      },
      {
        breakdown: [
          { costCents: 200, kind: "aiChat" },
          { costCents: 50, kind: "aiMemory" },
          { costCents: 40, kind: "importance" },
          { costCents: 50, kind: "autoLabel" },
          { costCents: 40, kind: "inboundMail" },
          { costCents: 94, kind: "outboundMail" },
        ],
        costCents: 474,
        organizationId: "sample-project",
        organizationName: "Side project",
      },
    ]}
    rates={{
      attachmentDataPerGbUsd: 0.24,
      inboundProcessingPerThousandUsd: 0.18,
      messagesPerThousandUsd: 0.2,
    }}
    usage={{
      billableCostCents: 0,
      breakdown: [
        { costCents: 565, kind: "aiChat" },
        { costCents: 145, kind: "aiMemory" },
        { costCents: 88, kind: "importance" },
        { costCents: 112, kind: "autoLabel" },
        { costCents: 96, kind: "inboundMail" },
        { costCents: 178, kind: "outboundMail" },
      ],
      managedUsageCostCents: 1184,
    }}
  />
);

const activity = [
  { label: "Monday", shortLabel: "Mon", values: { received: 62, sent: 22 } },
  { label: "Tuesday", shortLabel: "Tue", values: { received: 85, sent: 43 } },
  { label: "Wednesday", shortLabel: "Wed", values: { received: 56, sent: 26 } },
  { label: "Thursday", shortLabel: "Thu", values: { received: 74, sent: 42 } },
  { label: "Friday", shortLabel: "Fri", values: { received: 48, sent: 35 } },
  { label: "Saturday", shortLabel: "Sat", values: { received: 17, sent: 5 } },
  { label: "Sunday", shortLabel: "Sun", values: { received: 26, sent: 8 } },
];

export const ActivityChartShowcase = () => (
  <BarChart
    data={activity}
    label="Weekly mail activity"
    series={[
      { color: "var(--q-blue)", key: "received", label: "Received" },
      { color: "var(--q-purple)", key: "sent", label: "Sent" },
    ]}
  />
);

export const CompositionChartShowcase = () => (
  <CompositionChart
    description="50 active subscriptions"
    segments={[
      { color: "var(--q-purple)", label: "Pro", value: 38 },
      { color: "var(--q-cyan)", label: "Managed", value: 12 },
    ]}
    title="Plans"
  />
);

const scheduleDates = {
  agenda: Array.from({ length: 30 }, (_, offset) =>
    new Date(Date.UTC(2026, 9, 19 + offset)).toISOString().slice(0, 10)
  ),
  day: ["2026-10-23"],
  month: Array.from({ length: 35 }, (_, offset) =>
    new Date(Date.UTC(2026, 8, 28 + offset)).toISOString().slice(0, 10)
  ),
  week: Array.from({ length: 7 }, (_, offset) =>
    new Date(Date.UTC(2026, 9, 19 + offset)).toISOString().slice(0, 10)
  ),
};

const sampleScheduleItems: ScheduleItem[] = [
  {
    allDay: true,
    color: "#33b679",
    date: "2026-10-21",
    endMinute: 1440,
    id: "sample-release",
    startMinute: 0,
    title: "Release day",
    tone: "success",
  },
  {
    allDay: false,
    color: "#039be5",
    date: "2026-10-20",
    detail: "Studio",
    endMinute: 660,
    id: "sample-design",
    startMinute: 570,
    title: "Sync",
    tone: "primary",
  },
  {
    allDay: false,
    date: "2026-10-20",
    endMinute: 690,
    id: "sample-overlap",
    startMinute: 630,
    title: "Call",
    tone: "warning",
  },
  {
    allDay: false,
    date: "2026-10-22",
    detail: "Time to think",
    endMinute: 900,
    id: "sample-focus",
    startMinute: 780,
    title: "Focus time",
    tone: "muted",
  },
  {
    allDay: false,
    date: "2026-10-23",
    endMinute: 630,
    id: "sample-planning",
    startMinute: 570,
    title: "Planning",
    tone: "primary",
  },
  {
    allDay: false,
    date: "2026-10-23",
    endMinute: 720,
    id: "sample-walk",
    startMinute: 690,
    title: "Walk",
    tone: "success",
  },
  {
    allDay: false,
    date: "2026-10-23",
    endMinute: 810,
    id: "sample-lunch",
    startMinute: 750,
    title: "Team lunch",
    tone: "warning",
  },
  {
    allDay: false,
    date: "2026-10-23",
    endMinute: 960,
    id: "sample-wrap",
    startMinute: 900,
    title: "Wrap up the week",
    tone: "muted",
  },
  {
    allDay: false,
    color: "#7986cb",
    date: "2026-10-21",
    endMinute: 555,
    id: "sample-short-black",
    startMinute: 540,
    title: "Check-in",
  },
  {
    allDay: false,
    color: "#33b679",
    date: "2026-10-21",
    endMinute: 600,
    id: "sample-short-white",
    startMinute: 570,
    title: "Review notes and next steps with the team",
  },
  {
    allDay: false,
    color: "#f6bf26",
    date: "2026-10-22",
    endMinute: 585,
    id: "sample-short-yellow",
    startMinute: 540,
    title: "Catch-up",
  },
  {
    allDay: false,
    color: "#8e24aa",
    date: "2026-10-22",
    detail: "A longer conversation",
    endMinute: 705,
    id: "sample-purple",
    startMinute: 615,
    title: "Planning the next chapter of the product together",
  },
];

const creationPreview: ScheduleItem = {
  allDay: false,
  date: "2026-10-23",
  detail: "Still being configured",
  endMinute: 675,
  id: "sample-creation-preview",
  preview: true,
  startMinute: 630,
  title: "Draft appointment",
  tone: "purple",
};

/** Holds its own events, so a new key starts again from the sample week. */
export const SampleSchedule = ({
  showPreview = false,
  view,
}: {
  showPreview?: boolean;
  view: ScheduleProps["view"];
}) => {
  const [items, setItems] = useState(sampleScheduleItems);
  const [selectedId, setSelectedId] = useState<string>();

  return (
    <>
      <Schedule
        currentMinute={640}
        dates={scheduleDates[view]}
        items={showPreview ? [...items, creationPreview] : items}
        onEventClick={setSelectedId}
        onEventMove={({ allDay, date, id, minute }) => {
          setItems((previous) =>
            previous.map((item) =>
              item.id === id
                ? {
                    ...item,
                    allDay,
                    date,
                    endMinute: allDay
                      ? 1440
                      : minute +
                        Math.max(
                          30,
                          item.allDay ? 60 : item.endMinute - item.startMinute
                        ),
                    startMinute: allDay ? 0 : minute,
                  }
                : item
            )
          );
        }}
        onEventResize={({ endMinute, id }) => {
          setItems((previous) =>
            previous.map((item) =>
              item.id === id ? { ...item, endMinute } : item
            )
          );
        }}
        onSlotCreate={({ allDay, date, endMinute, minute }) => {
          setItems((previous) => [
            ...previous,
            {
              allDay,
              date,
              endMinute: allDay
                ? 1440
                : (endMinute ?? Math.min(1440, minute + 30)),
              id: crypto.randomUUID(),
              startMinute: minute,
              title: "New event",
              tone: "primary",
            },
          ]);
        }}
        selectedDate={view === "day" ? "2026-10-23" : "2026-10-22"}
        selectedId={showPreview ? creationPreview.id : selectedId}
        timeZoneLabel="UTC"
        today="2026-10-23"
        view={view}
        // A fresh grid per view starts at its own first row.
        key={view}
      />
      <p aria-live="polite" className="sr-only">
        {showPreview
          ? creationPreview.title
          : items.find((item) => item.id === selectedId)?.title}
      </p>
    </>
  );
};

export const scheduleViews = [
  "day",
  "week",
  "month",
  "agenda",
] as const satisfies ScheduleProps["view"][];

export const useScheduleView = () => {
  const [view, setView] = useState<ScheduleProps["view"]>(() =>
    typeof window !== "undefined" &&
    window.matchMedia("(width < 48rem)").matches
      ? "day"
      : "week"
  );
  return [view, setView] as const;
};

export const ScheduleShowcase = () => {
  const [view, setView] = useScheduleView();
  const [showPreview, setShowPreview] = useState(false);
  const [generation, setGeneration] = useState(0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <fieldset
          aria-label="Calendar view"
          className="flex flex-wrap items-center gap-2"
        >
          {scheduleViews.map((option) => (
            <Button
              aria-pressed={view === option}
              key={option}
              onClick={() => {
                setView(option);
              }}
              size="sm"
              variant="option"
            >
              {option.charAt(0).toUpperCase() + option.slice(1)}
            </Button>
          ))}
        </fieldset>
        <div className="flex items-center gap-2">
          <Button
            aria-pressed={showPreview}
            onClick={() => {
              setShowPreview((previous) => !previous);
            }}
            size="sm"
            variant="option"
          >
            Preview event
          </Button>
          <Button
            onClick={() => {
              setGeneration((current) => current + 1);
              setShowPreview(false);
            }}
            size="sm"
            variant="secondary"
          >
            Reset
          </Button>
        </div>
      </div>
      <WorkspaceSection
        className={view === "month" ? "h-180" : "h-112"}
        layout="surface"
      >
        <SampleSchedule
          key={generation}
          showPreview={showPreview}
          view={view}
        />
      </WorkspaceSection>
    </div>
  );
};
