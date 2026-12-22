import { LabsIcon, ShuffleIcon } from "@hugeicons/core-free-icons";
import {
  LightField,
  LightFieldContext,
} from "@quieter/landing/light-field/light-field";
import {
  landingColors,
  landingLightField,
} from "@quieter/landing/light-field/settings";
import type {
  LightFieldColors,
  LightFieldSettings,
} from "@quieter/landing/light-field/settings";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { popupSurfaceClassName } from "@quieter/ui/popup-surface";
import { SliderField } from "@quieter/ui/slider";
import { useMemo, useState } from "react";
import type { ComponentProps, CSSProperties } from "react";

const sunset: LightFieldColors = {
  stops: [
    { at: 0, color: "#080307" },
    { at: 0.24, color: "#28101f" },
    { at: 0.46, color: "#7a3548" },
    { at: 0.74, color: "#f0a07a" },
    { at: 1, color: "#ffe9d2" },
  ],
  tintAmount: 0.35,
  tints: ["#e8825a", "#a25cc4"],
};

const palettes = [
  { colors: landingColors.closing, label: "Dusk" },
  { colors: landingColors.hero, label: "Morning" },
  { colors: sunset, label: "Sunset" },
];

type SwatchStyle = CSSProperties & { "--swatch"?: string };
type LightStyle = CSSProperties & { "--light"?: string };

const swatchStyle = ({ stops }: LightFieldColors) =>
  `linear-gradient(135deg, ${stops
    .slice(1)
    .map(({ color }) => color)
    .join(", ")})`;

// Shows until the shader draws, and stays where WebGPU is missing.
const stillLight = ({ stops }: LightFieldColors) =>
  `radial-gradient(70% 60% at 85% 35%, ${stops
    .toReversed()
    .slice(1)
    .map(({ color }) => color)
    .join(", ")})`;

const Light = ({
  colors,
  section,
  seed,
  settings = landingLightField,
}: {
  colors: LightFieldColors;
  settings?: LightFieldSettings;
} & ComponentProps<typeof LightField>) => {
  const context = useMemo(
    () => ({ colors: { closing: colors, hero: colors }, settings }),
    [colors, settings]
  );
  return (
    <div
      className="absolute inset-0 bg-(image:--light) [&>canvas]:opacity-0 [&>canvas]:transition-opacity [&>canvas]:duration-1000 motion-reduce:[&>canvas]:transition-none [&>canvas[data-ready]]:opacity-100"
      style={{ "--light": stillLight(colors) } as LightStyle}
    >
      <LightFieldContext value={context}>
        <LightField section={section} seed={seed} />
      </LightFieldContext>
    </div>
  );
};

// Nothing here needs a dark center to stay readable.
const openLight = { ...landingLightField, textShade: 0 };

export const CommandsLight = () => (
  <Light colors={sunset} section="closing" seed={7} settings={openLight} />
);

export const HeadlineTile = () => (
  <>
    <Light colors={landingColors.hero} section="hero" seed={11} />
    <p className="dark relative px-6 text-center text-fg" data-light="headline">
      <span className="block">
        <span className="text-muted-fg">The full</span> email{" "}
        <span className="text-muted-fg">stack</span>
      </span>{" "}
      <span className="block">for your every need</span>
    </p>
  </>
);

export const LightFieldTile = () => {
  const [colors, setColors] = useState(landingColors.closing);
  const [seed, setSeed] = useState(7);
  const [settings, setSettings] = useState(openLight);

  return (
    <>
      <Light
        colors={colors}
        section="closing"
        seed={seed}
        settings={settings}
      />
      <div
        className={cn(
          popupSurfaceClassName,
          "absolute inset-x-3 bottom-3 mx-auto flex max-w-lg flex-col gap-2 rounded-section p-2.5"
        )}
      >
        <div className="flex items-center gap-2.5 ps-1">
          {palettes.map(({ colors: palette, label }) => (
            <IconButtonTooltip key={label} label={label}>
              <button
                aria-label={label}
                aria-pressed={palette === colors}
                className="size-5 cursor-pointer rounded-full bg-(image:--swatch) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-pressed:outline-2 aria-pressed:outline-offset-2 aria-pressed:outline-fg"
                onClick={() => {
                  setColors(palette);
                }}
                style={{ "--swatch": swatchStyle(palette) } as SwatchStyle}
                type="button"
              />
            </IconButtonTooltip>
          ))}
          <div className="ms-auto flex gap-1">
            <IconButtonTooltip label="Shuffle">
              <Button
                aria-label="Shuffle"
                onClick={() => {
                  setSeed(Math.floor(Math.random() * 1_000_000));
                }}
                size="icon-sm"
                variant="ghost"
              >
                <Icon aria-hidden icon={ShuffleIcon} />
              </Button>
            </IconButtonTooltip>
            <IconButtonTooltip label="Shader lab">
              <Button
                aria-label="Shader lab"
                nativeButton={false}
                // oxlint-disable-next-line jsx-a11y/control-has-associated-label -- The shared Button gives the anchor its label.
                render={<a href="https://shaders.quieter.email" />}
                // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The shared Button renders an anchor through its render slot.
                role="link"
                size="icon-sm"
                variant="ghost"
              >
                <Icon aria-hidden icon={LabsIcon} />
              </Button>
            </IconButtonTooltip>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          <SliderField
            defaultValue={landingLightField.ribbons}
            label="Ribbons"
            max={6}
            min={1}
            onValueChange={(ribbons) => {
              setSettings((current) => ({ ...current, ribbons }));
            }}
            step={1}
            value={settings.ribbons}
          />
          <SliderField
            defaultValue={landingLightField.width}
            label="Softness"
            max={0.9}
            min={0.15}
            onValueChange={(width) => {
              setSettings((current) => ({ ...current, width }));
            }}
            step={0.01}
            value={settings.width}
          />
          <SliderField
            defaultValue={landingLightField.warp}
            label="Warp"
            max={0.5}
            min={0}
            onValueChange={(warp) => {
              setSettings((current) => ({ ...current, warp }));
            }}
            step={0.01}
            value={settings.warp}
          />
        </div>
      </div>
    </>
  );
};
