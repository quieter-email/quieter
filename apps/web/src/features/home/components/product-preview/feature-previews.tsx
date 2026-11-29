import {
  ArrowDown01Icon,
  ArrowTurnBackwardIcon,
  ArrowTurnForwardIcon,
  Attachment01Icon,
  LeftToRightListBulletIcon,
  LeftToRightListNumberIcon,
  MailSend02Icon,
  QuoteUpIcon,
  SidebarLeftIcon,
  TextBoldIcon,
  TextItalicIcon,
  TextStrikethroughIcon,
  TextUnderlineIcon,
} from "@hugeicons/core-free-icons";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import {
  ComposerEditorFrame,
  ComposerFieldGroup,
  ComposerFieldRow,
} from "@quieter/ui/composer-chrome";
import { DatePicker } from "@quieter/ui/date-picker";
import { Field, FieldControl, FieldLabel } from "@quieter/ui/field";
import { Icon } from "@quieter/ui/icon";
import { Input } from "@quieter/ui/input";
import { Kbd } from "@quieter/ui/kbd";
import { Schedule } from "@quieter/ui/schedule";
import type { ScheduleItem } from "@quieter/ui/schedule";
import { SearchableSelect } from "@quieter/ui/searchable-select";
import { Text } from "@quieter/ui/text";
import { TimePicker } from "@quieter/ui/time-picker";
import {
  Toolbar,
  ToolbarButton,
  ToolbarGroup,
  ToolbarSeparator,
} from "@quieter/ui/toolbar";
import {
  WorkspaceHeader,
  WorkspaceSection,
} from "@quieter/ui/workspace-section";

import { PreviewMailList, PreviewSearchTray } from "./inbox-preview";
import { stripeThread } from "./sample-data";

// Previews are inert, so their controls ignore input.
// oxlint-disable-next-line no-empty-function -- Required handlers have nothing to do.
const ignorePreviewInput = () => {};

/** The list search with one matching conversation. */
export const SearchPreview = () => (
  <WorkspaceSection layout="surface">
    <PreviewSearchTray query="payout" sidebarTrigger />
    <PreviewMailList
      activeId={stripeThread.id}
      threads={[{ ...stripeThread, date: "5:41 PM" }]}
    />
    <p className="py-6 text-center text-caption text-muted-fg">
      You&apos;re all caught up.
    </p>
  </WorkspaceSection>
);

/** Mirrors the reminder editor with its presets and time zone. */
export const ReminderPreview = () => (
  <div className="space-y-5">
    <div className="space-y-5">
      <Field>
        <FieldLabel size="caption">Remind me to</FieldLabel>
        <Input placeholder="Review the proposal" readOnly />
      </Field>
      <div className="grid gap-1.5">
        <Text as="p" size="caption" tone="muted">
          When
        </Text>
        <div className="flex flex-wrap gap-1">
          <Button aria-pressed size="sm" variant="option">
            Tomorrow morning
          </Button>
          <Button aria-pressed={false} size="sm" variant="option">
            Next week
          </Button>
        </div>
        <div className="flex gap-2">
          <div className="min-w-0 flex-1">
            <DatePicker
              aria-label="Reminder date"
              onValueChange={ignorePreviewInput}
              value="2026-11-21"
            />
          </div>
          <div className="w-28 shrink-0">
            <TimePicker
              aria-label="Reminder time"
              onValueChange={ignorePreviewInput}
              value="09:00"
            />
          </div>
        </div>
        <div className="justify-self-start">
          <SearchableSelect
            aria-label="Time zone"
            onValueChange={ignorePreviewInput}
            options={[{ label: "Berlin", value: "Europe/Berlin" }]}
            size="sm"
            value="Europe/Berlin"
            variant="ghost"
          />
        </div>
      </div>
    </div>
    <ActionFooter>
      <Button size="field" variant="secondary">
        Cancel
      </Button>
      <Button size="field">Set reminder</Button>
    </ActionFooter>
  </div>
);

const formatIcons = [
  TextBoldIcon,
  TextItalicIcon,
  TextUnderlineIcon,
  TextStrikethroughIcon,
  LeftToRightListBulletIcon,
  LeftToRightListNumberIcon,
  QuoteUpIcon,
];

