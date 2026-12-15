"use client";

import {
  CheckmarkCircle02Icon,
  Clock01Icon,
  MoreVerticalIcon,
  Refresh01Icon,
} from "@hugeicons/core-free-icons";
import { MailLayoutRegion } from "@quieter/app/features/motion/mail-layout-region";
import brandIcon from "@quieter/ui/brand-icon.svg?raw";
import { Button } from "@quieter/ui/button";
import { CardStack } from "@quieter/ui/card-stack";
import { Checkbox, CheckboxIndicator } from "@quieter/ui/checkbox";
import { cn } from "@quieter/ui/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@quieter/ui/dropdown-menu";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import {
  MailListRowDetails,
  MailListRowMetadata,
  mailListRowFrameVariants,
  mailListRowParts,
} from "@quieter/ui/mail-list-row";
import { Pill } from "@quieter/ui/pill";
import { SenderAvatar } from "@quieter/ui/sender-avatar";
import { Separator } from "@quieter/ui/separator";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { Toggle, ToggleGroup } from "@quieter/ui/toggle";
import { WorkspaceSection } from "@quieter/ui/workspace-section";
import { AnimatePresence, LazyMotion, domAnimation } from "motion/react";
import { useState } from "react";

import { useMessageRowSwipe } from "../../../message-list/components/use-message-row-swipe";
import { ShowcaseRow } from "../showcase-layout";

const groups = [
  {
    day: "Today",
    rows: [
      {
        attachments: 2,
        count: 4,
        important: true,
        label: "Work",
        sender: "Nora Patel",
        subject: "The new proofs are ready for review",
        time: "10:42",
        tone: "blue",
      },
      {
        attachments: 0,
        count: 2,
        important: false,
        label: "Projects",
        sender: "Alex Morgan",
        subject: "Studio booking for Friday",
        time: "9:15",
        tone: "purple",
      },
    ],
  },
  {
    day: "Yesterday",
    rows: [
      {
        attachments: 1,
        count: 1,
        important: false,
        label: "Clients",
        sender: "Mira Holt",
        subject: "Print estimate and paper samples",
        time: "4:12 PM",
        tone: "purple",
      },
      {
        attachments: 0,
        count: 1,
        important: false,
        label: "Finance",
        sender: "Harbor Press",
        subject: "Receipt for the first print run",
        time: "1:04 PM",
        tone: "orange",
      },
    ],
  },
] as const;

type SampleMessage = (typeof groups)[number]["rows"][number];

const SampleRow = ({
  layout,
  message,
  onDone,
  tile,
}: {
  layout: "adaptive" | "stacked";
  message: SampleMessage;
  onDone: () => void;
  tile: boolean;
}) => {
  const [unread, setUnread] = useState(message.important);
  const swipe = useMessageRowSwipe({
    allowMouse: true,
    enabled: !tile,
    onCommit: () => {
      onDone();
      return "removed";
    },
  });
  const doneLabel = `Mark ${message.subject} Done`;
  const done = (
    <Button
      aria-label={doneLabel}
      focusRing="inset"
      onClick={onDone}
      size={tile ? "default" : "xs"}
      variant={tile ? "row-tile" : "row-action"}
    >
      <Icon aria-hidden icon={CheckmarkCircle02Icon} />
      Done
    </Button>
  );

  return (
    <div {...swipe.viewportProps} className={mailListRowParts.swipeViewport}>
      <div
        className={cn(
          mailListRowFrameVariants({ layout }),
          { [mailListRowParts.swipeFrame]: !tile },
          // oxlint-disable-next-line shadcn/no-arbitrary-values -- The row layout toggle changes height independently of the swipe offset.
          "transition-[height,translate] duration-(--app-motion-duration-layout) select-none motion-reduce:transition-none"
        )}
      >
        {/* The product row uses an overlay trigger so its sibling actions stay independently focusable. */}
        <button
          aria-label={`Mark ${message.subject} as ${unread ? "read" : "unread"}`}
          className={mailListRowParts.listTrigger}
          data-message-row-trigger
          onClick={() => {
            setUnread((current) => !current);
          }}
          type="button"
        />
        <MailListRowDetails
          actions={tile || swipe.isOpen ? undefined : done}
          important={message.important}
          layout={layout}
          labels={
            <Pill chrome="dot" shape="round" size="xs" tone={message.tone}>
              {message.label}
            </Pill>
          }
          metadata={
            <MailListRowMetadata
              attachmentCount={message.attachments}
              messageCount={message.count}
            />
          }
          sender={message.sender}
          subject={message.subject}
          timestamp={message.time}
          touchActions={null}
          trailing={tile ? done : undefined}
          unread={unread}
        />
      </div>
      {!tile && (
        <button
          aria-label={doneLabel}
          aria-hidden={!swipe.isOpen}
          className={mailListRowParts.swipeAction}
          data-row-swipe-action
          onClick={() => {
            void swipe.commit();
          }}
          tabIndex={swipe.isOpen ? 0 : -1}
          type="button"
        >
          <span className={mailListRowParts.swipeActionLabel}>
            <Icon aria-hidden icon={CheckmarkCircle02Icon} />
            Done
          </span>
        </button>
      )}
    </div>
  );
};

