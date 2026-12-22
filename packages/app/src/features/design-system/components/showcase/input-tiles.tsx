"use client";

import {
  Add01Icon,
  ArrowUp02Icon,
  Mail01Icon,
  Mic01Icon,
} from "@hugeicons/core-free-icons";
import { Button } from "@quieter/ui/button";
import { Calendar } from "@quieter/ui/calendar";
import { cn } from "@quieter/ui/cn";
import { Collapsible, CollapsiblePanel } from "@quieter/ui/collapsible";
import { COLOR_THEMES, useColorMode } from "@quieter/ui/color-mode";
import { InlineColorPicker } from "@quieter/ui/color-picker";
import {
  ComposerContextChip,
  ComposerDictationControl,
  PromptComposerFrame,
} from "@quieter/ui/composer-chrome";
import type { ComposerDictationState } from "@quieter/ui/composer-chrome";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Pill } from "@quieter/ui/pill";
import { SettingsCard, SettingsRowLayout } from "@quieter/ui/settings-layout";
import { Surface } from "@quieter/ui/surface";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { Text } from "@quieter/ui/text";
import { TokenField, TokenText } from "@quieter/ui/token-field";
import type { TokenFieldToken } from "@quieter/ui/token-field";
import { useEffect, useState } from "react";
import type { CSSProperties } from "react";

export const ThemesTile = () => {
  const { colorMode, configColorMode, setTheme, themes } = useColorMode();
  const current = configColorMode === "system" ? colorMode : themes[colorMode];

  return (
    <div className="grid grid-cols-5 gap-3">
      {COLOR_THEMES.map(({ label, name }) => (
        <IconButtonTooltip key={name} label={label}>
          <button
            aria-label={label}
            aria-pressed={name === current}
            className="theme-swatch size-9 cursor-pointer rounded-full transition-transform duration-150 ease-out hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-pressed:outline-2 aria-pressed:outline-offset-2 aria-pressed:outline-fg motion-reduce:transition-none motion-reduce:hover:scale-100"
            data-color-theme={name}
            onClick={() => {
              setTheme(name);
            }}
            type="button"
          />
        </IconButtonTooltip>
      ))}
    </div>
  );
};

const settings = ["Unread first", "Show previews", "Quiet hours"];

export const SettingsTile = () => {
  const [enabled, setEnabled] = useState<readonly string[]>([
    "Unread first",
    "Quiet hours",
  ]);

  return (
    <SettingsCard className="w-full max-w-72">
      {settings.map((title) => (
        <SettingsRowLayout
          action={
            <Switch
              aria-label={title}
              checked={enabled.includes(title)}
              onCheckedChange={(checked) => {
                setEnabled((current) =>
                  checked
                    ? [...current, title]
                    : current.filter((name) => name !== title)
                );
              }}
              size="sm"
            >
              <SwitchThumb />
            </Switch>
          }
          key={title}
          title={title}
        />
      ))}
    </SettingsCard>
  );
};

const agenda = [
  { color: "bg-q-blue", time: "9:30", title: "Studio sync" },
  { color: "bg-q-orange", time: "11:00", title: "Call with Nora" },
  { color: "bg-q-green", time: "12:30", title: "Lunch by the canal" },
  { color: "bg-q-purple", time: "14:00", title: "Focus time" },
  { color: "bg-q-pink", time: "16:15", title: "Print review" },
];

export const CalendarTile = () => {
  const [selected, setSelected] = useState(() => new Date());
  // Neighboring days start elsewhere in the list, so each one looks different.
  const start = (selected.getDate() * 2) % agenda.length;
  const events = [...agenda, ...agenda].slice(start, start + 3);

  return (
    <div className="flex w-70 max-w-full flex-col gap-4">
      <Calendar
        density="compact"
        mode="single"
        navPlacement="end"
        onSelect={(date) => {
          if (date !== undefined) {
            setSelected(date);
          }
        }}
        selected={selected}
      />
      <div
        className="flex flex-col gap-1.5 transition-opacity duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) motion-reduce:transition-none motion-safe:starting:opacity-0"
        key={start}
      >
        {events.map(({ color, time, title }) => (
          <Surface key={title} padding="snug">
            <div className="flex items-center gap-2.5">
              <span
                aria-hidden
                className={cn("h-4 w-1 shrink-0 rounded-full", color)}
              />
              <Text as="span" className="flex-1" size="sm" truncate>
                {title}
              </Text>
              <Text as="span" size="caption" tone="muted">
                {time}
              </Text>
            </div>
          </Surface>
        ))}
      </div>
    </div>
  );
};

const mentions: TokenFieldToken[] = [
  {
    description: "Sample app",
    id: "showcase-calendar",
    label: "Calendar",
    text: "@Calendar",
    tone: "blue",
  },
];

