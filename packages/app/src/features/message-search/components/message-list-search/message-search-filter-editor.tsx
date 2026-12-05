"use client";

import { MailAtSign01Icon } from "@hugeicons/core-free-icons";
import {
  useRecipientSuggestions,
  useRecipientSuggestionScope,
} from "@quieter/app/features/compose/components/use-recipient-suggestions";
import type { DateSearchFilterType } from "@quieter/app/features/message-search/components/message-list-search/message-list-search-utils";
import {
  formatDateFilterValue,
  isSearchDateType,
  searchDateOperatorLabels,
} from "@quieter/app/features/message-search/components/message-list-search/message-list-search-utils";
import type { SearchFilterChip } from "@quieter/app/features/message-search/state/message-list-search-state";
import { parseAbsoluteDate } from "@quieter/mail/search";
import { Button } from "@quieter/ui/button";
import { Calendar } from "@quieter/ui/calendar";
import { useDateTimePreferences } from "@quieter/ui/date-time-preferences";
import { Icon } from "@quieter/ui/icon";
import { Input } from "@quieter/ui/input";
import { PopupMenuButton } from "@quieter/ui/popup-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { SenderAvatar } from "@quieter/ui/sender-avatar";
import { useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";

type AbsoluteDateSearchType = Extract<DateSearchFilterType, "before" | "after">;

const isAbsoluteDate = (
  type: SearchFilterChip["type"]
): type is AbsoluteDateSearchType => type === "after" || type === "before";

const dateDisplay = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

const shortMonths = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];

const parseTypedDate = (input: string) => {
  const date = input.trim();
  if (/^\d{4}[/-]\d{1,2}[/-]\d{1,2}$/u.test(date)) {
    return parseAbsoluteDate(date);
  }
  const parts = /^(?<month>[a-z]{3}) (?<day>\d{1,2}),? (?<year>\d{4})$/iu.exec(
    date
  )?.groups;
  if (parts === undefined) {
    return null;
  }
  const month = shortMonths.indexOf(parts.month.toLowerCase()) + 1;
  return parseAbsoluteDate(`${parts.year}/${month}/${parts.day}`);
};

type FilterValueProps = {
  filter: SearchFilterChip;
  onChange: (filter: SearchFilterChip) => void;
};

const AbsoluteDateField = ({ filter, onChange }: FilterValueProps) => {
  const [typed, setTyped] = useState<{ text: string; value: string } | null>(
    null
  );
  const currentDate = parseAbsoluteDate(filter.value);
  const activeText = typed?.value === filter.value ? typed.text : null;
  const text =
    activeText ??
    (currentDate ? dateDisplay.format(currentDate) : filter.value);

  return (
    <Input
      aria-invalid={text.trim() !== "" && currentDate === null}
      aria-label="Filter date"
      autoComplete="off"
      className="min-w-0"
      data-search-editor-input=""
      onBlur={() => {
        if (currentDate !== null) {
          setTyped(null);
        }
      }}
      onChange={(event) => {
        const nextText = event.currentTarget.value;
        const date = parseTypedDate(nextText);
        const value = date === null ? "" : formatDateFilterValue(date);
        setTyped({ text: nextText, value });
        onChange({ ...filter, value });
      }}
      placeholder="YYYY-MM-DD"
      size="sm"
      value={text}
    />
  );
};

const durationUnits = [
  { label: "Days", value: "d" },
  { label: "Months", value: "m" },
  { label: "Years", value: "y" },
];

