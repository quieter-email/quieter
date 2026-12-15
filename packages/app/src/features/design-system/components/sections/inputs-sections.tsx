"use client";

import {
  ArrowRight02Icon,
  FilterHorizontalIcon,
  Mail01Icon,
  Refresh01Icon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import type { ChatModel } from "@quieter/ai/chat-models";
import { ChatModelPicker } from "@quieter/app/features/chat/components/chat-model-picker";
import { MailboxColorPicker } from "@quieter/app/features/message-labels/components/mailbox-color-picker";
import type { MailboxLabelColor } from "@quieter/mail/mailbox-organization";
import { Autocomplete, AutocompleteField } from "@quieter/ui/autocomplete";
import { Button } from "@quieter/ui/button";
import { Calendar } from "@quieter/ui/calendar";
import { Checkbox, CheckboxIndicator } from "@quieter/ui/checkbox";
import { cn } from "@quieter/ui/cn";
import { InlineColorPicker } from "@quieter/ui/color-picker";
import {
  ComposerActionBar,
  ComposerContextChip,
  ComposerDictationControl,
  ComposerInputGroup,
  PromptComposerFrame,
} from "@quieter/ui/composer-chrome";
import { DatePicker } from "@quieter/ui/date-picker";
import {
  Field,
  FieldControl,
  FieldDescription,
  FieldLabel,
} from "@quieter/ui/field";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import { InputAddon, InputGroup } from "@quieter/ui/input-group";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "@quieter/ui/number-field";
import { Radio, RadioGroup, RadioIndicator } from "@quieter/ui/radio-group";
import { SearchableSelect } from "@quieter/ui/searchable-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectList,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { SliderField } from "@quieter/ui/slider";
import { surfaceVariants } from "@quieter/ui/surface";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { Text } from "@quieter/ui/text";
import { Textarea } from "@quieter/ui/textarea";
import { TimePicker } from "@quieter/ui/time-picker";
import { toast } from "@quieter/ui/toast";
import { Toggle, ToggleGroup } from "@quieter/ui/toggle";
import { TokenField } from "@quieter/ui/token-field";
import type { TokenFieldToken } from "@quieter/ui/token-field";
import { useCallback, useState } from "react";

import { CalendarTimeZonePicker } from "../../../calendar/components/calendar-time-zone-picker";
import { ShowcaseRow } from "../showcase-layout";

const InlineNameExample = () => {
  const [name, setName] = useState("Project updates");
  const [draft, setDraft] = useState<string | null>(null);
  const focusInput = useCallback((input: HTMLInputElement | null) => {
    input?.focus();
    input?.select();
  }, []);

  return (
    <div className="w-64 max-w-full">
      {draft === null ? (
        <Button
          aria-label="Edit example name"
          className="w-full"
          onClick={() => {
            setDraft(name);
          }}
          size="text"
          variant="inline-edit"
        >
          <span className="truncate">{name}</span>
        </Button>
      ) : (
        <Input
          aria-label="Example name"
          chrome="ghost"
          onBlur={() => {
            setName(draft.trim() || name);
            setDraft(null);
          }}
          onChange={(event) => {
            setDraft(event.currentTarget.value);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) {
              return;
            }
            if (event.key === "Escape") {
              setDraft(null);
            } else if (event.key === "Enter") {
              event.currentTarget.blur();
            }
          }}
          ref={focusInput}
          size="sm"
          value={draft}
        />
      )}
    </div>
  );
};

