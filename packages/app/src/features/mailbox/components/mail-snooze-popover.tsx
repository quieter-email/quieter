"use client";

import { AlarmClockIcon } from "@hugeicons/core-free-icons";
import { toastError } from "@quieter/app/lib/error-toast";
import {
  calendarWallTimeToInstant,
  getZonedDateTimeFields,
} from "@quieter/calendar/time";
import { mailSnoozeCommandSchema } from "@quieter/mail/snooze";
import type { MailSnoozeCommand, MailSnoozeState } from "@quieter/mail/snooze";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { DatePicker } from "@quieter/ui/date-picker";
import { Field, FieldLabel } from "@quieter/ui/field";
import { Icon } from "@quieter/ui/icon";
import { Pill } from "@quieter/ui/pill";
import type { PillTone } from "@quieter/ui/pill";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
} from "@quieter/ui/popover";
import { Text } from "@quieter/ui/text";
import { TimePicker } from "@quieter/ui/time-picker";
import { toast } from "@quieter/ui/toast";
import { useRef, useState } from "react";
import type { SubmitEvent } from "react";

import { CalendarTimeZonePicker } from "../../calendar/components/calendar-time-zone-picker";
import { getReminderPresetTime } from "../../reminders/reminder-time";
import {
  getMailSnoozeRowLabel,
  getMailSnoozeStatusText,
  resumeMailSnoozeAttempt,
} from "../domain/mail-snooze";
import type { MailSnoozeAttempt } from "../domain/mail-snooze";

export const MailSnoozeStatus = ({ snooze }: { snooze: MailSnoozeState }) => (
  <Text as="span" size="caption" tone="muted">
    {getMailSnoozeStatusText(snooze)}
  </Text>
);

const rowStatusTones: Partial<Record<MailSnoozeState["status"], PillTone>> = {
  failed: "destructive",
  suspended: "orange",
  uncertain: "orange",
};

// The row's open button announces the full status.
export const MailSnoozeRowStatus = ({
  snooze,
}: {
  snooze: MailSnoozeState;
}) => (
  <Pill
    aria-hidden
    shape="round"
    size="xs"
    tone={rowStatusTones[snooze.status] ?? "neutral"}
  >
    <span className="inline-flex items-center gap-1 tabular-nums">
      <Icon aria-hidden icon={AlarmClockIcon} size={12} />
      {getMailSnoozeRowLabel(snooze)}
    </span>
  </Pill>
);

type MailSnoozePopoverProps = {
  /** Stays visible while the popover is open, such as the row or toolbar that offered Snooze. */
  anchor: () => Element | null;
  /** Where focus lands after closing; menus that offered Snooze have closed by then. */
  finalFocus: () => HTMLElement | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onApply: (
    command: MailSnoozeCommand,
    expectedVersion: number | null,
    attempt: MailSnoozeAttempt
  ) => Promise<void>;
  beforeApply?: () => Promise<boolean>;
  onApplied?: (command: MailSnoozeCommand) => void;
  initial?: MailSnoozeState;
  reschedule?: boolean;
  shared?: boolean;
  preview?: boolean;
};