const RelativeDateField = ({
  dropdownId,
  filter,
  onChange,
}: FilterValueProps & { dropdownId: string }) => {
  const duration = /^(?<amount>\d+)(?<unit>[dmy])$/iu.exec(
    filter.value
  )?.groups;
  const [draftUnit, setDraftUnit] = useState("d");
  const amount = duration?.amount ?? "";
  const unit = duration?.unit.toLowerCase() ?? draftUnit;

  return (
    <div className="flex min-w-0 flex-1 basis-26 items-center gap-1">
      <Input
        aria-label="Duration"
        className="min-w-0 flex-1"
        data-search-editor-input=""
        inputMode="numeric"
        onChange={(event) => {
          const nextAmount = event.currentTarget.value;
          if (!/^\d*$/u.test(nextAmount)) {
            return;
          }
          setDraftUnit(unit);
          onChange({
            ...filter,
            value: nextAmount === "" ? "" : `${nextAmount}${unit}`,
          });
        }}
        placeholder="0"
        size="sm"
        value={amount}
      />
      <Select
        items={durationUnits}
        modal={false}
        onValueChange={(nextUnit) => {
          if (nextUnit !== null) {
            setDraftUnit(nextUnit);
            if (amount !== "") {
              onChange({ ...filter, value: `${amount}${nextUnit}` });
            }
          }
        }}
        value={unit}
      >
        <SelectTrigger aria-label="Duration unit" className="w-auto" size="sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent data-search-dropdown-content={dropdownId} size="compact">
          {durationUnits.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
};

export const MessageSearchDateControls = ({
  dateTypes: supportedTypes,
  dropdownId,
  filter,
  onChange,
}: FilterValueProps & {
  dateTypes: readonly DateSearchFilterType[];
  dropdownId: string;
}) => {
  if (!isSearchDateType(filter.type)) {
    return null;
  }

  const options = supportedTypes.map((type) => ({
    label: searchDateOperatorLabels[type],
    value: type,
  }));
  const isAbsolute = isAbsoluteDate(filter.type);

  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
      <Select
        items={options}
        modal={false}
        onValueChange={(type) => {
          if (type !== null) {
            onChange({
              ...filter,
              type,
              value: isAbsoluteDate(type) === isAbsolute ? filter.value : "",
            });
          }
        }}
        value={filter.type}
      >
        <SelectTrigger aria-label="Date operator" className="w-auto" size="sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent data-search-dropdown-content={dropdownId} size="compact">
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {isAbsolute ? (
        <div className="min-w-0 flex-1 basis-20">
          <AbsoluteDateField filter={filter} onChange={onChange} />
        </div>
      ) : (
        <RelativeDateField
          dropdownId={dropdownId}
          filter={filter}
          onChange={onChange}
        />
      )}
    </div>
  );
};

const SearchDateCalendar = ({ filter, onChange }: FilterValueProps) => {
  const { weekStartsOn } = useDateTimePreferences();
  const selected = parseAbsoluteDate(filter.value) ?? undefined;
  const selectPreset = (preset: "yesterday" | "week" | "month") => {
    const date = new Date();
    if (preset === "month") {
      date.setMonth(date.getMonth() - 1, 1);
    } else {
      const daysSinceWeekStart = (date.getDay() + 7 - weekStartsOn) % 7;
      date.setDate(
        date.getDate() - (preset === "yesterday" ? 1 : daysSinceWeekStart + 7)
      );
    }
    onChange({ ...filter, value: formatDateFilterValue(date) });
  };

  return (
    <div className="mx-auto flex w-fit max-w-full flex-col gap-2">
      <Calendar
        defaultMonth={selected}
        density="compact"
        fixedWeeks={false}
        key={selected && `${selected.getFullYear()}-${selected.getMonth()}`}
        mode="single"
        navPlacement="end"
        onSelect={(date) => {
          if (date !== undefined) {
            onChange({ ...filter, value: formatDateFilterValue(date) });
          }
        }}
        selected={selected}
        showOutsideDays={false}
      />
      <div className="grid grid-cols-3 gap-1">
        <Button
          onClick={() => {
            selectPreset("yesterday");
          }}
          size="xs"
          type="button"
          variant="secondary"
        >
          Yesterday
        </Button>
        <Button
          aria-label="Start of last week"
          onClick={() => {
            selectPreset("week");
          }}
          size="xs"
          type="button"
          variant="secondary"
        >
          Last week
        </Button>
        <Button
          aria-label="Start of last month"
          onClick={() => {
            selectPreset("month");
          }}
          size="xs"
          type="button"
          variant="secondary"
        >
          Last month
        </Button>
      </div>
    </div>
  );
};

const SearchPeopleField = ({
  filter,
  mailboxId,
  onChange,
  onFinish,
}: FilterValueProps & { mailboxId: string | null; onFinish: () => void }) => {
  const scope = useRecipientSuggestionScope({
    enabled: mailboxId !== null,
    mailboxId,
    preload: false,
  });
  const query = filter.value.trim();
  const isCompleteAddress = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(query);
  const people = useRecipientSuggestions(
    scope,
    query ? { end: query.length, prefix: "", query, start: 0 } : null
  );
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLFieldSetElement>(null);
  const resultsId = useId();

  const selectValue = (value: string) => {
    onChange({ ...filter, value });
    onFinish();
  };

  const moveAmongResults = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
      return;
    }
    const buttons = [
      ...(resultsRef.current?.querySelectorAll<HTMLButtonElement>("button") ??
        []),
    ];
    const index = buttons.indexOf(event.currentTarget);
    const next = index + (event.key === "ArrowDown" ? 1 : -1);
    const target = buttons[next] ?? inputRef.current;
    if (target !== null) {
      event.preventDefault();
      target.focus();
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <Input
        aria-controls={query ? resultsId : undefined}
        aria-label="Name or address"
        autoComplete="off"
        data-search-editor-input=""
        onChange={(event) => {
          onChange({ ...filter, value: event.currentTarget.value });
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || !query) {
            return;
          }
          if (event.key === "ArrowDown") {
            const first = resultsRef.current?.querySelector("button");
            if (first) {
              event.preventDefault();
              first.focus();
            }
          }
          if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            selectValue(query);
          }
        }}
        placeholder="Name or address"
        ref={inputRef}
        size="sm"
        value={filter.value}
      />
      {query && (
        <fieldset
          aria-label="People matching the filter"
          className="flex min-w-0 flex-col"
          id={resultsId}
          ref={resultsRef}
        >
          {people.map(({ email, name }) => (
            <PopupMenuButton
              key={email}
              onClick={() => {
                selectValue(email);
              }}
              onKeyDown={moveAmongResults}
            >
              <span aria-hidden="true">
                <SenderAvatar
                  fallbackLabel={(name ?? email).charAt(0).toUpperCase()}
                  size="xs"
                />
              </span>
              <span className="min-w-0 break-all">
                {name && <span className="block">{name}</span>}
                <span
                  className={name ? "text-caption text-muted-fg" : undefined}
                >
                  {email}
                </span>
              </span>
            </PopupMenuButton>
          ))}
          <PopupMenuButton
            onClick={() => {
              selectValue(query);
            }}
            onKeyDown={moveAmongResults}
          >
            <Icon aria-hidden icon={MailAtSign01Icon} tone="muted" />
            <span className="min-w-0 wrap-anywhere">
              {isCompleteAddress
                ? `Use ${query}`
                : `Any address containing “${query}”`}
            </span>
          </PopupMenuButton>
        </fieldset>
      )}
    </div>
  );
};