export const TextFieldsShowcase = () => {
  const [limit, setLimit] = useState<number | null>(25);

  return (
    <>
      <ShowcaseRow label="Sizes">
        <Input
          aria-label="Small input"
          className="w-56 max-w-full"
          placeholder="Search settings"
          size="sm"
        />
        <Input
          aria-label="Default input"
          className="w-56 max-w-full"
          placeholder="Add a title"
        />
      </ShowcaseRow>
      <ShowcaseRow label="Labeled field">
        <Field className="w-64 max-w-full">
          <FieldLabel htmlFor="showcase-email">Email address</FieldLabel>
          <Input id="showcase-email" placeholder="you@example.com" />
          <FieldDescription>Use a label, not a placeholder.</FieldDescription>
        </Field>
      </ShowcaseRow>
      <ShowcaseRow label="Caption label">
        <Field className="w-64 max-w-full">
          <FieldLabel htmlFor="showcase-reminder" size="caption">
            Reminder
          </FieldLabel>
          <Input id="showcase-reminder" defaultValue="Review the proposal" />
        </Field>
      </ShowcaseRow>
      <ShowcaseRow label="States">
        <Input
          aria-invalid
          aria-label="Invalid email"
          className="w-56 max-w-full"
          defaultValue="Not an email"
        />
        <Input
          aria-label="Disabled input"
          className="w-56 max-w-full"
          defaultValue="support@example.test"
          disabled
        />
      </ShowcaseRow>
      <ShowcaseRow label="Borderless">
        <Input
          aria-label="Event title"
          chrome="ghost"
          className="w-64 max-w-full"
          defaultValue="Design review"
          size="lg"
        />
        <Input
          aria-label="Event guests"
          chrome="ghost"
          className="w-64 max-w-full"
          placeholder="Add guests"
        />
      </ShowcaseRow>
      <ShowcaseRow label="Inline name">
        <InlineNameExample />
      </ShowcaseRow>
      <ShowcaseRow label="Search">
        <InputGroup className="w-64 max-w-full">
          <InputAddon aria-hidden className="ml-3 flex shrink-0 items-center">
            <Icon icon={Search01Icon} size={14} tone="muted" />
          </InputAddon>
          <Input
            aria-label="Search samples"
            chrome="attached"
            placeholder="Search"
          />
        </InputGroup>
      </ShowcaseRow>
      <ShowcaseRow label="Toolbar search">
        <div className="flex w-80 max-w-full items-center gap-2 tray-controls">
          <InputGroup chrome="toolbar" className="min-w-0 flex-1">
            <Input
              aria-label="Search samples"
              chrome="attached"
              className="min-w-0 flex-1"
              placeholder="Search Inbox"
            />
            <IconButtonTooltip label="Search filters">
              <Button
                aria-label="Search filters"
                chrome="inset"
                className="me-0.5"
                size="xs"
                variant="secondary"
              >
                <Icon aria-hidden icon={FilterHorizontalIcon} />3
              </Button>
            </IconButtonTooltip>
          </InputGroup>
          <IconButtonTooltip label="Refresh list">
            <Button
              aria-label="Refresh list"
              chrome="toolbar"
              size="icon"
              variant="secondary"
            >
              <Icon aria-hidden icon={Refresh01Icon} />
            </Button>
          </IconButtonTooltip>
        </div>
      </ShowcaseRow>
      <ShowcaseRow label="Compound address">
        <InputGroup className="w-80 max-w-full">
          <Input
            aria-label="Mailbox name"
            chrome="attached"
            defaultValue="support"
          />
          <InputAddon aria-hidden>@</InputAddon>
          <Select
            defaultValue="example.test"
            items={[
              { label: "example.test", value: "example.test" },
              { label: "studio.test", value: "studio.test" },
            ]}
          >
            <SelectTrigger
              aria-label="Mailbox domain"
              size="sm"
              variant="attached"
            >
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
      </ShowcaseRow>
      <ShowcaseRow label="Large, on canvas">
        <div className="w-96 max-w-full rounded-panel bg-canvas p-3">
          <InputGroup size="lg">
            <Input
              aria-label="Email address"
              chrome="attached"
              placeholder="you@example.com"
              size="lg"
              type="email"
            />
            <IconButtonTooltip label="Join">
              <Button aria-label="Join" className="mr-0.5" size="icon">
                <Icon aria-hidden icon={ArrowRight02Icon} />
              </Button>
            </IconButtonTooltip>
          </InputGroup>
        </div>
      </ShowcaseRow>
      <ShowcaseRow label="Number">
        <NumberField
          format={{
            currency: "USD",
            maximumFractionDigits: 2,
            minimumFractionDigits: 2,
            style: "currency",
          }}
          min={0}
          onValueChange={setLimit}
          step={5}
          value={limit}
        >
          <NumberFieldGroup className="w-44">
            <NumberFieldDecrement />
            <NumberFieldInput
              aria-label="Sample monthly limit"
              placeholder="No limit"
            />
            <NumberFieldIncrement />
          </NumberFieldGroup>
        </NumberField>
      </ShowcaseRow>
      <ShowcaseRow label="Textarea">
        <Textarea
          aria-label="Sample note"
          className="w-80 max-w-full"
          placeholder="Add a note for the host"
          rows={3}
        />
      </ShowcaseRow>
      <ShowcaseRow label="Inline textarea">
        <Textarea
          aria-label="Inline prompt"
          className="w-80 max-w-full"
          placeholder="Describe which emails belong here"
          rows={1}
          variant="inline"
        />
      </ShowcaseRow>
    </>
  );
};

