"use client";

import { MoreVerticalIcon } from "@hugeicons/core-free-icons";
import type { Reminder } from "@quieter/mail/reminders";
import { Button } from "@quieter/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSubmenu,
  DropdownMenuSubmenuContent,
  DropdownMenuSubmenuTrigger,
  DropdownMenuTrigger,
} from "@quieter/ui/dropdown-menu";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";

import { useReminderMutation } from "./reminder-mutations";
import { getReminderPresetTime } from "./reminder-time";

export const ReminderSnoozeMenu = ({
  reminder,
  demo,
  onCustom,
}: {
  reminder: Reminder;
  demo: boolean;
  onCustom: () => void;
}) => {
  const mutation = useReminderMutation({ demo, reminder });
  const snooze = (delay: "hour" | 1 | 7) => {
    const from = Math.max(Date.now(), Date.parse(reminder.dueAt));
    mutation.mutate({
      dueAt:
        delay === "hour"
          ? new Date(from + 60 * 60_000).toISOString()
          : getReminderPresetTime({
              days: delay,
              now: new Date(from),
              timeZone: reminder.timeZone,
            }),
      kind: "snooze",
      timeZone: reminder.timeZone,
    });
  };
  return (
    <DropdownMenuSubmenu>
      <DropdownMenuSubmenuTrigger disabled={mutation.isPending}>
        Snooze
      </DropdownMenuSubmenuTrigger>
      <DropdownMenuSubmenuContent>
        <DropdownMenuItem
          onSelect={() => {
            snooze("hour");
          }}
        >
          An hour later
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            snooze(1);
          }}
        >
          Next morning
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            snooze(7);
          }}
        >
          A week later
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onCustom}>Custom date...</DropdownMenuItem>
      </DropdownMenuSubmenuContent>
    </DropdownMenuSubmenu>
  );
};

export const ReminderActions = ({
  reminder,
  demo,
  onEdit,
  onCustomSnooze = onEdit,
  onDetails,
}: {
  reminder: Reminder;
  demo: boolean;
  onEdit: () => void;
  onCustomSnooze?: () => void;
  onDetails?: () => void;
}) => {
  const mutation = useReminderMutation({ demo, reminder });
  return (
    <DropdownMenu>
      <IconButtonTooltip label="Reminder actions">
        <DropdownMenuTrigger
          aria-label="Reminder actions"
          disabled={mutation.isPending}
          render={<Button size="icon-sm" variant="ghost" />}
        >
          <Icon aria-hidden icon={MoreVerticalIcon} />
        </DropdownMenuTrigger>
      </IconButtonTooltip>
      <DropdownMenuContent align="end">
        {onDetails ? (
          <DropdownMenuItem onSelect={onDetails}>Details</DropdownMenuItem>
        ) : null}
        {reminder.status === "active" ? (
          <>
            <ReminderSnoozeMenu
              demo={demo}
              onCustom={onCustomSnooze}
              reminder={reminder}
            />
            <DropdownMenuItem onSelect={onEdit}>Edit reminder</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => {
                mutation.mutate({ kind: "cancel" });
              }}
              tone="destructive"
            >
              Cancel reminder
            </DropdownMenuItem>
          </>
        ) : (
          <>
            <DropdownMenuItem
              onSelect={() => {
                mutation.mutate({ kind: "reactivate" });
              }}
            >
              Reactivate reminder
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onEdit}>Edit reminder</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
