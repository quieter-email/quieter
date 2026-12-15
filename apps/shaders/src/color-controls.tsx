import { Add01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { MAX_STOPS, MAX_TINTS } from "@quieter/landing/light-field/settings";
import type { LightFieldColors } from "@quieter/landing/light-field/settings";
import { Button } from "@quieter/ui/button";
import { ColorPicker } from "@quieter/ui/color-picker";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import type { CSSProperties } from "react";

import { SettingSlider } from "./setting-slider";
import { palettes } from "./studio-options";

const positionOption = { label: "Position", max: 1, min: 0, step: 0.01 };
const tintOption = { label: "Tint amount", max: 1, min: 0, step: 0.01 };

const mixHex = (first: string, second: string) =>
  `#${[1, 3, 5]
    .map((start) =>
      Math.round(
        (Number.parseInt(first.slice(start, start + 2), 16) +
          Number.parseInt(second.slice(start, start + 2), 16)) /
          2
      )
        .toString(16)
        .padStart(2, "0")
    )
    .join("")}`;

/** Fills the widest gap with the color already there, so adding changes nothing yet. */
const addStop = (stops: LightFieldColors["stops"]) => {
  const sorted = stops.toSorted((first, second) => first.at - second.at);
  let widest = { at: 0.5, color: sorted[0]?.color ?? "#808080", gap: 0 };
  let [previous] = sorted;
  for (const stop of sorted) {
    if (previous !== undefined && stop.at - previous.at > widest.gap) {
      widest = {
        at: (previous.at + stop.at) / 2,
        color: mixHex(previous.color, stop.color),
        gap: stop.at - previous.at,
      };
    }
    previous = stop;
  }
  return [...sorted, { at: widest.at, color: widest.color }].toSorted(
    (first, second) => first.at - second.at
  );
};

const RemoveButton = ({
  disabled = false,
  label,
  onClick,
}: {
  disabled?: boolean;
  label: string;
  onClick: () => void;
}) => (
  <IconButtonTooltip label={label}>
    <Button
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      size="icon-xs"
      variant="ghost"
    >
      <Icon aria-hidden icon={Cancel01Icon} />
    </Button>
  </IconButtonTooltip>
);

export const ColorControls = ({
  colors,
  onChange,
}: {
  colors: LightFieldColors;
  onChange: (colors: LightFieldColors) => void;
}) => {
  const { stops, tintAmount, tints } = colors;
  const gradient = stops
    .toSorted((first, second) => first.at - second.at)
    .map(({ at, color }) => `${color} ${at * 100}%`)
    .join(", ");

  return (
    <>
      <div className="grid grid-cols-3 gap-2">
        {palettes.map((palette) => (
          <Button
            key={palette.name}
            onClick={() => {
              onChange(palette.colors);
            }}
            size="sm"
            variant="secondary"
          >
            {palette.name}
          </Button>
        ))}
      </div>
      <div
        aria-hidden
        className="h-6 rounded-md bg-(image:--gradient)"
        style={
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- React types omit custom properties.
          {
            "--gradient": `linear-gradient(to right, ${gradient})`,
          } as CSSProperties
        }
      />
      {stops.map((stop, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- Stops have no identity beyond their slot, and colors can repeat.
        <div className="flex items-end gap-2" key={index}>
          <ColorPicker
            label={`Gradient color ${index + 1}`}
            onValueChange={(color) => {
              onChange({
                ...colors,
                stops: stops.with(index, { ...stop, color }),
              });
            }}
            trigger="swatch"
            value={stop.color}
          />
          <div className="min-w-0 flex-1">
            <SettingSlider
              onValueChange={(at) => {
                onChange({
                  ...colors,
                  stops: stops.with(index, { ...stop, at }),
                });
              }}
              option={{ ...positionOption, label: stop.color }}
              value={stop.at}
            />
          </div>
          <RemoveButton
            disabled={stops.length <= 2}
            label={`Remove gradient color ${index + 1}`}
            onClick={() => {
              onChange({ ...colors, stops: stops.toSpliced(index, 1) });
            }}
          />
        </div>
      ))}
      <Button
        disabled={stops.length >= MAX_STOPS}
        onClick={() => {
          onChange({ ...colors, stops: addStop(stops) });
        }}
        size="sm"
        variant="secondary"
      >
        <Icon aria-hidden icon={Add01Icon} />
        Add gradient color
      </Button>
      <h3 className="pt-3 text-body-sm font-medium">Tints</h3>
      <div className="flex flex-wrap items-center gap-3">
        {tints.map((tint, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- Tints have no identity beyond their slot, and colors can repeat.
          <div className="flex items-center gap-1" key={index}>
            <ColorPicker
              label={`Tint ${index + 1}`}
              onValueChange={(color) => {
                onChange({ ...colors, tints: tints.with(index, color) });
              }}
              trigger="swatch"
              value={tint}
            />
            <RemoveButton
              label={`Remove tint ${index + 1}`}
              onClick={() => {
                onChange({ ...colors, tints: tints.toSpliced(index, 1) });
              }}
            />
          </div>
        ))}
        {tints.length < MAX_TINTS && (
          <IconButtonTooltip label="Add tint">
            <Button
              aria-label="Add tint"
              onClick={() => {
                onChange({
                  ...colors,
                  tints: [...tints, tints.at(-1) ?? "#6a5cc8"],
                });
              }}
              size="icon-xs"
              variant="secondary"
            >
              <Icon aria-hidden icon={Add01Icon} />
            </Button>
          </IconButtonTooltip>
        )}
      </div>
      <SettingSlider
        onValueChange={(next) => {
          onChange({ ...colors, tintAmount: next });
        }}
        option={tintOption}
        value={tintAmount}
      />
    </>
  );
};