/** Mirrors the compose editor frame and its footer toolbar. */
export const ComposePreview = () => (
  <ComposerEditorFrame className="@container h-full">
    <ComposerFieldGroup bare>
      <ComposerFieldRow label="To">
        <FieldControl chrome="composer" placeholder="Add recipients" readOnly />
      </ComposerFieldRow>
      <ComposerFieldRow label="Subject">
        <FieldControl chrome="composer" placeholder="Add a subject" readOnly />
      </ComposerFieldRow>
    </ComposerFieldGroup>
    <p className="min-h-0 flex-1 px-4 pt-4 text-body-sm text-muted-fg">
      Write your message, or type / for commands…
    </p>
    <Toolbar chrome="inset" className="min-w-0 shrink-0">
      <div className="flex shrink-0 items-center gap-1">
        <ToolbarButton variant="primary">
          <Icon icon={MailSend02Icon} />
          Send
          <Kbd className="ml-2" variant="hint">
            Ctrl+↵
          </Kbd>
        </ToolbarButton>
        <ToolbarButton size="icon">
          <Icon icon={ArrowDown01Icon} />
        </ToolbarButton>
      </div>
      <ToolbarGroup>
        {formatIcons.map((icon, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- The icon list is static.
          <ToolbarButton key={index} size="icon">
            <Icon icon={icon} />
          </ToolbarButton>
        ))}
      </ToolbarGroup>
      <ToolbarSeparator />
      <ToolbarGroup>
        <ToolbarButton size="icon">
          <Icon icon={ArrowTurnBackwardIcon} />
        </ToolbarButton>
        <ToolbarButton size="icon">
          <Icon icon={ArrowTurnForwardIcon} />
        </ToolbarButton>
        <ToolbarButton size="icon">
          <Icon icon={Attachment01Icon} />
        </ToolbarButton>
      </ToolbarGroup>
    </Toolbar>
  </ComposerEditorFrame>
);

const weekDates = [
  "2026-11-16",
  "2026-11-17",
  "2026-11-18",
  "2026-11-19",
  "2026-11-20",
  "2026-11-21",
  "2026-11-22",
];

const calendarItems = [
  {
    allDay: true,
    date: "2026-11-18",
    endMinute: 1440,
    id: "day-worth",
    startMinute: 0,
    title: "A day worth celebrating",
    tone: "green",
  },
  {
    allDay: false,
    date: "2026-11-16",
    endMinute: 600,
    id: "quiet-start",
    startMinute: 540,
    title: "A quiet start",
    tone: "blue",
  },
  {
    allDay: false,
    date: "2026-11-16",
    endMinute: 705,
    id: "weekly-planning",
    startMinute: 660,
    title: "Weekly planning",
    tone: "blue",
  },
  {
    allDay: false,
    date: "2026-11-17",
    endMinute: 690,
    id: "design-review",
    startMinute: 600,
    title: "Design review",
    tone: "blue",
  },
  {
    allDay: false,
    date: "2026-11-17",
    endMinute: 960,
    id: "walk-outside",
    startMinute: 900,
    title: "A walk outside",
    tone: "green",
  },
  {
    allDay: false,
    date: "2026-11-18",
    endMinute: 660,
    id: "make-things",
    startMinute: 540,
    title: "Time to make things",
    tone: "blue",
  },
  {
    allDay: false,
    date: "2026-11-18",
    endMinute: 825,
    id: "catch-up",
    startMinute: 780,
    title: "Catch up with Maya",
    tone: "blue",
  },
  {
    allDay: false,
    date: "2026-11-19",
    endMinute: 660,
    id: "product-conversations",
    startMinute: 600,
    title: "Product conversations",
    tone: "blue",
  },
  {
    allDay: false,
    date: "2026-11-19",
    endMinute: 930,
    id: "read-think",
    startMinute: 840,
    title: "Read, think, explore",
    tone: "green",
  },
  {
    allDay: false,
    date: "2026-11-20",
    endMinute: 660,
    id: "team-catch-up",
    startMinute: 600,
    title: "Team catch up",
    tone: "blue",
  },
  {
    allDay: false,
    date: "2026-11-20",
    endMinute: 840,
    id: "lunch",
    startMinute: 780,
    title: "Lunch with Sam",
    tone: "green",
  },
] satisfies ScheduleItem[];

/** Mirrors the calendar workspace in week view. */
export const CalendarPreview = () => (
  <WorkspaceSection className="h-full" layout="surface">
    <WorkspaceHeader>
      <div className="flex min-w-0 items-center gap-2">
        <Button
          chrome="toolbar"
          className="-ms-1.75 shrink-0"
          size="icon-sm"
          variant="ghost"
        >
          <Icon icon={SidebarLeftIcon} />
        </Button>
        <Text as="h3" className="min-w-0" size="lg" truncate weight="medium">
          November <span className="font-normal text-muted-fg">2026</span>
        </Text>
        <Text as="span" className="shrink-0" size="sm" tone="muted">
          W47
        </Text>
      </div>
    </WorkspaceHeader>
    <div className="flex min-h-0 flex-1 flex-col">
      <Schedule
        currentMinute={1124}
        dates={weekDates}
        items={calendarItems}
        onEventClick={ignorePreviewInput}
        onSlotCreate={ignorePreviewInput}
        selectedDate="2026-11-19"
        timeZoneLabel="UTC+1"
        today="2026-11-19"
        view="week"
      />
    </div>
  </WorkspaceSection>
);
