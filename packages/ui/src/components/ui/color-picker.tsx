"use client";

import { Slider as SliderPrimitive } from "@base-ui/react/slider";
import { Add01Icon, ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { useState } from "react";
import type { ReactNode } from "react";
import { HexColorInput, HsvColorPicker } from "react-colorful";
import type { HsvColor } from "react-colorful";

import { cn } from "../../lib/cn";
import { ActionFooter } from "./action-footer";
import { Button } from "./button";
import { ColorSwatch } from "./color-swatch";
import { Icon } from "./icon";
import { IconButtonTooltip } from "./icon-button-tooltip";
import { inputVariants } from "./input";
import { InputAddon, InputGroup } from "./input-group";
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "./popover";

type ColorPickerPreset = {
  color: string;
  label: string;
  value: string;
};

type PickerColor = {
  hex: string;
  hsv: HsvColor;
  input: string;
  value: string;
};

// Theme colors are CSS values such as `var(--q-blue)` in OKLCH, so resolve
// them where the popup renders and read back the sRGB pixel the theme shows.
const resolveHex = (color: string) => {
  if (/^#[\da-f]{6}$/iu.test(color)) {
    return color.toLowerCase();
  }
  const context = document.createElement("canvas").getContext("2d");
  if (!context) {
    return "#888888";
  }
  const property = /^var\((?<property>--[\w-]+)\)$/u.exec(color)?.groups
    ?.property;
  context.fillStyle = property
    ? getComputedStyle(document.body).getPropertyValue(property)
    : color;
  context.fillRect(0, 0, 1, 1);
  const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
  return `#${[red, green, blue].map((channel) => (channel ?? 0).toString(16).padStart(2, "0")).join("")}`;
};

const hexToHsv = (hex: string, fallbackHue: number): HsvColor => {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map(
    (start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255
  );
  const max = Math.max(red, green, blue);
  const delta = max - Math.min(red, green, blue);
  let hue = fallbackHue;
  if (delta > 0) {
    if (max === red) {
      hue = 60 * (((green - blue) / delta + 6) % 6);
    } else if (max === green) {
      hue = 60 * ((blue - red) / delta + 2);
    } else {
      hue = 60 * ((red - green) / delta + 4);
    }
  }
  return {
    h: hue,
    s: max === 0 ? 0 : (delta / max) * 100,
    v: max * 100,
  };
};

const hsvToHex = ({ h, s, v }: HsvColor) => {
  const saturation = s / 100;
  const value = v / 100;
  return `#${[5, 3, 1]
    .map((offset) => {
      const position = (offset + h / 60) % 6;
      const channel =
        value -
        value * saturation * Math.max(0, Math.min(position, 4 - position, 1));
      return Math.round(channel * 255)
        .toString(16)
        .padStart(2, "0");
    })
    .join("")}`;
};

const readPickerColor = (value: string, fallbackHue: number) => {
  const hex = resolveHex(value);
  return { hex, hsv: hexToHsv(hex, fallbackHue), input: hex, value };
};

const useColorField = (
  value: string,
  onValueChange: (color: string) => void
) => {
  const [color, setColor] = useState<PickerColor>(() =>
    readPickerColor(value, 0)
  );
  if (value !== color.value) {
    setColor(readPickerColor(value, color.hsv.h));
  }

  const changeColor = (hex: string, hsv: HsvColor, input = hex) => {
    if (hex === color.hex) {
      setColor({ ...color, hsv, input });
      return;
    }
    setColor({ hex, hsv, input, value: hex });
    onValueChange(hex);
  };

  return {
    changeHsv: (hsv: HsvColor) => {
      changeColor(hsvToHex(hsv), hsv);
    },
    color,
    input: (
      <HexColorInput
        aria-label="Hex color"
        className={cn(inputVariants({ chrome: "attached" }))}
        color={color.input}
        onBlur={() => {
          if (color.input !== color.hex) {
            setColor({ ...color, input: color.hex });
          }
        }}
        onChange={(next) => {
          const hex =
            next.length === 4
              ? `#${next
                  .slice(1)
                  .split("")
                  .map((digit) => `${digit}${digit}`)
                  .join("")}`
              : next.toLowerCase();
          changeColor(hex, hexToHsv(hex, color.hsv.h), next);
        }}
        prefixed
        spellCheck={false}
      />
    ),
  };
};

/** An always-open picker for editors where color is the main control. */
export const InlineColorPicker = ({
  children,
  onValueChange,
  value,
}: {
  /** Controls that share the hex field's row. */
  children?: ReactNode;
  onValueChange: (color: string) => void;
  value: string;
}) => {
  const { changeHsv, color, input } = useColorField(value, onValueChange);
  return (
    <div className="flex flex-col gap-3">
      <div className="h-40">
        <HsvColorPicker
          className="q-color-picker q-color-picker-inline"
          color={color.hsv}
          onChange={changeHsv}
        />
      </div>
      <InputGroup>
        {input}
        {children}
      </InputGroup>
    </div>
  );
};

const ColorField = ({
  onValueChange,
  swatchShape,
  value,
}: {
  onValueChange: (color: string) => void;
  swatchShape: "circle" | "square";
  value: string;
}) => {
  const { changeHsv, color, input } = useColorField(value, onValueChange);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <ColorSwatch color={color.hex} shape={swatchShape} size="lg" />
        <InputGroup className="min-w-0 flex-1">
          <InputAddon aria-hidden className="ms-2.5 shrink-0">
            HEX
          </InputAddon>
          {input}
        </InputGroup>
      </div>
      <div className="flex h-32 gap-3">
        <HsvColorPicker
          className="q-color-picker min-w-0 flex-1"
          color={color.hsv}
          onChange={changeHsv}
        />
        {/* react-colorful only draws a horizontal hue bar, so the vertical
            rail is a slider with red at the top, inverted from its value. */}
        <SliderPrimitive.Root
          className="flex h-full touch-none"
          max={360}
          min={0}
          onValueChange={(railValue) => {
            changeHsv({ ...color.hsv, h: 360 - railValue });
          }}
          orientation="vertical"
          thumbAlignment="edge"
          value={360 - Math.round(color.hsv.h)}
        >
          <SliderPrimitive.Control className="relative h-full w-2.5">
            <SliderPrimitive.Track className="q-color-picker-hue relative h-full w-full rounded-full">
              <SliderPrimitive.Thumb
                className="q-color-picker-thumb focus-field h-2 w-3.5 rounded-full"
                getAriaLabel={() => "Hue"}
                getAriaValueText={(_formatted, railValue) =>
                  `${360 - railValue} degrees`
                }
              />
            </SliderPrimitive.Track>
          </SliderPrimitive.Control>
        </SliderPrimitive.Root>
      </div>
      <ActionFooter>
        <PopoverClose render={<Button size="sm" />}>Done</PopoverClose>
      </ActionFooter>
    </div>
  );
};

export const ColorPicker = ({
  disabled = false,
  label,
  onOpenChange,
  onValueChange,
  open,
  presets,
  swatchShape = "square",
  trigger = "default",
  value,
}: {
  disabled?: boolean;
  label: string;
  onOpenChange?: (open: boolean, outsidePress: boolean) => void;
  onValueChange: (color: string) => void;
  open?: boolean;
  presets?: readonly ColorPickerPreset[];
  swatchShape?: "circle" | "square";
  trigger?: "default" | "swatch";
  value: string;
}) => {
  const [showCustom, setShowCustom] = useState(false);
  const hasPresets = (presets?.length ?? 0) > 0;
  const showField = !hasPresets || showCustom;
  const isCustomValue =
    hasPresets && !(presets ?? []).some((preset) => preset.color === value);

  const pickerTrigger = (
    <PopoverTrigger
      aria-label={label}
      className={
        trigger === "swatch"
          ? "relative inline-flex size-5 shrink-0 items-center justify-center rounded-sm before:absolute before:-inset-1 hover:bg-accent focus-visible:bg-accent focus-visible:outline-hidden disabled:pointer-events-none data-popup-open:bg-accent"
          : undefined
      }
      disabled={disabled}
      render={
        trigger === "default" ? (
          <Button size="sm" type="button" variant="outline" />
        ) : undefined
      }
    >
      <ColorSwatch color={value} shape={swatchShape} />
      {trigger === "default" ? (
        <Icon aria-hidden icon={ArrowDown01Icon} />
      ) : null}
    </PopoverTrigger>
  );

  return (
    <Popover
      onOpenChange={(isOpen, details) => {
        onOpenChange?.(isOpen, details.reason === "outside-press");
        if (isOpen) {
          setShowCustom(false);
        }
      }}
      open={open}
    >
      {trigger === "swatch" ? (
        <IconButtonTooltip label={label}>{pickerTrigger}</IconButtonTooltip>
      ) : (
        pickerTrigger
      )}
      <PopoverContent
        align="start"
        className={showField ? "w-64" : undefined}
        size={showField ? "sm" : "compact"}
      >
        <PopoverTitle className="sr-only">{label}</PopoverTitle>
        <div
          className={cn("flex flex-col gap-2", {
            // Five 28px swatch buttons and their gaps.
            "w-37": !showField,
            "w-full": showField,
          })}
          inert={disabled}
        >
          {hasPresets ? (
            <div className="grid grid-cols-5 gap-0.5">
              {presets?.map((preset) => (
                <IconButtonTooltip key={preset.value} label={preset.label}>
                  <Button
                    aria-label={preset.label}
                    aria-pressed={preset.color === value}
                    disabled={disabled}
                    onClick={() => {
                      onValueChange(preset.value);
                    }}
                    size="icon-sm"
                    variant="ghost"
                  >
                    <ColorSwatch
                      color={preset.color}
                      selected={preset.color === value}
                      shape={swatchShape}
                      size="lg"
                    />
                  </Button>
                </IconButtonTooltip>
              ))}
              <IconButtonTooltip label="Custom color">
                <Button
                  aria-expanded={showCustom}
                  aria-label="Custom color"
                  aria-pressed={isCustomValue}
                  onClick={() => {
                    setShowCustom((shown) => !shown);
                  }}
                  size="icon-sm"
                  variant="ghost"
                >
                  {isCustomValue ? (
                    <ColorSwatch
                      color={value}
                      selected
                      shape={swatchShape}
                      size="lg"
                    />
                  ) : (
                    <Icon aria-hidden icon={Add01Icon} />
                  )}
                </Button>
              </IconButtonTooltip>
            </div>
          ) : null}
          {showField ? (
            <ColorField
              onValueChange={onValueChange}
              swatchShape={swatchShape}
              value={value}
            />
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
};
