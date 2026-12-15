import { Add01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { MailLayoutRegion } from "@quieter/app/features/motion/mail-layout-region";
import { MAX_STOPS, MAX_TINTS } from "@quieter/landing/light-field/settings";
import type { LightFieldColors } from "@quieter/landing/light-field/settings";
import { Button } from "@quieter/ui/button";
import { ColorPicker } from "@quieter/ui/color-picker";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { AnimatePresence } from "motion/react";
import { useState } from "react";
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
const findNewStop = (sorted: LightFieldColors["stops"]) => {
  let widest = {
    gap: 0,
    index: sorted.length,
    stop: { at: 0.5, color: sorted[0]?.color ?? "#808080" },
  };
  for (const [index, stop] of sorted.entries()) {
    const previous = sorted[index - 1];
    if (previous !== undefined && stop.at - previous.at > widest.gap) {
      widest = {
        gap: stop.at - previous.at,
        index,
        stop: {
          at: (previous.at + stop.at) / 2,
          color: mixHex(previous.color, stop.color),
        },
      };
    }
  }
  return widest;
};

/** Colors can repeat, so rows need their own keys. The first keys belong to visible rows, the rest are spare. */
const moveKey = (keys: number[], from: number, to: number) => {
  const key = keys[from];
  return key === undefined
    ? keys
    : keys.toSpliced(from, 1).toSpliced(to, 0, key);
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
  const [stopKeys, setStopKeys] = useState(() =>
    Array.from({ length: MAX_STOPS }, (_, index) => index)
  );
  const [tintKeys, setTintKeys] = useState(() =>
    Array.from({ length: MAX_TINTS }, (_, index) => index)
  );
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
      <div className="-m-1">
        <AnimatePresence initial={false}>
          {stops.map((stop, index) => (
            <MailLayoutRegion key={stopKeys[index]}>
              <div className="flex items-end gap-2 p-1 pb-3">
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
                    setStopKeys(moveKey(stopKeys, index, MAX_STOPS - 1));
                    onChange({ ...colors, stops: stops.toSpliced(index, 1) });
                  }}
                />
              </div>
            </MailLayoutRegion>
          ))}
        </AnimatePresence>
      </div>
      <Button
        disabled={stops.length >= MAX_STOPS}
        onClick={() => {
          const order = [...stops.keys()].toSorted(
            (first, second) =>
              (stops[first]?.at ?? 0) - (stops[second]?.at ?? 0)
          );
          const sorted = order.flatMap((index) => stops[index] ?? []);
          const added = findNewStop(sorted);
          setStopKeys(
            moveKey(
              [
                ...order.flatMap((index) => stopKeys[index] ?? []),
                ...stopKeys.slice(stops.length),
              ],
              stops.length,
              added.index
            )
          );
          onChange({
            ...colors,
            stops: sorted.toSpliced(added.index, 0, added.stop),
          });
        }}
        size="sm"
        variant="secondary"
      >
        <Icon aria-hidden icon={Add01Icon} />
        Add gradient color
      </Button>
      <h3 className="pt-3 text-body-sm font-medium">Tints</h3>
      <div className="-m-1">
        <AnimatePresence initial={false}>
          {tints.map((tint, index) => (
            <MailLayoutRegion key={tintKeys[index]}>
              <div className="flex items-center gap-2 p-1 pb-2">
                <ColorPicker
                  label={`Tint ${index + 1}`}
                  onValueChange={(color) => {
                    onChange({ ...colors, tints: tints.with(index, color) });
                  }}
                  trigger="swatch"
                  value={tint}
                />
                <span className="min-w-0 flex-1 text-body-sm text-muted-fg">
                  {tint}
                </span>
                <RemoveButton
                  label={`Remove tint ${index + 1}`}
                  onClick={() => {
                    setTintKeys(moveKey(tintKeys, index, MAX_TINTS - 1));
                    onChange({ ...colors, tints: tints.toSpliced(index, 1) });
                  }}
                />
              </div>
            </MailLayoutRegion>
          ))}
        </AnimatePresence>
      </div>
      <Button
        disabled={tints.length >= MAX_TINTS}
        onClick={() => {
          onChange({
            ...colors,
            tints: [...tints, tints.at(-1) ?? "#6a5cc8"],
          });
        }}
        size="sm"
        variant="secondary"
      >
        <Icon aria-hidden icon={Add01Icon} />
        Add tint
      </Button>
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