const MailSnoozeEditor = ({
  beforeApply,
  onApply,
  onApplied,
  onOpenChange,
  initial,
  reschedule = false,
  shared = false,
  preview = false,
  pending,
  onPendingChange,
}: Omit<MailSnoozePopoverProps, "anchor" | "finalFocus"> & {
  pending: boolean;
  onPendingChange: (pending: boolean) => void;
}) => {
  const expectedVersion = useRef(initial?.version ?? null);
  const attempt = useRef<MailSnoozeAttempt>({
    pending: new Map(),
    reopen: false,
  });
  const [recovery, setRecovery] = useState<
    | { kind: "retry"; command: MailSnoozeCommand; reopen: boolean }
    | { kind: "reopen" }
    | null
  >(null);
  const [timeZone, setTimeZone] = useState(
    initial?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  );
  const [local, setLocal] = useState(() =>
    getZonedDateTimeFields({
      instant:
        reschedule && initial
          ? initial.returnAt
          : getReminderPresetTime({ days: 1, timeZone }),
      timeZone,
    })
  );
  const [validationError, setValidationError] = useState<string | null>(null);
  const inputsDisabled = pending || recovery !== null;
  const defaultSubmitLabel = reschedule ? "Save return time" : "Snooze";
  const submitLabel =
    recovery?.kind === "retry" ? "Try again" : defaultSubmitLabel;
  const runAttempt = async (command: MailSnoozeCommand) => {
    onPendingChange(true);
    try {
      if (recovery?.kind === "retry") {
        await resumeMailSnoozeAttempt(attempt.current);
      } else {
        if (beforeApply && !(await beforeApply())) {
          return;
        }
        await onApply(command, expectedVersion.current, attempt.current);
      }
      if (attempt.current.reopen) {
        setRecovery({ kind: "reopen" });
        return;
      }
      toast.success(
        reschedule ? "Return time updated." : "Conversation snoozed."
      );
      onOpenChange(false);
      onApplied?.(command);
    } catch (error) {
      const { pending: remaining, reopen } = attempt.current;
      if (remaining.size > 0) {
        setRecovery({ command, kind: "retry", reopen });
      } else if (reopen) {
        setRecovery({ kind: "reopen" });
      } else {
        setRecovery(null);
      }
      toastError(error, {
        boundary: "mail-snooze",
        fallback: "Could not update the return time. Try again.",
      });
    } finally {
      onPendingChange(false);
    }
  };
  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (recovery?.kind === "reopen") {
      return;
    }
    if (recovery?.kind === "retry") {
      await runAttempt(recovery.command);
      return;
    }
    let returnAt: string;
    try {
      returnAt = calendarWallTimeToInstant({
        date: local.date,
        disambiguation: "reject",
        time: local.time,
        timeZone,
      });
    } catch {
      setValidationError(
        "This local time is missing or occurs twice because the clocks change. Choose a different time."
      );
      return;
    }
    const parsed = mailSnoozeCommandSchema.safeParse({
      kind: reschedule ? "reschedule" : "snooze",
      returnAt,
      timeZone,
    });
    if (!parsed.success) {
      setValidationError(
        parsed.error.issues[0]?.message ?? "Check the return time."
      );
      return;
    }
    if (new Date(returnAt).getTime() <= Date.now()) {
      setValidationError("Choose a time in the future.");
      return;
    }
    setValidationError(null);
    await runAttempt(parsed.data);
  };
  return (
    <form
      onSubmit={(event) => {
        void submit(event);
      }}
    >
      <div className="space-y-4">
        <div>
          <PopoverTitle>
            {reschedule ? "Change return time" : "Snooze conversation"}
          </PopoverTitle>
          <PopoverDescription>
            {shared
              ? "Return to Inbox for everyone at this time. A new reply returns it sooner."
              : "Return to Inbox at this time. A new reply returns it sooner."}
          </PopoverDescription>
        </div>
        {preview ? (
          <Text as="p" size="caption" tone="muted">
            This preview saves your return time. Automatic returns run only in
            connected inboxes; use Return to Inbox here.
          </Text>
        ) : null}
        <div className="flex flex-wrap gap-1">
          {(
            [
              { days: 1, label: "Tomorrow morning" },
              { days: 7, label: "Next week" },
            ] as const
          ).map((preset) => {
            const fields = getZonedDateTimeFields({
              instant: getReminderPresetTime({ days: preset.days, timeZone }),
              timeZone,
            });
            return (
              <Button
                aria-pressed={
                  fields.date === local.date && fields.time === local.time
                }
                disabled={inputsDisabled}
                key={preset.days}
                onClick={() => {
                  setLocal(fields);
                  setValidationError(null);
                }}
                size="sm"
                type="button"
                variant="option"
              >
                {preset.label}
              </Button>
            );
          })}
        </div>
        <div className="flex gap-2">
          <Field className="min-w-0 flex-1">
            <FieldLabel size="caption">Date</FieldLabel>
            <DatePicker
              aria-label="Return date"
              disabled={inputsDisabled}
              onValueChange={(date) => {
                setLocal((value) => ({ ...value, date }));
                setValidationError(null);
              }}
              required
              value={local.date}
            />
          </Field>
          <Field className="w-28 shrink-0">
            <FieldLabel size="caption">Time</FieldLabel>
            <TimePicker
              aria-label="Return time"
              disabled={inputsDisabled}
              onValueChange={(time) => {
                setLocal((value) => ({ ...value, time }));
                setValidationError(null);
              }}
              required
              value={local.time}
            />
          </Field>
        </div>
        <CalendarTimeZonePicker
          aria-label="Return time zone"
          disabled={inputsDisabled}
          onValueChange={(value) => {
            setTimeZone(value);
            setValidationError(null);
          }}
          size="sm"
          value={timeZone}
          variant="ghost"
        />
        {recovery?.kind === "retry" ? (
          <Text as="p" role="alert" size="caption" tone="muted">
            Some changes are still unconfirmed. Try again with the same return
            time.
            {recovery.reopen
              ? " Then reopen Snooze for the conversations that could not be updated."
              : null}
          </Text>
        ) : null}
        {recovery?.kind === "reopen" ? (
          <Text as="p" role="alert" size="caption" tone="muted">
            Close this and reopen Snooze for any conversation you still want to
            update. You can review its current return time there.
          </Text>
        ) : null}
        {validationError ? (
          <Text as="p" role="alert" size="caption" tone="destructive">
            {validationError}
          </Text>
        ) : null}
        {recovery?.kind === "reopen" ? (
          <ActionFooter>
            <Button
              onClick={() => {
                onOpenChange(false);
              }}
              size="field"
              type="button"
            >
              Close
            </Button>
          </ActionFooter>
        ) : (
          <ActionFooter>
            <Button
              disabled={pending}
              onClick={() => {
                onOpenChange(false);
              }}
              size="field"
              type="button"
              variant="secondary"
            >
              Cancel
            </Button>
            <Button disabled={pending} size="field" type="submit">
              {pending ? "Saving…" : submitLabel}
            </Button>
          </ActionFooter>
        )}
      </div>
    </form>
  );
};

export const MailSnoozePopover = ({
  anchor,
  finalFocus,
  ...props
}: MailSnoozePopoverProps) => {
  const [pending, setPending] = useState(false);
  return (
    <Popover
      onOpenChange={(open, details) => {
        // Menus that offer Snooze return focus to their trigger as they close.
        if (!pending && details.reason !== "focus-out") {
          props.onOpenChange(open);
        }
      }}
      open={props.open}
    >
      <PopoverContent
        align="end"
        anchor={anchor}
        finalFocus={() => {
          const target = finalFocus();
          return target?.isConnected === true ? target : true;
        }}
        scrollable
        size="sm"
      >
        <MailSnoozeEditor
          {...props}
          key={props.open ? "open" : "closed"}
          onPendingChange={setPending}
          pending={pending}
        />
      </PopoverContent>
    </Popover>
  );
};
