import { Search01Icon } from "@hugeicons/core-free-icons";
import { useCharacterShortcutsEnabled } from "@quieter/app/features/settings/domain/shortcut-hints-setting";
import { toastError } from "@quieter/app/lib/error-toast";
import type { CalendarEventRef } from "@quieter/calendar";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { Input } from "@quieter/ui/input";
import { Kbd } from "@quieter/ui/kbd";
import { Popover, PopoverContent, PopoverTrigger } from "@quieter/ui/popover";
import { Text } from "@quieter/ui/text";
import { useImperativeHandle, useRef, useState } from "react";
import type { RefObject } from "react";

import { matchesCalendarEvent } from "../calendar/domain/calendar-schedule";
import type { AgendaDay } from "./use-agenda-day";

export const AgendaSearch = ({
  day,
  onOpenCalendar,
  onSearchMail,
  searchHandle,
}: {
  day: AgendaDay;
  searchHandle?: RefObject<(() => void) | null>;
  onOpenCalendar: (date: string, event?: CalendarEventRef) => void;
  onSearchMail: (query: string) => Promise<void>;
}) => {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const characterShortcuts = useCharacterShortcutsEnabled();
  useImperativeHandle(
    searchHandle,
    () => () => {
      setOpen(true);
      inputRef.current?.focus();
    },
    []
  );
  const term = query.trim();
  const searchMail = async () => {
    try {
      await onSearchMail(term);
    } catch (error) {
      toastError(error, { boundary: "agenda-mail-search" });
    }
  };
  const matches = term
    ? day.events.filter(({ event }) => matchesCalendarEvent(event, term))
    : day.events;
  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger
        render={<Button className="ms-auto" size="sm" variant="secondary" />}
      >
        <Icon icon={Search01Icon} /> Search mail and events
        {characterShortcuts && searchHandle ? (
          <Kbd aria-hidden className="ms-1" size="sm">
            /
          </Kbd>
        ) : null}
      </PopoverTrigger>
      <PopoverContent align="end" initialFocus={inputRef} size="sm" scrollable>
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            void searchMail();
          }}
        >
          <Input
            aria-label="Search mail and events"
            onChange={(event) => {
              setQuery(event.target.value);
            }}
            placeholder="Search mail and events"
            ref={inputRef}
            size="sm"
            type="search"
            value={query}
          />
          <Button fullWidth size="sm" type="submit" variant="secondary">
            <Icon icon={Search01Icon} />
            <span className="truncate">
              {term ? `Search mail for “${term}”` : "Search all mail"}
            </span>
          </Button>
        </form>
        <div className="mt-4 mb-1">
          <Text size="caption" tone="muted">
            Events on{" "}
            {new Intl.DateTimeFormat(undefined, {
              dateStyle: "medium",
              timeZone: day.timeZone,
            }).format(day.start)}
          </Text>
        </div>
        {matches.map((item) => (
          <Button
            fullWidth
            key={item.id}
            onClick={() => {
              onOpenCalendar(day.date, item.event);
            }}
            size="auto"
            variant="ghost"
          >
            <Text as="span" size="caption" tone="muted" weight="normal">
              {item.allDay ? "All day" : day.clock.format(item.start)}
            </Text>
            <span className="flex-1 truncate text-left">{item.title}</span>
          </Button>
        ))}
        {day.calendar.failures.length > 0 ? (
          <Text size="sm" tone="muted">
            Some calendars are unavailable.
          </Text>
        ) : null}
        {matches.length === 0 && day.calendar.failures.length === 0 ? (
          <Text size="sm" tone="muted">
            {day.calendar.isLoading ? "Loading events…" : "No events found."}
          </Text>
        ) : null}
      </PopoverContent>
    </Popover>
  );
};