export const MailListRowsShowcase = () => {
  const [adaptive, setAdaptive] = useState(false);
  const [tile, setTile] = useState(false);
  const [done, setDone] = useState<string[]>([]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="hidden @4xl:block">
          <ToggleGroup
            aria-label="Row layout"
            value={[adaptive ? "adaptive" : "stacked"]}
            onValueChange={([value]) => {
              if (value) {
                setAdaptive(value === "adaptive");
              }
            }}
            variant="plain"
          >
            <Toggle value="stacked">Stacked</Toggle>
            <Toggle value="adaptive">Adaptive</Toggle>
          </ToggleGroup>
        </div>
        <ToggleGroup
          aria-label="Done action"
          value={[tile ? "tile" : "swipe"]}
          onValueChange={([value]) => {
            if (value) {
              setTile(value === "tile");
            }
          }}
          variant="plain"
        >
          <Toggle value="swipe">Swipe</Toggle>
          <Toggle value="tile">Tile</Toggle>
        </ToggleGroup>
        <div className="ms-auto">
          <IconButtonTooltip label="Restore messages">
            <Button
              aria-label="Restore messages"
              disabled={done.length === 0}
              onClick={() => {
                setDone([]);
              }}
              size="icon-sm"
              variant="ghost"
            >
              <Icon icon={Refresh01Icon} />
            </Button>
          </IconButtonTooltip>
        </div>
      </div>
      <div className="rounded-panel bg-canvas p-2">
        <WorkspaceSection layout="inset">
          <LazyMotion features={domAnimation}>
            <div className="@container p-2">
              {groups.map(({ day, rows }) => (
                <div key={day}>
                  <div className={cn(mailListRowParts.defaultInset, "py-2")}>
                    <Text size="caption" tone="muted">
                      {day}
                    </Text>
                  </div>
                  <AnimatePresence initial={false}>
                    {rows
                      .filter((message) => !done.includes(message.subject))
                      .map((message) => (
                        <MailLayoutRegion key={message.subject}>
                          <SampleRow
                            message={message}
                            tile={tile}
                            layout={adaptive ? "adaptive" : "stacked"}
                            onDone={() => {
                              setDone((current) => [
                                ...current,
                                message.subject,
                              ]);
                              toast.success("Marked as Done", {
                                action: {
                                  label: "Undo",
                                  onClick: () => {
                                    setDone((current) =>
                                      current.filter(
                                        (subject) => subject !== message.subject
                                      )
                                    );
                                  },
                                },
                              });
                            }}
                          />
                        </MailLayoutRegion>
                      ))}
                    {rows.every((message) =>
                      done.includes(message.subject)
                    ) && (
                      <MailLayoutRegion key="empty">
                        <div
                          className={cn(mailListRowParts.defaultInset, "py-3")}
                        >
                          <Text size="sm" tone="muted">
                            All done
                          </Text>
                        </div>
                      </MailLayoutRegion>
                    )}
                  </AnimatePresence>
                  <div className="mx-2 my-2">
                    <Separator />
                  </div>
                </div>
              ))}
              <div className={cn(mailListRowParts.defaultInset, "py-2")}>
                <Text size="caption" tone="muted">
                  Scheduled
                </Text>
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
                      <span className="truncate">Tomorrow, 9:00 AM</span>
                    </>
                  }
                  sender="Alex Morgan"
                  senderPrefix="To "
                  subject="Final files for the studio"
                  timestamp="Tomorrow"
                />
              </div>
            </div>
          </LazyMotion>
        </WorkspaceSection>
      </div>
    </div>
  );
};

