"use client";

import {
  CheckmarkCircle02Icon,
  Clock01Icon,
  MoreVerticalIcon,
} from "@hugeicons/core-free-icons";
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
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { useState } from "react";

import { ShowcaseRow } from "../showcase-layout";

export const MailListRowsShowcase = () => (
  <div className="@container space-y-px">
    <div
      className={mailListRowFrameVariants({
        layout: "stacked",
      })}
    >
      <MailListRowDetails
        important
        inset="list"
        layout="stacked"
        labels={
          <Pill chrome="dot" shape="round" size="xs" tone="blue">
            Work
          </Pill>
        }
        messageCount={2}
        sender="Nora Patel"
        senderSuffix="to Studio"
        senderEmail="nora@example.test"
        subject="The updated project files are ready for your review"
        timestamp="10:42"
        unread
      />
    </div>
    <div
      className={mailListRowFrameVariants({
        layout: "adaptive",
      })}
    >
      <MailListRowDetails
        important
        actions={
          <IconButtonTooltip label="Mark conversation Done">
            <Button
              aria-label="Mark conversation Done"
              focusRing="inset"
              size="xs"
              variant="row-action"
            >
              <Icon aria-hidden icon={CheckmarkCircle02Icon} />
              Done
            </Button>
          </IconButtonTooltip>
        }
        touchActions={
          <IconButtonTooltip label="Mark conversation Done">
            <Button
              aria-label="Mark conversation Done"
              size="field"
              variant="ghost"
            >
              <Icon aria-hidden icon={CheckmarkCircle02Icon} />
              Done
            </Button>
          </IconButtonTooltip>
        }
        active
        badge={
          <Pill shape="round" size="xs" tone="purple">
            Team
          </Pill>
        }
        inset="list"
        layout="adaptive"
        preview="The draft and estimate are attached."
        labels={
          <Pill chrome="dot" shape="round" size="xs" tone="purple">
            Projects
          </Pill>
        }
        metadata={
          <MailListRowMetadata
            attachmentCount={2}
            messageCount={4}
            title="Project brief.pdf, Budget.xlsx"
          />
        }
        sender="Alex Morgan"
        senderEmail="alex@example.test"
        senderPrefix="To "
        subject="A longer subject stays on one line and truncates when the list gets narrower"
        subjectTrailing={
          <>
            <Pill chrome="outline" shape="round" size="adaptive" tone="blue">
              Work
            </Pill>
            <Pill chrome="outline" shape="round" size="adaptive" tone="purple">
              Projects
            </Pill>
            <Pill chrome="none" shape="round" size="adaptive" tone="neutral">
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
    <div className={mailListRowFrameVariants()}>
      <MailListRowDetails
        inset="balanced"
        metadata={<MailListRowMetadata attachmentCount={1} messageCount={2} />}
        sender="Harbor Freight Co."
        subject="Phones can keep a captioned Done tile on every row"
        subjectTrailing={
          <Pill chrome="outline" shape="round" size="xs" tone="orange">
            Finance
          </Pill>
        }
        timestamp="Nov 18"
        touchActions={null}
        trailing={
          <Button aria-label="Mark conversation Done" variant="row-tile">
            <Icon aria-hidden icon={CheckmarkCircle02Icon} />
            Done
          </Button>
        }
      />
    </div>
    {/* Held open as after a short swipe. */}
    <div
      className={cn(
        mailListRowParts.swipeViewport,
        "[--row-swipe-offset:-104px]"
      )}
    >
      <div
        className={cn(mailListRowFrameVariants(), mailListRowParts.swipeFrame)}
      >
        <MailListRowDetails
          inset="balanced"
          metadata={
            <MailListRowMetadata attachmentCount={2} messageCount={4} />
          }
          sender="Mira Holt"
          subject="Swiping left holds Done open until it is tapped"
          subjectTrailing={
            <Pill chrome="outline" shape="round" size="xs" tone="purple">
              Clients
            </Pill>
          }
          timestamp="4:12 PM"
          touchActions={null}
          unread
        />
      </div>
      <button
        aria-label="Mark conversation Done"
        className={mailListRowParts.swipeAction}
        type="button"
      >
        <span className={mailListRowParts.swipeActionLabel}>
          <Icon aria-hidden icon={CheckmarkCircle02Icon} />
          Done
        </span>
      </button>
    </div>
    <div className={mailListRowFrameVariants({ lines: "three" })}>
      <MailListRowDetails
        footer={
          <>
            <Icon aria-hidden icon={Clock01Icon} size={12} tone="muted" />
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
);

export const SenderAvatarsShowcase = () => (
  <ShowcaseRow label="Sizes">
    {(
      [
        ["xs", "S", "Mail rows"],
        ["rail", "M", "Collapsed mailbox"],
        ["sm", "N", "Message headers"],
        ["default", "A", "References"],
      ] as const
    ).map(([size, letter, use]) => (
      <div className="flex items-center gap-2 pe-4" key={size}>
        <SenderAvatar fallbackLabel={letter} size={size} />
        <Text as="span" size="caption" tone="muted">
          {use}
        </Text>
      </div>
    ))}
  </ShowcaseRow>
);

const reminderCards = [
  { id: "proposal", time: "Due now", title: "Follow up on the proposal" },
  { id: "renewal", time: "In 20 minutes", title: "Review the renewal" },
  { id: "application", time: "In 30 minutes", title: "Submit the application" },
];

export const ReminderStackShowcase = () => {
  const [pinned, setPinned] = useState(false);

  return (
    <div className="w-80 max-w-full rounded-panel bg-canvas p-3">
      <CardStack
        items={reminderCards.map((card) => ({
          content: (
            <>
              <Checkbox aria-label={`Complete ${card.title}`}>
                <CheckboxIndicator />
              </Checkbox>
              <Button
                className="min-w-0 flex-1 justify-start"
                onClick={() => {
                  toast(card.title);
                }}
                size="text"
                variant="ghost"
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
                      aria-label="Reminder actions"
                      render={<Button size="icon-xs" variant="ghost" />}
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
        onPinnedChange={setPinned}
        pinned={pinned}
        totalCount={reminderCards.length}
      />
    </div>
  );
};