export const AssistantTile = () => {
  const [message, setMessage] = useState(
    "Find an hour with @Calendar and draft a reply"
  );
  const [exchange, setExchange] = useState({
    answer: "The signed proofs, and a yes on the heavier paper stock.",
    question: "What does Nora need by Friday?",
  });
  const [hasContext, setHasContext] = useState(true);
  const send = () => {
    if (message.trim() !== "") {
      setExchange({
        answer: "Wednesday at 14:00 is free. The draft is ready to check.",
        question: message,
      });
      setMessage("");
    }
  };

  return (
    <div className="flex h-66 w-full max-w-lg flex-col justify-end gap-4 @lg:h-52">
      <div className="flex flex-col gap-3">
        <Surface
          chrome="bubble"
          className="max-w-4/5 self-end"
          key={exchange.question}
          padding="snug"
        >
          <Text size="sm">
            <TokenText tokens={mentions} value={exchange.question} />
          </Text>
        </Surface>
        <Text className="mx-1" size="sm">
          {exchange.answer}
        </Text>
      </div>
      <PromptComposerFrame>
        <Collapsible open={hasContext}>
          <CollapsiblePanel className="-mb-1">
            <div className="flex min-w-0 pb-1">
              <ComposerContextChip
                icon={<Icon aria-hidden icon={Mail01Icon} size={12} />}
                label="The new proofs are ready"
                onRemove={() => {
                  setHasContext(false);
                }}
                surface="inline"
              />
            </div>
          </CollapsiblePanel>
        </Collapsible>
        <TokenField
          aria-label="Message"
          onChange={setMessage}
          placeholder="Ask about your mail…"
          size="composer"
          tokens={mentions}
          trigger={null}
          value={message}
        />
        <div className="flex items-center justify-between">
          <IconButtonTooltip label="Attach mail">
            <Button
              aria-label="Attach mail"
              onClick={() => {
                setHasContext(true);
              }}
              size="icon-sm"
              variant="ghost"
            >
              <Icon aria-hidden icon={Add01Icon} />
            </Button>
          </IconButtonTooltip>
          <IconButtonTooltip label="Send">
            <Button
              aria-label="Send"
              disabled={message.trim() === ""}
              onClick={send}
              size="icon-sm"
            >
              <Icon aria-hidden icon={ArrowUp02Icon} />
            </Button>
          </IconButtonTooltip>
        </div>
      </PromptComposerFrame>
    </div>
  );
};

// Stands in for a microphone with the rise and fall of a spoken sentence.
const simulatedVoice = {
  fftSize: 32,
  getByteTimeDomainData: (samples: Uint8Array) => {
    const seconds = performance.now() / 1000;
    const level =
      0.03 +
      0.16 * Math.abs(Math.sin(seconds * 2.3) * Math.sin(seconds * 7.1 + 1));
    samples.fill(128 + level * 128);
  },
};

export const DictationTile = () => {
  const [state, setState] = useState<ComposerDictationState | null>({
    analyser: simulatedVoice,
    phase: "recording",
  });
  const [text, setText] = useState("");

  useEffect(() => {
    if (state?.phase !== "transcribing") {
      // oxlint-disable-next-line unicorn/no-useless-undefined -- Effects return an optional cleanup.
      return undefined;
    }
    const timer = setTimeout(() => {
      setState(null);
      setText("Friday at ten works for me.");
    }, 1100);
    return () => {
      clearTimeout(timer);
    };
  }, [state]);

  return (
    <PromptComposerFrame className="w-full max-w-72">
      <div className="min-h-14 p-1">
        <Text size="sm" tone={text === "" ? "muted" : "default"}>
          {text === "" ? "Write a reply…" : text}
        </Text>
      </div>
      <div className="flex h-8 items-center justify-end">
        {state === null ? (
          <IconButtonTooltip label="Dictate">
            <Button
              aria-label="Dictate"
              onClick={() => {
                setText("");
                setState({ analyser: simulatedVoice, phase: "recording" });
              }}
              size="icon"
              variant="secondary"
            >
              <Icon aria-hidden icon={Mic01Icon} />
            </Button>
          </IconButtonTooltip>
        ) : (
          <ComposerDictationControl
            onCancel={() => {
              setState(null);
            }}
            onFinish={() => {
              setState({ phase: "transcribing" });
            }}
            state={state}
          />
        )}
      </div>
    </PromptComposerFrame>
  );
};

type ColorStyle = CSSProperties & { "--selected-color"?: string };

export const ColorTile = () => {
  const [color, setColor] = useState("#e8825a");

  return (
    <div className="flex w-full max-w-64 flex-col gap-3">
      <div
        className="q-custom-color-surface flex h-44 flex-wrap place-content-center gap-2 rounded-section p-6"
        style={{ "--selected-color": color } as ColorStyle}
      >
        <Pill customColor={color}>Print</Pill>
        <Pill chrome="outline" customColor={color}>
          Proofs
        </Pill>
        <Pill chrome="soft-dot" customColor={color} shape="round">
          Studio
        </Pill>
        <Pill chrome="dot" customColor={color}>
          Autumn release
        </Pill>
      </div>
      <InlineColorPicker onValueChange={setColor} value={color} />
    </div>
  );
};