const textFilterLabels: Partial<Record<SearchFilterChip["type"], string>> = {
  content: "Message content",
  filename: "File name",
  header: "Header name and value",
  subject: "Subject",
};

const peopleFilterTypes = new Set<SearchFilterChip["type"]>([
  "from",
  "to",
  "cc",
  "bcc",
]);

export const MessageSearchFilterEditor = ({
  filter,
  mailboxId,
  onChange,
  onFinish,
}: FilterValueProps & { mailboxId: string | null; onFinish: () => void }) => {
  if (isSearchDateType(filter.type)) {
    return isAbsoluteDate(filter.type) ? (
      <SearchDateCalendar filter={filter} onChange={onChange} />
    ) : null;
  }

  if (peopleFilterTypes.has(filter.type)) {
    return (
      <SearchPeopleField
        filter={filter}
        mailboxId={mailboxId}
        onChange={onChange}
        onFinish={onFinish}
      />
    );
  }

  const label = textFilterLabels[filter.type] ?? "Filter value";
  return (
    <Input
      aria-label={label}
      data-search-editor-input=""
      onChange={(event) => {
        onChange({ ...filter, value: event.currentTarget.value });
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          onFinish();
        }
      }}
      placeholder={label}
      size="sm"
      value={filter.value}
    />
  );
};