const logo = `data:image/svg+xml,${encodeURIComponent(brandIcon)}`;

export const SenderAvatarsShowcase = () => (
  <>
    <ShowcaseRow label="Sizes">
      <div className="grid w-full grid-cols-2 items-center gap-3 @xl:grid-cols-4">
        {(
          [
            ["xs", "Mail rows"],
            ["rail", "Collapsed mailbox"],
            ["sm", "Message headers"],
            ["default", "References"],
          ] as const
        ).map(([size, use]) => (
          <div className="flex min-w-0 items-center gap-2" key={size}>
            <SenderAvatar avatarUrlLight={logo} fallbackLabel="Q" size={size} />
            <Text as="span" size="caption" tone="muted">
              {use}
            </Text>
          </div>
        ))}
      </div>
    </ShowcaseRow>
    <ShowcaseRow label="Fallback">
      {["N", "A", "M", "H"].map((letter) => (
        <SenderAvatar fallbackLabel={letter} key={letter} size="sm" />
      ))}
    </ShowcaseRow>
  </>
);

const reminderCards = [
  { id: "proposal", time: "Due now", title: "Reply to Nora" },
  { id: "renewal", time: "10:30", title: "Review the renewal" },
  { id: "application", time: "11:00", title: "Submit the application" },
  { id: "travel", time: "14:15", title: "Book the train to Berlin" },
];

export const ReminderStackShowcase = () => {
  const [pinned, setPinned] = useState(false);
  const [cleared, setCleared] = useState<readonly string[]>([]);
  const due = reminderCards.filter((card) => !cleared.includes(card.id));
  const clear = (card: (typeof reminderCards)[number], outcome: string) => {
    setCleared((current) => [...current, card.id]);
    toast(`${card.title} ${outcome}`, {
      action: {
        label: "Undo",
        onClick: () => {
          setCleared((current) => current.filter((id) => id !== card.id));
        },
      },
    });
  };

  return (
    <div className="w-96 max-w-full space-y-3">
      {due.length === 0 ? (
        <Text className="flex h-8 items-center" size="sm" tone="muted">
          Nothing due today
        </Text>
      ) : (
        <CardStack
          footer={
            <Text className="my-1" size="caption" tone="muted">
              {due.length} reminders due today
            </Text>
          }
          items={due.map((card) => ({
            content: (
              <>
                <Checkbox
                  aria-label={`Complete ${card.title}`}
                  checked={false}
                  onCheckedChange={() => {
                    clear(card, "completed");
                  }}
                >
                  <CheckboxIndicator />
                </Checkbox>
                <Text
                  as="span"
                  className="min-w-0 flex-1"
                  size="sm"
                  truncate
                  weight="normal"
                >
                  {card.title}
                </Text>
                <span className="shrink-0 text-caption text-muted-fg">
                  {card.time}
                </span>
                <div className="shrink-0" data-card-stack-actions>
                  <DropdownMenu>
                    <IconButtonTooltip label="Reminder actions">
                      <DropdownMenuTrigger
                        aria-label={`Actions for ${card.title}`}
                        render={<Button size="icon-xs" variant="ghost" />}
                      >
                        <Icon icon={MoreVerticalIcon} size={14} />
                      </DropdownMenuTrigger>
                    </IconButtonTooltip>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onSelect={() => {
                          clear(card, "snoozed until tomorrow");
                        }}
                      >
                        Snooze until tomorrow
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => {
                          clear(card, "completed");
                        }}
                      >
                        Mark as complete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </>
            ),
            id: card.id,
          }))}
          label="Due reminders"
          onPinnedChange={setPinned}
          pinned={pinned}
          totalCount={due.length}
        />
      )}
      <Button
        disabled={cleared.length === 0}
        onClick={() => {
          setPinned(false);
          setCleared([]);
        }}
        size="sm"
        variant="secondary"
      >
        Restore reminders
      </Button>
    </div>
  );
};
