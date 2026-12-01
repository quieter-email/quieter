"use client";

import {
  AlarmClockIcon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  Delete01Icon,
  Delete02Icon,
  FileAttachmentIcon,
  InboxIcon,
  LayoutRightIcon,
  Mail01Icon,
  MailReply02Icon,
  MoreVerticalIcon,
  Refresh01Icon,
  Search01Icon,
  SlidersHorizontalIcon,
  Tick01Icon,
  UserSwitchIcon,
} from "@hugeicons/core-free-icons";
import type { ChatModel } from "@quieter/ai/chat-models";
import { EmptyMessageState } from "@quieter/app/components/empty-message-state";
import { MobileHeader } from "@quieter/app/components/mobile-header";
import { ChatMessage } from "@quieter/app/features/chat/components/chat-message";
import { ChatModelPicker } from "@quieter/app/features/chat/components/chat-model-picker";
import { MailboxColorPicker } from "@quieter/app/features/message-labels/components/mailbox-color-picker";
import { ReminderEditor } from "@quieter/app/features/reminders/reminder-editor";
import { ManagedUsageSummary } from "@quieter/app/features/settings/components/organization-settings/organization-mail-usage-settings";
import { toastError } from "@quieter/app/lib/error-toast";
import type { MailboxLabelColor } from "@quieter/mail/mailbox-organization";
import {
  Accordion,
  AccordionHeader,
  AccordionItem,
  AccordionPanel,
  AccordionTrigger,
} from "@quieter/ui/accordion";
import { ActionFooter } from "@quieter/ui/action-footer";
import {
  AlertDialog,
  AlertDialogCloseButton,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@quieter/ui/alert-dialog";
import { Autocomplete, AutocompleteField } from "@quieter/ui/autocomplete";
import { Button, LinkButton } from "@quieter/ui/button";
import { Calendar } from "@quieter/ui/calendar";
import { CardStack } from "@quieter/ui/card-stack";
import { Checkbox, CheckboxIndicator } from "@quieter/ui/checkbox";
import { cn } from "@quieter/ui/cn";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@quieter/ui/collapsible";
import { useColorMode } from "@quieter/ui/color-mode";
import { CommandMenu } from "@quieter/ui/command-menu";
import {
  ComposerActionBar,
  ComposerDictationControl,
  ComposerContextChip,
  ComposerInputGroup,
  PromptComposerFrame,
} from "@quieter/ui/composer-chrome";
import { CompositionChart } from "@quieter/ui/composition-chart";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@quieter/ui/context-menu";
import { DatePicker } from "@quieter/ui/date-picker";
import {
  Dialog,
  DialogCloseButton,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@quieter/ui/dialog";
import {
  Drawer,
  DrawerCloseButton,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@quieter/ui/drawer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuSubmenu,
  DropdownMenuSubmenuContent,
  DropdownMenuSubmenuTrigger,
  DropdownMenuTrigger,
  DropdownMenuViewport,
} from "@quieter/ui/dropdown-menu";
import { Field, FieldDescription, FieldLabel } from "@quieter/ui/field";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { ChevronRightIcon } from "@quieter/ui/icons";
import { Input } from "@quieter/ui/input";
import { InputAddon, InputGroup } from "@quieter/ui/input-group";
import { Kbd } from "@quieter/ui/kbd";
import {
  MailListRowDetails,
  MailListRowMetadata,
  mailListRowFrameVariants,
} from "@quieter/ui/mail-list-row";
import { entranceMotionVariants } from "@quieter/ui/motion";
import { Pill, PillButton } from "@quieter/ui/pill";
import type { PillTone } from "@quieter/ui/pill";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@quieter/ui/popover";
import { Schedule } from "@quieter/ui/schedule";
import type { ScheduleItem, ScheduleProps } from "@quieter/ui/schedule";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectList,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { SenderAvatar } from "@quieter/ui/sender-avatar";
import {
  SettingsCard,
  SettingsFieldRow,
  SettingsInsetRow,
  SettingsInsetRows,
  SettingsNavigationRow,
  SettingsPageHeader,
  SettingsSectionLayout,
} from "@quieter/ui/settings-layout";
import { Skeleton } from "@quieter/ui/skeleton";
import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
  SliderValue,
} from "@quieter/ui/slider";
import { SuccessPulse } from "@quieter/ui/success-pulse";
import { Surface } from "@quieter/ui/surface";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@quieter/ui/tabs";
import { Text } from "@quieter/ui/text";
import { Textarea } from "@quieter/ui/textarea";
import { ThemePicker } from "@quieter/ui/theme-picker";
import { TimePicker } from "@quieter/ui/time-picker";
import { toast } from "@quieter/ui/toast";
import { Toggle, ToggleGroup } from "@quieter/ui/toggle";
import { TokenField } from "@quieter/ui/token-field";
import type { TokenFieldToken } from "@quieter/ui/token-field";
import { Toolbar, ToolbarButton } from "@quieter/ui/toolbar";
import { WorkspaceDock } from "@quieter/ui/workspace-dock";
import {
  workspaceGutterClassName,
  WorkspaceHeader,
  WorkspaceHeaderActionSlot,
  WorkspaceSection,
} from "@quieter/ui/workspace-section";
import { useCallback, useState } from "react";
import type { ReactNode } from "react";

import { CalendarTimeZonePicker } from "../../calendar/components/calendar-time-zone-picker";
import { ThreadRailShowcase } from "./thread-rail-showcase";

// Sample data only. Real mentions come from the user's connected apps.
const showcaseTokens: TokenFieldToken[] = [
  {
    description: "Sample app",
    id: "sample-tracker",
    label: "Tracker",
    text: "@Tracker",
    tone: "purple",
  },
  {
    description: "Sample app",
    id: "sample-calendar",
    label: "Calendar",
    text: "@Calendar",
    tone: "blue",
  },
];

// Literal classes: Tailwind cannot extract an interpolated `bg-${name}`.
const surfaceTokens = [
  { cls: "bg-canvas", name: "canvas", note: "app background and sidebar" },
  { cls: "bg-panel", name: "panel", note: "workspace" },
  {
    cls: "bg-section",
    name: "section",
    note: "header trays and grouped content",
  },
  { cls: "bg-detail", name: "detail", note: "controls and nested content" },
  {
    cls: "bg-selection",
    name: "selection",
    note: "selected items and options",
  },
  { cls: "bg-card", name: "card", note: "semantic content surface" },
  { cls: "bg-muted", name: "muted", note: "quiet content surface" },
  { cls: "bg-secondary", name: "secondary", note: "secondary actions" },
  {
    cls: "bg-control",
    name: "control",
    note: "fields and quiet buttons",
  },
  {
    cls: "bg-control-hover",
    name: "control-hover",
    note: "hover, menu highlight",
  },
  { cls: "bg-control-active", name: "control-active", note: "pressed" },
];

const textTokens = [
  { cls: "text-display-lg", name: "display-lg" },
  { cls: "text-display-md", name: "display-md" },
  { cls: "text-title-lg", name: "title-lg" },
  { cls: "text-title-md", name: "title-md" },
  { cls: "text-title-sm", name: "title-sm" },
  { cls: "text-metric", name: "metric" },
  { cls: "text-body-lg", name: "body-lg" },
  { cls: "text-body", name: "body" },
  { cls: "text-body-sm", name: "body-sm" },
  { cls: "text-caption", name: "caption" },
  { cls: "text-micro", name: "micro" },
];

const pillTones: PillTone[] = [
  "gray",
  "blue",
  "cyan",
  "green",
  "yellow",
  "orange",
  "red",
  "pink",
  "purple",
];

const statusTones: PillTone[] = ["neutral", "success", "destructive"];

const scheduleDates = {
  agenda: Array.from({ length: 30 }, (_, offset) =>
    new Date(Date.UTC(2026, 9, 19 + offset)).toISOString().slice(0, 10)
  ),
  day: ["2026-10-23"],
  month: Array.from({ length: 42 }, (_, offset) =>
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
    title: "Design review",
    tone: "primary",
  },
  {
    allDay: false,
    date: "2026-10-20",
    endMinute: 690,
    id: "sample-overlap",
    startMinute: 630,
    title: "Customer conversation",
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
    title: "Weekly planning",
    tone: "primary",
  },
  {
    allDay: false,
    date: "2026-10-23",
    endMinute: 720,
    id: "sample-walk",
    startMinute: 690,
    title: "A walk outside",
    tone: "success",
  },
  {
    allDay: false,
    date: "2026-10-23",
    endMinute: 810,
    id: "sample-lunch",
    startMinute: 750,
    title: "Lunch with the team",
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
    color: "#000000",
    date: "2026-10-21",
    endMinute: 555,
    id: "sample-short-black",
    startMinute: 540,
    title: "Quick check-in",
  },
  {
    allDay: false,
    color: "#ffffff",
    date: "2026-10-21",
    endMinute: 600,
    id: "sample-short-white",
    startMinute: 570,
    title: "Review notes and next steps with the team",
  },
  {
    allDay: false,
    color: "#ffff00",
    date: "2026-10-22",
    endMinute: 585,
    id: "sample-short-yellow",
    startMinute: 540,
    title: "Project catch-up",
  },
  {
    allDay: false,
    color: "#800080",
    date: "2026-10-22",
    detail: "A longer conversation",
    endMinute: 705,
    id: "sample-purple",
    startMinute: 615,
    title: "Planning the next chapter of the product together",
  },
];

const ScheduleShowcase = () => {
  const [view, setView] = useState<ScheduleProps["view"]>("week");
  const [items, setItems] = useState(sampleScheduleItems);
  const [selectedId, setSelectedId] = useState<string>();
  const [showPreview, setShowPreview] = useState(false);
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

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {(
          ["day", "week", "month", "agenda"] satisfies ScheduleProps["view"][]
        ).map((option) => (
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
        <Button
          aria-pressed={showPreview}
          onClick={() => {
            setShowPreview((previous) => !previous);
          }}
          size="sm"
          variant="option"
        >
          Preview a new event
        </Button>
        <Button
          onClick={() => {
            setItems(sampleScheduleItems);
            setSelectedId(undefined);
            setShowPreview(false);
          }}
          size="sm"
          variant="secondary"
        >
          Reset example
        </Button>
      </div>
      <WorkspaceSection className="h-112" layout="surface">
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
        />
      </WorkspaceSection>
      <p className="text-caption text-muted-fg">
        {selectedId
          ? `Selected ${items.find((item) => item.id === selectedId)?.title ?? "event"}.`
          : "Choose a slot to add an event. Drag events to move them, or use the bottom handle and arrow keys to resize."}
      </p>
    </div>
  );
};

const WorkspaceDockShowcase = () => {
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-3">
      <Button
        onClick={() => {
          setOpen((current) => !current);
        }}
        variant="secondary"
      >
        {open ? "Close side panel" : "Open side panel"}
      </Button>
      <div className="flex h-64">
        <WorkspaceDock
          open={open}
          sidebar={
            <div
              className={cn(
                workspaceGutterClassName,
                "h-full p-(--workspace-gutter) xl:pl-0"
              )}
            >
              <WorkspaceSection className="h-full" layout="surface">
                <div className="space-y-3 p-4">
                  <Text weight="medium">Side panel</Text>
                  <Text size="sm" tone="muted">
                    The panel slides at its full width.
                  </Text>
                  <Button
                    onClick={() => {
                      setOpen(false);
                    }}
                    variant="secondary"
                  >
                    Close panel
                  </Button>
                </div>
              </WorkspaceSection>
            </div>
          }
        >
          <WorkspaceSection>
            <WorkspaceHeader>
              <div className="flex items-center gap-2">
                <Input
                  aria-label="Workspace search"
                  className="min-w-0 flex-1"
                  placeholder="Search"
                />
                <WorkspaceHeaderActionSlot
                  className="data-[visible=false]:-ms-2"
                  visible={!open}
                >
                  <IconButtonTooltip label="Open side panel">
                    <Button
                      chrome="toolbar"
                      aria-label="Open side panel"
                      onClick={() => {
                        setOpen(true);
                      }}
                      size="icon"
                      variant="toolbar"
                    >
                      <Icon aria-hidden icon={LayoutRightIcon} />
                    </Button>
                  </IconButtonTooltip>
                </WorkspaceHeaderActionSlot>
              </div>
            </WorkspaceHeader>
            <div className="space-y-3 p-4">
              <Text weight="medium">Workspace</Text>
              <Text size="sm" tone="muted">
                Text and controls keep their size as the workspace adjusts.
              </Text>
              <Input aria-label="Workspace draft" placeholder="Write a draft" />
            </div>
          </WorkspaceSection>
        </WorkspaceDock>
      </div>
    </div>
  );
};

const Section = ({
  children,
  description,
  title,
}: {
  children: ReactNode;
  description?: string;
  title: string;
}) => (
  <section className="border-t border-border pt-8">
    <Text as="h2" size="lg" truncate weight="medium">
      {title}
    </Text>
    {description === undefined ? null : (
      <p className="mt-1 text-body-sm text-muted-fg">{description}</p>
    )}
    <div className="mt-5">{children}</div>
  </section>
);

const Row = ({ children, label }: { children: ReactNode; label: string }) => (
  <div className="flex flex-col gap-2 py-3 @md:flex-row @md:items-center @md:gap-6">
    <p className="w-44 shrink-0 text-body-sm text-muted-fg">{label}</p>
    <div className="flex min-w-0 flex-wrap items-center gap-3">{children}</div>
  </div>
);

const copySampleKey = async () => {
  try {
    await navigator.clipboard.writeText(
      "example_key_for_documentation_only_not_a_real_credential"
    );
    toast.success("Copied sample key.");
  } catch (error) {
    toastError(error, {
      boundary: "clipboard",
      fallback: "Could not copy sample key.",
    });
  }
};

export const DesignSystemShowcase = () => {
  const { colorMode, setColorMode } = useColorMode();
  const [entrancePreview, setEntrancePreview] = useState(0);
  const [successPulse, setSuccessPulse] = useState(false);
  const [checked, setChecked] = useState(true);
  const [commandIndex, setCommandIndex] = useState(0);
  const [chatModel, setChatModel] = useState<ChatModel | "auto">("auto");
  const [assistantMessage, setAssistantMessage] = useState("");
  const [tokenFieldValue, setTokenFieldValue] = useState(
    "When it's a bug, use @Tracker to file it."
  );
  const [boxChecked, setBoxChecked] = useState(true);
  const [inlineName, setInlineName] = useState("Project updates");
  const [inlineNameDraft, setInlineNameDraft] = useState<string | null>(null);
  const focusNameInput = useCallback((input: HTMLInputElement | null) => {
    input?.focus();
    input?.select();
  }, []);
  const [labelColor, setLabelColor] = useState<MailboxLabelColor>("blue");
  const [settingsDialogOpen, setSettingsDialogOpen] = useState(false);
  const [cardStackPinned, setCardStackPinned] = useState(false);
  const [showPromptContext, setShowPromptContext] = useState(true);
  const [location, setLocation] = useState("");
  const [recipient, setRecipient] = useState("");
  const [showRecipientChip, setShowRecipientChip] = useState(true);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [date, setDate] = useState("2026-10-27");
  const [time, setTime] = useState("14:35");
  const [reminderEditorOpen, setReminderEditorOpen] = useState(false);
  const [reminderDueAt, setReminderDueAt] = useState(() =>
    new Date(Date.now() + 86_400_000).toISOString()
  );
  const [timeZone, setTimeZone] = useState("Europe/Berlin");

  return (
    <main className="@container min-h-dvh text-fg">
      <div className="mx-auto w-full max-w-4xl space-y-8 px-6 py-10">
        <header>
          <Text as="h1" size="lg" truncate weight="medium">
            quieter design system
          </Text>
          <p className="mt-2 max-w-prose text-body-sm text-muted-fg">
            Every control the product composes from. If a surface needs
            something that is not here, extend a primitive rather than inventing
            one locally. Use the theme controls to review the same components
            across palettes.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button
              onClick={() => {
                setColorMode(colorMode === "dark" ? "light" : "dark");
              }}
              variant="secondary"
            >
              {colorMode === "dark" ? "Switch to light" : "Switch to dark"}
            </Button>
            <ThemePicker />
          </div>
        </header>

        <Section
          description="The command palette lists grouped actions with leading icons, compact keycaps and reasons for unavailable actions. Editor suggestions use the popup chrome of the same component."
          title="Command menu"
        >
          <div className="overflow-hidden rounded-panel border border-fg/10 bg-panel">
            <CommandMenu
              activeIndex={commandIndex}
              chrome="dialog"
              id="showcase-commands"
              items={[
                {
                  group: "Conversation actions",
                  icon: <Icon icon={MailReply02Icon} />,
                  id: "reply",
                  label: "Reply",
                  shortcut: (
                    <Kbd aria-hidden size="sm">
                      R
                    </Kbd>
                  ),
                },
                {
                  disabledReason: "Wait for the current action to finish.",
                  group: "Conversation actions",
                  icon: <Icon icon={CheckmarkCircle02Icon} />,
                  id: "done",
                  label: "Mark conversation Done",
                  shortcut: (
                    <Kbd aria-hidden size="sm">
                      E
                    </Kbd>
                  ),
                },
                {
                  group: "Conversation actions",
                  icon: <Icon icon={Delete01Icon} />,
                  id: "trash",
                  label: "Move to Trash",
                  shortcut: (
                    <Kbd aria-hidden size="sm">
                      #
                    </Kbd>
                  ),
                  tone: "destructive",
                },
                {
                  group: "Views",
                  icon: <Icon icon={InboxIcon} />,
                  id: "inbox",
                  label: "Go to Inbox",
                  shortcut: (
                    <span aria-hidden className="flex items-center gap-1">
                      <Kbd size="sm">G</Kbd>
                      <span className="text-micro text-muted-fg">→</span>
                      <Kbd size="sm">I</Kbd>
                    </span>
                  ),
                },
                {
                  description: "alex@example.com",
                  group: "Accounts",
                  icon: <Icon icon={UserSwitchIcon} />,
                  id: "switch",
                  label: "Switch to Work",
                },
              ]}
              onHighlight={setCommandIndex}
              onSelect={() => {
                toast("Example command selected");
              }}
              selectionHint="select"
            />
          </div>
        </Section>

        <Section
          description="A quiet map for long threads. Move toward the marks to feel the pull, then get closer to preview a message."
          title="Thread navigator"
        >
          <ThreadRailShowcase />
        </Section>

        <Section
          description="Canvas, Panel, Section and Detail establish the same hierarchy across every view. Semantic action and state roles remain independent."
          title="Surfaces"
        >
          <div className="grid grid-cols-2 gap-3 @md:grid-cols-3">
            {surfaceTokens.map((token) => (
              <div
                className={cn("rounded-md border border-border p-4", token.cls)}
                key={token.name}
              >
                <p className="text-body-sm font-medium text-fg">{token.name}</p>
                <p className="text-micro text-muted-fg">{token.note}</p>
              </div>
            ))}
          </div>
        </Section>

        <Section title="Surface composition">
          <Surface padding="comfortable" variant="panel">
            <div className="flex flex-col gap-6">
              <Text weight="medium">Comfortable standalone panel</Text>
              <Surface padding="dense">
                <Text size="sm">Dense section content</Text>
              </Surface>
            </div>
          </Surface>
          <Surface chrome="compact" padding="snug" variant="section">
            <Text size="sm" weight="medium">
              Compact section
            </Text>
            <Text size="caption" tone="muted">
              A quiet summary with twelve pixel content padding.
            </Text>
          </Surface>
          <Surface padding="compact" variant="panel">
            <Surface padding="compact">
              <div className="p-4">
                <Text weight="medium">Standalone panel</Text>
              </div>
              <Surface chrome="inset" variant="detail">
                <Text size="sm">
                  Panel, Section, and Detail share one surface ladder.
                </Text>
              </Surface>
            </Surface>
          </Surface>
          <div className="flex">
            <Surface padding="tray" variant="floating">
              <Text className="ms-2 me-1.5" size="sm" weight="medium">
                3 selected
              </Text>
              <Button chrome="toolbar" size="sm" variant="outline">
                Actions
              </Button>
            </Surface>
          </div>
          <Surface variant="selection">
            <Text size="sm" weight="medium">
              Selected item
            </Text>
            <Text size="sm">
              Selection stays distinct from its parent surface.
            </Text>
          </Surface>
          <WorkspaceSection layout="surface">
            <WorkspaceHeader>
              <div className="flex items-center gap-3">
                <InputGroup chrome="toolbar" className="flex-1">
                  <Input
                    aria-label="Sample panel search"
                    chrome="attached"
                    placeholder="Search"
                  />
                </InputGroup>
                <Button chrome="toolbar" variant="secondary">
                  Refresh
                </Button>
              </div>
            </WorkspaceHeader>
            <div className="px-2 pb-2">
              <Surface padding="compact">
                <div className="p-4">
                  <Text weight="medium">Section</Text>
                </div>
                <Surface chrome="inset" variant="detail">
                  <Text size="sm">
                    Details stay one shade above their group.
                  </Text>
                </Surface>
              </Surface>
            </div>
          </WorkspaceSection>
        </Section>

        <Section
          description="The workspace and its full-width side panel move together without scaling the content."
          title="Workspace dock"
        >
          <WorkspaceDockShowcase />
        </Section>

        <Section
          title="Usage summary"
          description="Sample shared account usage. Hover or focus a category for each team's contribution, or a team for its breakdown."
        >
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
        </Section>

        <Section title="Composition chart">
          <CompositionChart
            description="The share and count for each subscription plan."
            segments={[
              { color: "var(--q-purple)", label: "Pro", value: 38 },
              { color: "var(--q-cyan)", label: "Managed", value: 12 },
            ]}
            title="Sample subscriptions"
          />
        </Section>

        <Section title="Borders">
          <div className="flex flex-wrap gap-3">
            <div className="rounded-md border border-border px-4 py-3 text-body-sm">
              border
            </div>
            <div className="rounded-md border border-border-strong px-4 py-3 text-body-sm">
              border-strong
            </div>
          </div>
        </Section>

        <Section
          description="Product icons share one stroke weight. Small controls use 14px icons, standard controls use 16px, and prominent actions use 20px."
          title="Icons"
        >
          <div className="flex flex-wrap items-center gap-8">
            {[14, 16, 20].map((size) => (
              <div className="flex items-center gap-3" key={size}>
                <Icon icon={Mail01Icon} size={size} />
                <Icon icon={Refresh01Icon} size={size} />
                <Icon icon={Tick01Icon} size={size} />
                <span className="text-caption text-muted-fg">{size}px</span>
              </div>
            ))}
          </div>
        </Section>

        <Section
          description="Every size in the product comes from this scale. No arbitrary sizes: if a design lands between two steps, take the smaller one."
          title="Typography"
        >
          <div className="space-y-2">
            {textTokens.map((token) => (
              <div className="flex items-baseline gap-4" key={token.name}>
                <span className="w-28 shrink-0 text-micro text-muted-fg">
                  {token.name}
                </span>
                <span className={cn("truncate text-fg", token.cls)}>
                  Quiet structure
                </span>
              </div>
            ))}
          </div>
          <Row label="Product headings">
            <Text as="h3" size="lg" weight="medium">
              Workspace heading
            </Text>
            <Text as="h3" size="title" weight="medium">
              Welcome back
            </Text>
          </Row>
          <Row label="Dense text">
            <Text size="sm" weight="medium">
              Section heading
            </Text>
            <Text size="sm" tone="muted">
              Supporting text
            </Text>
          </Row>
          <Row label="Conversation text">
            <div className="flex w-full min-w-0 flex-col gap-4">
              <ChatMessage
                approvals={[]}
                isStreaming={false}
                message={{
                  id: "design-system-user",
                  parts: [
                    {
                      text: "Can you find the latest reply?\n\nPlease include a short summary.",
                      type: "text",
                    },
                  ],
                  role: "user",
                }}
              />
              <ChatMessage
                approvals={[]}
                isStreaming={false}
                message={{
                  id: "design-system-assistant",
                  parts: [
                    {
                      input: { query: "design review" },
                      output: {
                        category: "inbox",
                        fetchedAt: "2026-11-06T12:00:00Z",
                        messages: [
                          {
                            from: "Alex <alex@example.invalid>",
                            id: "design-system-mail",
                            subject: "Design review",
                            threadId: "design-system-thread",
                          },
                        ],
                        query: "design review",
                        status: "success",
                      },
                      state: "output-available",
                      toolCallId: "design-system-search",
                      type: "tool-search_gmail",
                    },
                    {
                      text: "Here is the latest reply and a **short summary**.",
                      type: "text",
                    },
                  ],
                  role: "assistant",
                }}
              />
            </div>
          </Row>
          <Row label="Truncated heading">
            <Text
              as="h3"
              className="max-w-48"
              size="sm"
              truncate
              weight="medium"
            >
              A long heading keeps its place without wrapping onto another line
            </Text>
          </Row>
        </Section>

        <Section title="Sender avatars">
          <Row label="Sizes">
            <SenderAvatar fallbackLabel="S" size="xs" />
            <SenderAvatar fallbackLabel="N" size="sm" />
            <SenderAvatar fallbackLabel="A" />
          </Row>
          <Row label="Inset keyboard focus">
            <div className="overflow-hidden">
              <Button focusRing="inset" variant="ghost">
                Mailbox row
              </Button>
            </div>
          </Row>
        </Section>

        <Section
          description="Stacked rows keep two lines, or three with a compact footer. Adaptive rows place the sender, subject, and metadata on one line when their list container is wide enough."
          title="Mail list rows"
        >
          <div className="@container space-y-px">
            <div
              className={mailListRowFrameVariants({
                accent: "yellow",
                layout: "stacked",
              })}
            >
              <MailListRowDetails
                inset="balanced"
                layout="stacked"
                metadata={
                  <MailListRowMetadata attachmentCount={2} messageCount={1} />
                }
                sender="Nora Patel"
                senderEmail="nora@example.test"
                subject="The updated project files are ready for your review"
                subjectTrailing={
                  <Pill chrome="outline" shape="round" size="xs" tone="blue">
                    Work
                  </Pill>
                }
                timestamp="10:42"
                unread
              />
            </div>
            <div
              className={mailListRowFrameVariants({
                accent: "yellow",
                layout: "adaptive",
              })}
            >
              <MailListRowDetails
                actions={
                  <IconButtonTooltip label="Mark conversation Done">
                    <Button
                      aria-label="Mark conversation Done"
                      fullWidth
                      size="xs"
                      type="button"
                      variant="row-action"
                    >
                      <Icon aria-hidden icon={CheckmarkCircle02Icon} />
                      <span className="hidden @3xl:inline">Done</span>
                    </Button>
                  </IconButtonTooltip>
                }
                active
                inset="balanced"
                metadata={
                  <MailListRowMetadata
                    attachmentCount={2}
                    messageCount={4}
                    title="Project brief.pdf, Budget.xlsx"
                  />
                }
                badge={
                  <Pill shape="round" size="xs" tone="purple">
                    Team
                  </Pill>
                }
                layout="adaptive"
                sender="Alex Morgan"
                senderEmail="alex@example.test"
                senderPrefix="To "
                subject="A longer subject stays on one line and truncates when the list gets narrower"
                subjectTrailing={
                  <>
                    <Pill
                      chrome="outline"
                      shape="round"
                      size="adaptive"
                      tone="blue"
                    >
                      Work
                    </Pill>
                    <Pill
                      chrome="outline"
                      shape="round"
                      size="adaptive"
                      tone="purple"
                    >
                      Projects
                    </Pill>
                    <Pill
                      chrome="none"
                      shape="round"
                      size="adaptive"
                      tone="neutral"
                    >
                      +1
                    </Pill>
                  </>
                }
                timestamp="Yesterday"
              />
            </div>
            <div className={mailListRowFrameVariants({ layout: "adaptive" })}>
              <MailListRowDetails
                layout="adaptive"
                sender="Nora Patel"
                senderEmail="nora@example.test"
                subject="Optional labels and counts keep the same column positions"
                subjectTrailing={
                  <Pill chrome="outline" shape="round" size="xs" tone="blue">
                    Work
                  </Pill>
                }
                timestamp="10:42"
              />
            </div>
            <div className={mailListRowFrameVariants({ lines: "three" })}>
              <MailListRowDetails
                footer={
                  <>
                    <Icon
                      aria-hidden
                      icon={Clock01Icon}
                      size={12}
                      tone="muted"
                    />
                    <span className="truncate">Dec 4, 2026, 9:00 AM</span>
                  </>
                }
                sender="Alex Morgan"
                senderEmail="alex@example.test"
                senderPrefix="To "
                subject="Scheduled rows add a compact send time line"
                timestamp="Dec 4"
              />
            </div>
          </div>
        </Section>

        <Section title="Success feedback">
          <Button
            disabled={successPulse}
            onClick={() => {
              setSuccessPulse(true);
            }}
            type="button"
            variant="secondary"
          >
            <SuccessPulse
              active={successPulse}
              onComplete={() => {
                setSuccessPulse(false);
              }}
            >
              <Icon aria-hidden icon={Tick01Icon} />
            </SuccessPulse>
            Try success pulse
          </Button>
        </Section>
        <Section title="Toasts">
          <Row label="Undo action">
            <Button
              onClick={() => {
                toast.success("Message sent.", {
                  action: {
                    label: "Undo",
                    onClick: () => {
                      toast.success("Send undone.");
                    },
                  },
                });
              }}
              type="button"
              variant="secondary"
            >
              Show Undo toast
            </Button>
          </Row>
        </Section>
        <Section title="Buttons">
          <Row label="Variants">
            <Button type="button">Primary</Button>
            <Button type="button" variant="secondary">
              Secondary
            </Button>
            <Button type="button" variant="outline">
              Outline
            </Button>
            <Button type="button" variant="ghost">
              Ghost
            </Button>
            <Button type="button" variant="destructive">
              Destructive
            </Button>
          </Row>
          <Row label="Sizes">
            <Button size="sm" type="button">
              Small
            </Button>
            <Button type="button">Default</Button>
            <Button
              chrome="toolbar"
              size="field"
              type="button"
              variant="secondary"
            >
              Field action
            </Button>
            <Button size="lg" type="button">
              Large
            </Button>
          </Row>
          <Row label="Icon, with tooltip">
            <IconButtonTooltip label="Delete">
              <Button aria-label="Delete" size="icon-sm" variant="destructive">
                <Icon aria-hidden icon={Delete02Icon} />
              </Button>
            </IconButtonTooltip>
            <IconButtonTooltip label="Mail">
              <Button aria-label="Mail" size="icon" variant="ghost">
                <Icon aria-hidden icon={Mail01Icon} />
              </Button>
            </IconButtonTooltip>
          </Row>
          <Row label="Icon, dense row">
            <IconButtonTooltip label="Expand group">
              <Button aria-label="Expand group" size="icon-2xs" variant="ghost">
                <ChevronRightIcon viewBox="-4 -4 24 24" />
              </Button>
            </IconButtonTooltip>
          </Row>
          <Row label="Toolbar control">
            <IconButtonTooltip label="Refresh">
              <Button aria-label="Refresh" size="icon" variant="toolbar">
                <Icon aria-hidden icon={Refresh01Icon} />
              </Button>
            </IconButtonTooltip>
          </Row>
          <Row label="Multiline copy action">
            <div className="flex w-64 max-w-full">
              <Button
                fullWidth
                onClick={() => {
                  void copySampleKey();
                }}
                size="auto"
                variant="outline"
              >
                <code className="font-mono text-caption break-all">
                  example_key_for_documentation_only_not_a_real_credential
                </code>
              </Button>
            </div>
          </Row>
          <Row label="Disabled">
            <Button disabled type="button">
              Primary
            </Button>
            <Button disabled type="button" variant="outline">
              Outline
            </Button>
          </Row>
          <Row label="Full width">
            <div className="flex w-64 flex-col gap-2">
              <Button fullWidth size="sm">
                Small action
              </Button>
              <Button fullWidth>Default action</Button>
              <LinkButton fullWidth to="/design-system" variant="outline">
                Link action
              </LinkButton>
            </div>
          </Row>
          <Row label="Full-width footers">
            <Dialog>
              <DialogTrigger render={<Button variant="outline" />}>
                Open dialog
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Changes saved</DialogTitle>
                  <DialogDescription>
                    Your preferences are up to date.
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <DialogCloseButton variant="default">Done</DialogCloseButton>
                </DialogFooter>
              </DialogContent>
            </Dialog>
            <AlertDialog>
              <AlertDialogTrigger render={<Button variant="outline" />}>
                Open alert
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Setup complete</AlertDialogTitle>
                  <AlertDialogDescription>
                    Your inbox is ready to use.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCloseButton variant="default">
                    Got it
                  </AlertDialogCloseButton>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
            <Drawer direction="right">
              <DrawerTrigger asChild>
                <Button variant="outline">Open drawer</Button>
              </DrawerTrigger>
              <DrawerContent>
                <DrawerHeader>
                  <DrawerTitle>Changes saved</DrawerTitle>
                  <DrawerDescription>
                    Your preferences are up to date.
                  </DrawerDescription>
                </DrawerHeader>
                <DrawerFooter>
                  <DrawerCloseButton variant="default">Done</DrawerCloseButton>
                </DrawerFooter>
              </DrawerContent>
            </Drawer>
          </Row>
          <Row label="Paired footer actions">
            <div className="w-80">
              <ActionFooter>
                <Button variant="secondary">Cancel</Button>
                <Button>Apply</Button>
              </ActionFooter>
            </div>
          </Row>
          <Row label="Three footer actions">
            <div className="w-80">
              <ActionFooter>
                <Button variant="secondary">Cancel</Button>
                <Button variant="destructive">Delete</Button>
                <Button>Save</Button>
              </ActionFooter>
            </div>
          </Row>
        </Section>

        <Section title="Motion and disclosures">
          <Row label="Menu and submenu">
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" />}>
                Open menu
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem>Mark as read</DropdownMenuItem>
                <DropdownMenuItem>Archive</DropdownMenuItem>
                <DropdownMenuCheckboxItem defaultChecked>
                  Show previews
                </DropdownMenuCheckboxItem>
                <DropdownMenuSubmenu>
                  <DropdownMenuSubmenuTrigger>
                    Move to
                  </DropdownMenuSubmenuTrigger>
                  <DropdownMenuSubmenuContent>
                    <DropdownMenuItem>Inbox</DropdownMenuItem>
                    <DropdownMenuItem>Spam</DropdownMenuItem>
                  </DropdownMenuSubmenuContent>
                </DropdownMenuSubmenu>
              </DropdownMenuContent>
            </DropdownMenu>
          </Row>
          <Row label="Scrolling menu">
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" />}>
                Open long menu
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" scroll="viewport">
                <DropdownMenuViewport className="max-h-48">
                  {[
                    "Inbox",
                    "Starred",
                    "Snoozed",
                    "Sent",
                    "Drafts",
                    "Scheduled",
                    "Archive",
                    "Spam",
                    "Trash",
                  ].map((label) => (
                    <DropdownMenuItem key={label}>{label}</DropdownMenuItem>
                  ))}
                </DropdownMenuViewport>
              </DropdownMenuContent>
            </DropdownMenu>
          </Row>
          <Row label="Context menu">
            <ContextMenu>
              <ContextMenuTrigger render={<Button variant="outline" />}>
                Right-click here
              </ContextMenuTrigger>
              <ContextMenuContent align="start">
                <ContextMenuCheckboxItem closeOnSelect defaultChecked>
                  Show count
                </ContextMenuCheckboxItem>
                <ContextMenuSeparator />
                <ContextMenuItem>
                  <Icon aria-hidden icon={SlidersHorizontalIcon} />
                  Customize sidebar
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          </Row>
          <Row label="Content entrances">
            <Button
              onClick={() => {
                setEntrancePreview((current) => current + 1);
              }}
              variant="secondary"
            >
              Replay entrances
            </Button>
            <div className="flex items-center gap-3" key={entrancePreview}>
              <div className={entranceMotionVariants()}>
                <Pill>Fade</Pill>
              </div>
              <div className={entranceMotionVariants({ effect: "pop" })}>
                <Pill>Pop</Pill>
              </div>
              <div className={entranceMotionVariants({ effect: "slide" })}>
                <Pill>Slide</Pill>
              </div>
            </div>
          </Row>
          <Row label="Revealed field">
            <Field className="w-64 max-w-full" key={entrancePreview} reveal>
              <FieldLabel htmlFor="revealed-field">Event location</FieldLabel>
              <Input id="revealed-field" placeholder="Add a location" />
            </Field>
          </Row>
          <Row label="Delivery disclosure">
            <Accordion className="w-80 max-w-full">
              <AccordionItem value="delivery">
                <AccordionHeader>
                  <AccordionTrigger>Delivery details</AccordionTrigger>
                </AccordionHeader>
                <AccordionPanel>
                  The recipient accepted this sample message.
                </AccordionPanel>
              </AccordionItem>
              <AccordionItem value="attachment">
                <AccordionHeader>
                  <AccordionTrigger
                    indicator={<Icon aria-hidden icon={FileAttachmentIcon} />}
                  >
                    Attachment details
                  </AccordionTrigger>
                </AccordionHeader>
                <AccordionPanel>
                  One sample attachment is included.
                </AccordionPanel>
              </AccordionItem>
            </Accordion>
          </Row>
          <Row label="Technical disclosure">
            <Collapsible>
              <CollapsibleTrigger variant="text">
                Show technical details
              </CollapsibleTrigger>
              <CollapsiblePanel>
                <div className="min-h-0 overflow-hidden">
                  <Text as="p" className="mt-2" size="sm" tone="muted">
                    This sample message was delivered successfully.
                  </Text>
                </div>
              </CollapsiblePanel>
            </Collapsible>
          </Row>
          <Row label="Activity transcript">
            <Collapsible className="w-80 max-w-full">
              <CollapsibleTrigger className="max-w-full" variant="text">
                <Icon aria-hidden icon={Search01Icon} />
                <span className="truncate">Searched mail, read an email</span>
              </CollapsibleTrigger>
              <CollapsiblePanel variant="transcript">
                <ol className="space-y-3">
                  <li className="flex min-w-0 items-center gap-2">
                    <Icon
                      aria-hidden
                      icon={Search01Icon}
                      size={14}
                      tone="muted"
                    />
                    <Text as="span" size="caption" tone="muted" truncate>
                      Searched mail for the project update
                    </Text>
                  </li>
                  <li className="flex min-w-0 items-center gap-2">
                    <Icon
                      aria-hidden
                      icon={Mail01Icon}
                      size={14}
                      tone="muted"
                    />
                    <Text as="span" size="caption" tone="muted" truncate>
                      Read the project update
                    </Text>
                  </li>
                </ol>
              </CollapsiblePanel>
            </Collapsible>
          </Row>
        </Section>

        <Section title="Form controls">
          <Row label="Autocomplete">
            <Autocomplete
              aria-label="Example location"
              value={location}
              onValueChange={setLocation}
              options={["Studio", "Boardroom"]}
              placeholder="Add a location"
            />
          </Row>
          <Row label="Autocomplete field">
            <Field>
              <FieldLabel className="sr-only">Example recipient</FieldLabel>
              <ComposerInputGroup>
                {showRecipientChip ? (
                  <ComposerContextChip
                    description="alex@example.com"
                    label="Alex"
                    onRemove={() => {
                      setShowRecipientChip(false);
                    }}
                    surface="field"
                  />
                ) : null}
                <AutocompleteField
                  chrome="composer-token"
                  onDismiss={() => {
                    setSuggestionsOpen(false);
                  }}
                  onSuggestionSelect={(email) => {
                    setRecipient(email);
                    setSuggestionsOpen(false);
                    return email.length;
                  }}
                  onValueChange={(nextValue) => {
                    setRecipient(nextValue);
                    setSuggestionsOpen(nextValue.trim().length > 1);
                  }}
                  open={suggestionsOpen}
                  placeholder="Try ma"
                  suggestions={[
                    {
                      description: "maya@example.com",
                      label: "Maya Chen",
                      value: "maya@example.com",
                    },
                    { label: "mail@example.com", value: "mail@example.com" },
                  ].filter(({ label, value }) =>
                    `${label} ${value}`
                      .toLowerCase()
                      .includes(recipient.trim().toLowerCase())
                  )}
                  value={recipient}
                />
              </ComposerInputGroup>
            </Field>
          </Row>
          <Row label="Date and time">
            <div className="flex gap-2">
              <DatePicker
                aria-label="Example date"
                value={date}
                onValueChange={setDate}
              />
              <TimePicker
                aria-label="Example time"
                value={time}
                onValueChange={setTime}
              />
            </div>
          </Row>
          <Row label="Date and time, quiet">
            <div className="flex gap-2">
              <DatePicker
                chrome="ghost"
                aria-label="Quiet example date"
                value={date}
                onValueChange={setDate}
              />
              <TimePicker
                chrome="ghost"
                aria-label="Quiet example time"
                value={time}
                onValueChange={setTime}
              />
            </div>
          </Row>
          <Row label="Mini calendar, visible week">
            <Calendar
              defaultMonth={new Date(2026, 10, 18)}
              highlightedRange={{
                from: new Date(2026, 10, 16),
                to: new Date(2026, 10, 22),
              }}
              mode="single"
              navPlacement="end"
              selected={new Date(2026, 10, 18)}
            />
          </Row>
          <Row label="Content skeleton">
            <Skeleton className="h-3 w-32" />
          </Row>
          <Row label="Input">
            <Input
              aria-label="Default input"
              className="w-64"
              placeholder="Placeholder"
            />
          </Row>
          <Row label="Input, small">
            <Input
              aria-label="Small input"
              className="w-64"
              placeholder="Search settings"
              size="sm"
            />
          </Row>
          <Row label="Inline name">
            <div className="w-64">
              {inlineNameDraft === null ? (
                <Button
                  aria-label="Edit example name"
                  className="w-full"
                  onClick={() => {
                    setInlineNameDraft(inlineName);
                  }}
                  size="text"
                  variant="inline-edit"
                >
                  <span className="truncate">{inlineName}</span>
                </Button>
              ) : (
                <Input
                  aria-label="Example name"
                  chrome="ghost"
                  onBlur={() => {
                    setInlineName(inlineNameDraft.trim() || inlineName);
                    setInlineNameDraft(null);
                  }}
                  onChange={(event) => {
                    setInlineNameDraft(event.currentTarget.value);
                  }}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) {
                      return;
                    }
                    if (event.key === "Escape") {
                      setInlineNameDraft(null);
                    } else if (event.key === "Enter") {
                      event.currentTarget.blur();
                    }
                  }}
                  ref={focusNameInput}
                  size="sm"
                  value={inlineNameDraft}
                />
              )}
            </div>
          </Row>
          <Row label="Inline field, resting and editing">
            <div className="flex w-64 flex-col gap-1">
              <Button
                className="w-full"
                size="inline-field"
                variant="inline-edit"
              >
                <span className="truncate">Project updates</span>
              </Button>
              <Input
                aria-label="Example field name"
                defaultValue="Project updates"
                size="sm"
              />
            </div>
          </Row>
          <Row label="Color picker">
            <MailboxColorPicker
              label="Example color"
              onChange={setLabelColor}
              value={labelColor}
            />
            <MailboxColorPicker
              label="Edit example color"
              onChange={setLabelColor}
              trigger="swatch"
              value={labelColor}
            />
            <MailboxColorPicker
              label="Example group color"
              onChange={setLabelColor}
              swatchShape="circle"
              value={labelColor}
            />
          </Row>
          <Row label="Search input">
            <InputGroup className="w-64">
              <InputAddon
                aria-hidden
                className="ml-3 flex shrink-0 items-center"
              >
                <Icon icon={Search01Icon} size={14} tone="muted" />
              </InputAddon>
              <Input
                aria-label="Search samples"
                chrome="attached"
                placeholder="Search"
              />
            </InputGroup>
          </Row>
          <Row label="Large input group">
            <InputGroup className="w-80 max-w-full" size="lg" surface="panel">
              <Input
                aria-label="Email address"
                chrome="attached"
                placeholder="you@example.com"
                size="lg"
                type="email"
              />
              <Button className="mr-0.5">Join</Button>
            </InputGroup>
          </Row>
          <Row label="Borderless input">
            <Input
              aria-label="Example borderless input"
              chrome="ghost"
              className="w-64"
              placeholder="Focus to edit"
            />
            <Input
              aria-label="Example borderless title"
              chrome="ghost"
              className="w-64"
              defaultValue="Event title"
              size="lg"
            />
          </Row>
          <Row label="Input, invalid">
            <Input
              aria-invalid
              aria-label="Invalid input"
              className="w-64"
              defaultValue="Not an email"
            />
          </Row>
          <Row label="Compound address">
            <InputGroup className="w-80 max-w-full">
              <Input
                aria-label="Mailbox name"
                chrome="attached"
                defaultValue="support"
              />
              <InputAddon aria-hidden>@</InputAddon>
              <Select defaultValue="example.test">
                <SelectTrigger aria-label="Mailbox domain" variant="attached">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectList>
                    <SelectItem value="example.test">example.test</SelectItem>
                    <SelectItem value="studio.test">studio.test</SelectItem>
                  </SelectList>
                </SelectContent>
              </Select>
            </InputGroup>
          </Row>
          <Row label="Two-line selection">
            <div className="w-64 max-w-full">
              <Select
                defaultValue="alice@example.test"
                items={[
                  { label: "Alice Moreno", value: "alice@example.test" },
                  { label: "Dana Rios", value: "dana@example.test" },
                ]}
              >
                <SelectTrigger aria-label="Contact" size="auto">
                  <SelectValue>
                    {(address: string) => (
                      <span className="flex flex-col items-start">
                        {address === "alice@example.test"
                          ? "Alice Moreno"
                          : "Dana Rios"}
                        <Text as="span" size="caption" tone="muted">
                          {address}
                        </Text>
                      </span>
                    )}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectList>
                    <SelectItem value="alice@example.test">
                      Alice Moreno
                    </SelectItem>
                    <SelectItem value="dana@example.test">Dana Rios</SelectItem>
                  </SelectList>
                </SelectContent>
              </Select>
            </div>
          </Row>
          <Row label="Searchable choice">
            <CalendarTimeZonePicker
              aria-label="Sample time zone"
              className="w-64 max-w-full"
              onValueChange={setTimeZone}
              value={timeZone}
            />
          </Row>
          <Row label="Searchable toolbar choice">
            <CalendarTimeZonePicker
              aria-label="Sample toolbar time zone"
              className="max-w-40"
              onValueChange={setTimeZone}
              size="sm"
              value={timeZone}
              variant="ghost"
            />
          </Row>
          <Row label="Searchable choice, disabled">
            <CalendarTimeZonePicker
              aria-label="Disabled sample time zone"
              className="w-64 max-w-full"
              disabled
              onValueChange={setTimeZone}
              value={timeZone}
            />
          </Row>
          <Row label="Compact notes">
            <Textarea
              variant="compact-prompt"
              rows={1}
              aria-label="Compact notes"
              placeholder="Add a description"
            />
          </Row>
          <Row label="Textarea">
            <Textarea
              aria-label="Message"
              className="w-64"
              placeholder="Placeholder"
            />
          </Row>
          <Row label="Inline textarea">
            <Textarea
              aria-label="Inline prompt"
              className="w-64"
              placeholder="Describe which emails belong here"
              rows={1}
              variant="inline"
            />
          </Row>
          <Row label="Growing textarea">
            <Textarea
              aria-label="Example growing prompt"
              autoSize
              className="w-80 max-w-full"
              placeholder="Describe which emails belong here…"
            />
          </Row>
          <Row label="Dictation status">
            <ComposerDictationControl
              onCancel={() => {
                toast("Dictation cancelled");
              }}
              onFinish={() => {
                toast("Recording finished");
              }}
              state={{ phase: "starting" }}
            />
            <ComposerDictationControl
              onCancel={() => {
                toast("Dictation cancelled");
              }}
              onFinish={() => {
                toast("Recording finished");
              }}
              state={{ analyser: null, phase: "recording" }}
            />
            <ComposerDictationControl
              onCancel={() => {
                toast("Dictation cancelled");
              }}
              onFinish={() => {
                toast("Recording finished");
              }}
              state={{ phase: "transcribing" }}
            />
          </Row>
          <Row label="Prompt composer">
            <PromptComposerFrame className="w-80 max-w-full">
              {showPromptContext ? (
                <div className="flex min-w-0">
                  <ComposerContextChip
                    icon={<Icon aria-hidden size={12} icon={Mail01Icon} />}
                    label="Planning the autumn release"
                    onRemove={() => {
                      setShowPromptContext(false);
                    }}
                  />
                </div>
              ) : null}
              <TokenField
                aria-label="Example assistant message"
                onChange={setAssistantMessage}
                placeholder="Ask about your mail…"
                size="composer"
                tokens={showcaseTokens}
                trigger={null}
                value={assistantMessage}
              />
              <div className="flex items-center justify-between gap-2">
                <Button
                  onClick={() => {
                    setShowPromptContext(true);
                  }}
                  size="compact"
                  variant="ghost"
                >
                  Attach mail
                </Button>
                <Button size="compact">Send</Button>
              </div>
            </PromptComposerFrame>
          </Row>
          <Row label="Composer actions">
            <ComposerActionBar className="w-80 max-w-full">
              <Button className="min-w-0 flex-1" size="auto" variant="ghost">
                <Icon aria-hidden icon={Mail01Icon} />
                <Text as="span" size="sm" tone="muted" truncate>
                  Reply to Alex
                </Text>
              </Button>
              <Button size="sm" variant="ghost">
                Forward
              </Button>
            </ComposerActionBar>
          </Row>
          <Row label="Token field">
            <PromptComposerFrame className="w-80">
              <TokenField
                aria-label="Token field"
                onChange={setTokenFieldValue}
                placeholder="Type @ to mention an app…"
                size="prompt"
                tokens={showcaseTokens}
                value={tokenFieldValue}
              />
            </PromptComposerFrame>
          </Row>
          <Row label="Field with label">
            <Field className="w-64">
              <FieldLabel htmlFor="showcase-field">Email address</FieldLabel>
              <Input id="showcase-field" placeholder="you@example.com" />
              <FieldDescription>
                Visible labels, not placeholders.
              </FieldDescription>
            </Field>
          </Row>
          <Row label="Switch, default">
            <Switch checked={checked} onCheckedChange={setChecked}>
              <SwitchThumb />
            </Switch>
          </Row>
          <Row label="Switch, sm">
            <Switch checked={checked} onCheckedChange={setChecked} size="sm">
              <SwitchThumb />
            </Switch>
          </Row>
          <Row label="Switch, xs">
            <Switch checked={checked} onCheckedChange={setChecked} size="xs">
              <SwitchThumb />
            </Switch>
          </Row>
          <Row label="Switch, pending">
            <Switch checked pending size="sm">
              <SwitchThumb />
            </Switch>
          </Row>
          <Row label="Switch, disabled">
            <Switch checked disabled size="sm">
              <SwitchThumb />
            </Switch>
          </Row>
          <Row label="Checkbox">
            <Checkbox checked={boxChecked} onCheckedChange={setBoxChecked}>
              <CheckboxIndicator />
            </Checkbox>
          </Row>
        </Section>

        <Section title="Selection and keyboard controls">
          <Row label="Inline text action">
            <Button size="text" variant="ghost">
              Open mail
            </Button>
          </Row>
          <Row label="Inline link">
            <Button size="text" variant="link">
              Open conversation
            </Button>
          </Row>
          <Row label="Tabs">
            <Tabs defaultValue="mail">
              <TabsList aria-label="Example workspace tabs">
                <TabsTab value="mail">Mail</TabsTab>
                <TabsTab value="calendar">Calendar</TabsTab>
              </TabsList>
              <TabsPanel value="mail">Mail content</TabsPanel>
              <TabsPanel value="calendar">Calendar content</TabsPanel>
            </Tabs>
          </Row>
          <Row label="Compact reminder stack">
            <div className="w-80 max-w-full">
              <CardStack
                items={[
                  {
                    id: "proposal",
                    time: "Due now",
                    title: "Follow up on the proposal",
                  },
                  {
                    id: "renewal",
                    time: "In 20 minutes",
                    title: "Review the renewal",
                  },
                  {
                    id: "application",
                    time: "In 30 minutes",
                    title: "Submit the application",
                  },
                ].map((card) => ({
                  content: (
                    <>
                      <Checkbox aria-label={`Complete ${card.title}`}>
                        <CheckboxIndicator />
                      </Checkbox>
                      <Button
                        className="min-w-0 flex-1"
                        onClick={() => {
                          toast(card.title);
                        }}
                        variant="inline-edit"
                      >
                        <Text as="span" size="sm" truncate weight="normal">
                          {card.title}
                        </Text>
                      </Button>
                      <span className="shrink-0 text-caption text-muted-fg">
                        {card.time}
                      </span>
                      <div className="shrink-0" data-card-stack-actions>
                        <DropdownMenu>
                          <IconButtonTooltip label="Reminder actions">
                            <DropdownMenuTrigger
                              appearance="icon-transparent"
                              aria-label="Reminder actions"
                            >
                              <Icon icon={MoreVerticalIcon} size={14} />
                            </DropdownMenuTrigger>
                          </IconButtonTooltip>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem
                              onSelect={() => {
                                toast("Reminder snoozed");
                              }}
                            >
                              Snooze
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onSelect={() => {
                                toast("Edit reminder");
                              }}
                            >
                              Edit reminder
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </>
                  ),
                  id: card.id,
                }))}
                label="Due reminders"
                onPinnedChange={setCardStackPinned}
                pinned={cardStackPinned}
                totalCount={3}
              />
            </div>
          </Row>
          <Row label="Plain tabs">
            <Tabs defaultValue="reminders">
              <TabsList
                aria-label="Example plain workspace tabs"
                variant="plain"
              >
                <TabsTab value="chat">Chat</TabsTab>
                <TabsTab value="reminders">
                  Reminders<span className="text-caption text-muted-fg">4</span>
                </TabsTab>
              </TabsList>
              <TabsPanel value="chat">Chat content</TabsPanel>
              <TabsPanel value="reminders">Reminder content</TabsPanel>
            </Tabs>
          </Row>
          <Row label="Caption field label">
            <Field>
              <FieldLabel size="caption">Reminder</FieldLabel>
              <Input defaultValue="Review the proposal" />
            </Field>
          </Row>
          <Row label="Anchored command search">
            <ChatModelPicker model={chatModel} onModelChange={setChatModel} />
          </Row>
          <Row label="Scrollable anchored editor">
            <Popover
              open={reminderEditorOpen}
              onOpenChange={setReminderEditorOpen}
            >
              <PopoverTrigger render={<Button variant="secondary" />}>
                Edit follow-up
              </PopoverTrigger>
              <PopoverContent size="sm" scrollable>
                <div className="space-y-4">
                  <PopoverTitle>Follow-up reminder</PopoverTitle>
                  <ReminderEditor
                    followUp
                    initial={{
                      dueAt: reminderDueAt,
                      target: { kind: "standalone" },
                      timeZone: "Europe/Berlin",
                      title: "Follow up on the proposal",
                    }}
                    initialCondition="The recipient gives a substantive reply"
                    onCancel={() => {
                      setReminderEditorOpen(false);
                    }}
                    onSave={(values) => {
                      setReminderDueAt(values.dueAt);
                      setReminderEditorOpen(false);
                      toast("Follow-up updated");
                    }}
                    submitLabel="Save"
                  />
                </div>
              </PopoverContent>
            </Popover>
          </Row>
          <Row label="Hover action strip">
            <Popover>
              <PopoverTrigger
                aria-label="Mark conversation Done"
                delay={500}
                openOnHover
                render={
                  <Button chrome="toolbar" size="icon-sm" variant="ghost" />
                }
              >
                <Icon aria-hidden icon={CheckmarkCircle02Icon} />
              </PopoverTrigger>
              <PopoverContent align="end" size="compact">
                <span className="ps-2 text-caption text-muted-fg">
                  Mark conversation Done
                </span>
                <Button size="xs" variant="secondary">
                  <Icon aria-hidden icon={AlarmClockIcon} />
                  Snooze
                </Button>
              </PopoverContent>
            </Popover>
          </Row>
          <Row label="Vertical tabs">
            <Tabs defaultValue="account" orientation="vertical">
              <TabsList aria-label="Example vertical settings tabs">
                <TabsTab value="account">Account</TabsTab>
                <TabsTab value="preferences">Preferences</TabsTab>
              </TabsList>
              <TabsPanel value="account">Account content</TabsPanel>
              <TabsPanel value="preferences">Preferences content</TabsPanel>
            </Tabs>
          </Row>
          <Row label="Toggle group">
            <ToggleGroup defaultValue={["week"]}>
              <Toggle value="day">Day</Toggle>
              <Toggle value="week">Week</Toggle>
              <Toggle value="month">Month</Toggle>
            </ToggleGroup>
          </Row>
          <Row label="Toolbar">
            <Toolbar aria-label="Example toolbar">
              <ToolbarButton>Reply</ToolbarButton>
              <ToolbarButton variant="selected">Mark as read</ToolbarButton>
            </Toolbar>
          </Row>
          <Row label="Inset toolbar">
            <Surface className="flex flex-col" padding="none">
              <Toolbar aria-label="Example editor toolbar" chrome="inset">
                <ToolbarButton variant="selected">Format</ToolbarButton>
                <ToolbarButton>Attach</ToolbarButton>
              </Toolbar>
            </Surface>
          </Row>
          <Row label="Keyboard shortcut">
            <div className="flex items-center gap-1">
              <Kbd>Ctrl</Kbd>
              <span className="text-micro text-muted-fg">+</span>
              <Kbd>K</Kbd>
            </div>
          </Row>
          <Row label="Compact keycaps">
            <div className="flex items-center gap-1">
              <Kbd size="sm">G</Kbd>
              <span className="text-micro text-muted-fg">→</span>
              <Kbd size="sm">I</Kbd>
            </div>
          </Row>
          <Row label="Inline shortcut hints">
            <Button>
              Send
              <Kbd aria-hidden className="ml-2" variant="hint">
                Ctrl+Enter
              </Kbd>
            </Button>
            <Button variant="ghost">
              Inbox
              <Kbd aria-hidden className="ml-2" variant="hint">
                G → I
              </Kbd>
            </Button>
            <IconButtonTooltip label="Search">
              <Button aria-label="Search" size="icon" variant="ghost">
                <Icon aria-hidden icon={Search01Icon} />
                <Kbd aria-hidden variant="hint">
                  Ctrl+K
                </Kbd>
              </Button>
            </IconButtonTooltip>
          </Row>
          <Row label="Interactive keycaps">
            <Button variant="keycap">Ctrl</Button>
            <Button variant="keycap">K</Button>
          </Row>
          <Row label="Slider">
            <Slider className="w-64 max-w-full" defaultValue={[35]}>
              <SliderControl>
                <SliderTrack>
                  <SliderIndicator />
                </SliderTrack>
                <SliderThumb aria-label="Example range" />
              </SliderControl>
              <SliderValue />
            </Slider>
          </Row>
          <Row label="Usage metric">
            <Text family="mono" size="metric" weight="medium">
              $11.84
            </Text>
          </Row>
        </Section>

        <Section
          description="Categorical colors describe labels and roles. Semantic tones describe status."
          title="Pills"
        >
          <div className="flex flex-wrap gap-2">
            {pillTones.map((tone) => (
              <Pill key={tone} tone={tone}>
                {tone}
              </Pill>
            ))}
          </div>
          <Row label="Status">
            {statusTones.map((tone) => (
              <Pill key={tone} tone={tone}>
                {tone}
              </Pill>
            ))}
          </Row>
          <Row label="Sizes">
            <Pill tone="blue">Default</Pill>
            <Pill size="xs" tone="blue">
              Compact
            </Pill>
          </Row>
          <Row label="Row shape">
            <Pill shape="round" size="xs" tone="green">
              Delivered
            </Pill>
            <Pill shape="round" size="xs" tone="neutral">
              2
            </Pill>
          </Row>
          <Row label="Chrome">
            <Pill tone="purple">Soft</Pill>
            <Pill chrome="outline" shape="round" size="xs" tone="purple">
              Outline
            </Pill>
            <Pill chrome="none" shape="round" size="xs" tone="neutral">
              +2
            </Pill>
          </Row>
          <Row label="Interactive">
            <Popover>
              <PopoverTrigger
                render={
                  <PillButton chrome="outline" shape="round" tone="purple" />
                }
              >
                Product
              </PopoverTrigger>
              <PopoverContent>
                <PopoverTitle>Product label</PopoverTitle>
              </PopoverContent>
            </Popover>
          </Row>
        </Section>

        <Section
          description="Settings wrappers add domain behavior and anchors. Shared layouts own the spacing, type, borders, and row treatments."
          title="Settings layouts"
        >
          <div className="space-y-6">
            <SettingsPageHeader title="Preferences">
              Choose how your inbox works for you.
            </SettingsPageHeader>
            <SettingsSectionLayout title="Reading">
              <SettingsCard>
                <SettingsFieldRow
                  action={
                    <Switch
                      aria-label="Show message previews"
                      checked={checked}
                      onCheckedChange={setChecked}
                    >
                      <SwitchThumb />
                    </Switch>
                  }
                  label="Message previews"
                  value="Show a short preview beside each subject."
                />
                <SettingsNavigationRow
                  description="Choose who can use this mailbox."
                  onClick={() => {
                    setSettingsDialogOpen(true);
                  }}
                  title="Mailbox access"
                />
              </SettingsCard>
            </SettingsSectionLayout>
            <SettingsSectionLayout title="Compact rows">
              <SettingsCard>
                <SettingsInsetRows density="compact">
                  <SettingsInsetRow>
                    <Text className="flex-1">Product updates</Text>
                    <Switch
                      aria-label="Product updates"
                      checked={checked}
                      onCheckedChange={setChecked}
                      size="sm"
                    >
                      <SwitchThumb />
                    </Switch>
                  </SettingsInsetRow>
                </SettingsInsetRows>
              </SettingsCard>
            </SettingsSectionLayout>
          </div>
          <Dialog
            open={settingsDialogOpen}
            onOpenChange={setSettingsDialogOpen}
          >
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Mailbox access</DialogTitle>
                <DialogDescription>
                  This example uses the same settings row and dialog as the
                  product.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogCloseButton variant="default">Done</DialogCloseButton>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <Row label="Setup choices">
            <div className="grid w-full gap-3 @md:grid-cols-2">
              <Button variant="card">
                <span className="text-body font-medium">Connect a mailbox</span>
                <span className="text-body-sm text-muted-fg">
                  Use an existing email account.
                </span>
              </Button>
              <Button variant="card">
                <span className="text-body font-medium">Use your domain</span>
                <span className="text-body-sm text-muted-fg">
                  Create a managed mailbox.
                </span>
              </Button>
            </div>
          </Row>
        </Section>

        <Section
          description="A shared schedule with overlapping events, all-day rows, keyboard navigation, drag and resize. This example uses sample events."
          title="Schedule"
        >
          <ScheduleShowcase />
        </Section>

        <Section title="Mobile header">
          <div className="overflow-hidden rounded-md border border-border">
            <MobileHeader
              className="flex"
              leading="sidebar"
              onLeadingClick={() => {
                // Static preview; the product wires this to the drawer.
              }}
              title="New message"
            />
            <MobileHeader
              className="flex"
              leading="back"
              onLeadingClick={() => {
                // Static preview; the product wires this to the drawer.
              }}
            />
          </div>
          <p className="mt-2 text-micro text-muted-fg">
            Forced visible here; in the product it is `lg:hidden`.
          </p>
        </Section>

        <Section
          description="One mark, one statement, one optional next action. Holds still under reduced motion."
          title="Empty state"
        >
          <div className="flex min-h-64 rounded-md border border-border">
            <EmptyMessageState
              action={
                <Button size="sm" type="button" variant="outline">
                  Start a new message
                </Button>
              }
            />
          </div>
        </Section>
      </div>
    </main>
  );
};