const contacts = [
  { email: "alice@example.test", name: "Alice Moreno" },
  { email: "dana@example.test", name: "Dana Rios" },
];

const ContactOption = ({ email, name }: { email: string; name: string }) => (
  <span className="flex min-w-0 flex-col items-start">
    <span className="truncate">{name}</span>
    <Text as="span" size="caption" tone="muted" truncate>
      {email}
    </Text>
  </span>
);

export const PickersShowcase = () => {
  const [availability, setAvailability] = useState("busy");
  const [contact, setContact] = useState("alice@example.test");
  const [timeZone, setTimeZone] = useState("Europe/Berlin");
  const [groupedChoice, setGroupedChoice] = useState<string | null>(null);
  const [date, setDate] = useState("2026-10-27");
  const [time, setTime] = useState("14:35");
  const [day, setDay] = useState<Date | undefined>(new Date(2026, 10, 18));
  const [location, setLocation] = useState("");
  const [inlineColor, setInlineColor] = useState("#86a9ca");
  const [softness, setSoftness] = useState(0.5);
  const [labelColor, setLabelColor] = useState<MailboxLabelColor>("blue");
  const [chatModel, setChatModel] = useState<ChatModel | "auto">("auto");
  const availabilityItems = [
    { label: "Busy", value: "busy" },
    { label: "Free", value: "free" },
  ];

  return (
    <>
      <ShowcaseRow label="Select">
        <div className="w-56 max-w-full">
          <Select
            items={availabilityItems}
            onValueChange={(value) => {
              setAvailability(value ?? "busy");
            }}
            value={availability}
          >
            <SelectTrigger aria-label="Sample availability">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectList>
                {availabilityItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectList>
            </SelectContent>
          </Select>
        </div>
        <Select
          items={availabilityItems}
          onValueChange={(value) => {
            setAvailability(value ?? "busy");
          }}
          value={availability}
        >
          <SelectTrigger aria-label="Quiet sample availability" variant="ghost">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectList>
              {availabilityItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectList>
          </SelectContent>
        </Select>
      </ShowcaseRow>
      <ShowcaseRow label="Two-line select">
        <div className="w-64 max-w-full">
          <Select
            items={contacts.map((item) => ({
              label: item.name,
              value: item.email,
            }))}
            onValueChange={(value) => {
              setContact(value ?? contact);
            }}
            value={contact}
          >
            <SelectTrigger aria-label="Contact" size="auto">
              <SelectValue>
                {(email: string) => (
                  <ContactOption
                    email={email}
                    name={
                      contacts.find((item) => item.email === email)?.name ??
                      email
                    }
                  />
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectList>
                {contacts.map((item) => (
                  <SelectItem key={item.email} value={item.email}>
                    <ContactOption email={item.email} name={item.name} />
                  </SelectItem>
                ))}
              </SelectList>
            </SelectContent>
          </Select>
        </div>
      </ShowcaseRow>
      <ShowcaseRow label="Searchable select">
        <CalendarTimeZonePicker
          aria-label="Sample time zone"
          className="w-64 max-w-full"
          onValueChange={setTimeZone}
          value={timeZone}
        />
        <CalendarTimeZonePicker
          aria-label="Quiet sample time zone"
          className="max-w-40"
          onValueChange={setTimeZone}
          size="sm"
          value={timeZone}
          variant="ghost"
        />
        <CalendarTimeZonePicker
          aria-label="Disabled sample time zone"
          className="w-64 max-w-full"
          disabled
          onValueChange={setTimeZone}
          value={timeZone}
        />
      </ShowcaseRow>
      <ShowcaseRow label="Searchable grouped choice">
        <SearchableSelect
          aria-label="Sample grouped choice"
          className="w-64 max-w-full"
          matchTriggerWidth
          onValueChange={setGroupedChoice}
          options={[
            { group: "Team", label: "Everyone on the team", value: "team" },
            { group: "Divisions", label: "Support", value: "support" },
            {
              detail: "alex@example.test",
              group: "People",
              keywords: ["alex@example.test"],
              label: "Alex Morgan",
              value: "alex",
            },
            {
              detail: "alex.m@example.test",
              group: "People",
              keywords: ["alex.m@example.test"],
              label: "Alex Morgan",
              value: "alex-m",
            },
          ]}
          placeholder="Choose access"
          searchPlaceholder="Search groups and people"
          value={groupedChoice}
        />
      </ShowcaseRow>
      <ShowcaseRow label="Date and time">
        <div className="grid w-64 max-w-full grid-cols-2 gap-2">
          <DatePicker
            aria-label="Sample date"
            onValueChange={setDate}
            value={date}
          />
          <TimePicker
            aria-label="Sample time"
            onValueChange={setTime}
            value={time}
          />
        </div>
        <div className="grid w-64 max-w-full grid-cols-2 gap-2">
          <DatePicker
            aria-label="Quiet sample date"
            chrome="ghost"
            onValueChange={setDate}
            value={date}
          />
          <TimePicker
            aria-label="Quiet sample time"
            chrome="ghost"
            onValueChange={setTime}
            value={time}
          />
        </div>
      </ShowcaseRow>
      <ShowcaseRow label="Mini calendar">
        <Calendar
          defaultMonth={new Date(2026, 10, 18)}
          density="compact"
          highlightedRange={{
            from: new Date(2026, 10, 16),
            to: new Date(2026, 10, 22),
          }}
          mode="single"
          navPlacement="end"
          onSelect={setDay}
          selected={day}
        />
      </ShowcaseRow>
      <ShowcaseRow label="Autocomplete">
        <Autocomplete
          aria-label="Sample location"
          chrome="ghost"
          onValueChange={setLocation}
          options={["Studio", "Boardroom", "Library"]}
          placeholder="Add a location"
          value={location}
        />
      </ShowcaseRow>
      <ShowcaseRow label="Color">
        <MailboxColorPicker
          label="Sample label color"
          onChange={setLabelColor}
          trigger="swatch"
          value={labelColor}
        />
        <MailboxColorPicker
          label="Sample group color"
          onChange={setLabelColor}
          swatchShape="circle"
          trigger="swatch"
          value={labelColor}
        />
      </ShowcaseRow>
      <ShowcaseRow label="Inline color">
        <div className="w-58">
          <InlineColorPicker
            onValueChange={setInlineColor}
            value={inlineColor}
          />
        </div>
      </ShowcaseRow>
      <ShowcaseRow label="Slider field">
        <div className="w-58">
          <SliderField
            defaultValue={0.5}
            label="Softness"
            max={1}
            min={0}
            onValueChange={setSoftness}
            step={0.01}
            value={softness}
          />
        </div>
      </ShowcaseRow>
      <ShowcaseRow label="Model picker">
        <ChatModelPicker model={chatModel} onModelChange={setChatModel} />
      </ShowcaseRow>
    </>
  );
};

const modeOptions = [
  {
    description: "Send mail from this domain.",
    label: "Send only",
    value: "send_only",
  },
  {
    description: "Send and receive mail on this domain.",
    label: "Send and receive",
    value: "send_and_receive",
  },
];

export const ChoiceControlsShowcase = () => {
  const [enabled, setEnabled] = useState(true);
  const [selected, setSelected] = useState(true);
  const [mode, setMode] = useState("send_and_receive");
  const [view, setView] = useState("week");
  const [action, setAction] = useState("move");

  return (
    <>
      <ShowcaseRow label="Switch sizes">
        <Switch
          aria-label="Sample setting"
          checked={enabled}
          onCheckedChange={setEnabled}
        >
          <SwitchThumb />
        </Switch>
        <Switch
          aria-label="Small sample setting"
          checked={enabled}
          onCheckedChange={setEnabled}
          size="sm"
        >
          <SwitchThumb />
        </Switch>
      </ShowcaseRow>
      <ShowcaseRow label="Switch states">
        <Switch aria-label="Saving sample setting" checked pending size="sm">
          <SwitchThumb />
        </Switch>
        <Switch aria-label="Unavailable setting" checked disabled size="sm">
          <SwitchThumb />
        </Switch>
        <Switch aria-label="Unavailable setting, off" disabled size="sm">
          <SwitchThumb />
        </Switch>
      </ShowcaseRow>
      <ShowcaseRow label="Checkbox">
        <Checkbox
          aria-label="Sample selection"
          checked={selected}
          onCheckedChange={setSelected}
        >
          <CheckboxIndicator />
        </Checkbox>
        <Checkbox aria-label="Unavailable selection" disabled>
          <CheckboxIndicator />
        </Checkbox>
        <Checkbox aria-label="Mark complete" variant="completion">
          <CheckboxIndicator />
        </Checkbox>
      </ShowcaseRow>
      <ShowcaseRow label="Radio cards">
        <div className="w-full max-w-md">
          <RadioGroup
            aria-label="Sample mail mode"
            onValueChange={(value) => {
              setMode(String(value));
            }}
            value={mode}
          >
            {modeOptions.map((option) => (
              <label
                className={cn(
                  surfaceVariants({ variant: "detail" }),
                  "flex cursor-default gap-3"
                )}
                htmlFor={`showcase-mode-${option.value}`}
                key={option.value}
              >
                <Radio
                  aria-describedby={`showcase-mode-description-${option.value}`}
                  aria-labelledby={`showcase-mode-label-${option.value}`}
                  className="mt-1"
                  id={`showcase-mode-${option.value}`}
                  value={option.value}
                >
                  <RadioIndicator />
                </Radio>
                <span>
                  <span
                    className="block text-body font-medium text-fg"
                    id={`showcase-mode-label-${option.value}`}
                  >
                    {option.label}
                  </span>
                  <span
                    className="block text-body-sm text-muted-fg"
                    id={`showcase-mode-description-${option.value}`}
                  >
                    {option.description}
                  </span>
                </span>
              </label>
            ))}
          </RadioGroup>
        </div>
      </ShowcaseRow>
      <ShowcaseRow label="Segmented">
        <ToggleGroup
          aria-label="Sample view"
          onValueChange={(values) => {
            setView(values[0] ?? view);
          }}
          value={[view]}
        >
          {["day", "week", "month"].map((value) => (
            <Toggle key={value} value={value}>
              {value.charAt(0).toUpperCase() + value.slice(1)}
            </Toggle>
          ))}
        </ToggleGroup>
      </ShowcaseRow>
      <ShowcaseRow label="Option grid">
        <ToggleGroup
          aria-label="Sample rule action"
          className="grid w-full max-w-md grid-cols-2 @xl:grid-cols-4"
          value={[action]}
          variant="plain"
        >
          {(
            [
              ["labels", "Apply labels"],
              ["read", "Read state"],
              ["move", "Move"],
              ["forward", "Forward"],
            ] as const
          ).map(([value, label]) => (
            <Toggle
              key={value}
              onClick={() => {
                setAction(value);
              }}
              type="button"
              value={value}
            >
              {label}
            </Toggle>
          ))}
        </ToggleGroup>
      </ShowcaseRow>
    </>
  );
};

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

const recipientSuggestions = [
  {
    description: "maya@example.com",
    label: "Maya Chen",
    value: "maya@example.com",
  },
  { label: "mail@example.com", value: "mail@example.com" },
];

export const ComposerFieldsShowcase = () => {
  const [recipient, setRecipient] = useState("");
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [showRecipientChip, setShowRecipientChip] = useState(true);
  const [showSenderChip, setShowSenderChip] = useState(true);
  const [showPromptContext, setShowPromptContext] = useState(true);
  const [assistantMessage, setAssistantMessage] = useState("");
  const [instruction, setInstruction] = useState(
    "When it's a bug, use @Tracker to file it."
  );

  return (
    <>
      <ShowcaseRow label="Recipients">
        <Field className="w-full max-w-md">
          <FieldLabel className="sr-only">Sample recipient</FieldLabel>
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
              suggestions={recipientSuggestions.filter(({ label, value }) =>
                `${label} ${value}`
                  .toLowerCase()
                  .includes(recipient.trim().toLowerCase())
              )}
              value={recipient}
            />
          </ComposerInputGroup>
        </Field>
      </ShowcaseRow>
      <ShowcaseRow label="Compact recipients">
        <ComposerInputGroup className="w-full max-w-md" size="sm">
          {showSenderChip ? (
            <ComposerContextChip
              label="orders@example.com"
              onRemove={() => {
                setShowSenderChip(false);
              }}
              surface="field"
            />
          ) : null}
          <FieldControl
            aria-label="Sample sender"
            chrome="composer-token"
            placeholder="Name or address"
          />
        </ComposerInputGroup>
      </ShowcaseRow>
      <ShowcaseRow label="Prompt composer">
        <PromptComposerFrame className="w-full max-w-md">
          {showPromptContext ? (
            <div className="flex min-w-0">
              <ComposerContextChip
                icon={<Icon aria-hidden icon={Mail01Icon} size={12} />}
                label="Planning the autumn release"
                surface="inline"
                onRemove={() => {
                  setShowPromptContext(false);
                }}
              />
            </div>
          ) : null}
          <TokenField
            aria-label="Sample assistant message"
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
              size="sm"
              variant="ghost"
            >
              Attach mail
            </Button>
            <Button size="sm">Send</Button>
          </div>
        </PromptComposerFrame>
      </ShowcaseRow>
      <ShowcaseRow label="Mentions">
        <PromptComposerFrame className="w-full max-w-md">
          <TokenField
            aria-label="Sample instruction"
            onChange={setInstruction}
            placeholder="Type @ to mention an app…"
            size="prompt"
            tokens={showcaseTokens}
            value={instruction}
          />
        </PromptComposerFrame>
      </ShowcaseRow>
      <ShowcaseRow label="Dictation">
        {(
          [
            { phase: "starting" },
            { analyser: null, phase: "recording" },
            { phase: "transcribing" },
          ] as const
        ).map((state) => (
          <ComposerDictationControl
            key={state.phase}
            onCancel={() => {
              toast("Dictation cancelled");
            }}
            onFinish={() => {
              toast("Recording finished");
            }}
            state={state}
          />
        ))}
      </ShowcaseRow>
      <ShowcaseRow label="Reply actions">
        <ComposerActionBar className="w-full max-w-md">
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
      </ShowcaseRow>
    </>
  );
};
