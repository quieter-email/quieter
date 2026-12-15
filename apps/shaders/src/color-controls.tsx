import { Add01Icon, Delete02Icon } from "@hugeicons/core-free-icons";
import { MAX_TINTS } from "@quieter/landing/light-field/settings";
import type { LightFieldColors } from "@quieter/landing/light-field/settings";
import { Button } from "@quieter/ui/button";
import { InlineColorPicker } from "@quieter/ui/color-picker";
import { ColorSwatch } from "@quieter/ui/color-swatch";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { SliderField, SliderInput } from "@quieter/ui/slider";
import { useState } from "react";

import { GradientEditor } from "./gradient-editor";

export const ColorControls = ({
  colors,
  defaultTintAmount,
  onChange,
}: {
  colors: LightFieldColors;
  defaultTintAmount: number;
  onChange: (colors: LightFieldColors) => void;
}) => {
  const { stops, tintAmount, tints } = colors;
  const [target, setTarget] = useState({ index: 3, isTint: false });
  // A removed color or a reset can leave the selection past the end.
  const tint = target.isTint ? tints[target.index] : undefined;
  const stopIndex = Math.min(target.index, stops.length - 1);
  const stop = tint === undefined ? stops[stopIndex] : undefined;

  const removeStop = (index: number) => {
    setTarget({ index: Math.max(0, index - 1), isTint: false });
    onChange({ ...colors, stops: stops.toSpliced(index, 1) });
  };
  const removeSelected = () => {
    if (tint === undefined) {
      removeStop(stopIndex);
      return;
    }
    setTarget({ index: Math.max(0, target.index - 1), isTint: true });
    onChange({ ...colors, tints: tints.toSpliced(target.index, 1) });
  };
  const removeLabel = tint === undefined ? "Remove color" : "Remove tint";

  return (
    <div className="flex flex-col gap-4">
      <GradientEditor
        onChange={(next) => {
          onChange({ ...colors, stops: next });
        }}
        onRemove={removeStop}
        onSelect={(index) => {
          setTarget({ index, isTint: false });
        }}
        selected={tint === undefined ? stopIndex : null}
        stops={stops}
      />
      <InlineColorPicker
        onValueChange={(color) => {
          onChange(
            stop
              ? { ...colors, stops: stops.with(stopIndex, { ...stop, color }) }
              : { ...colors, tints: tints.with(target.index, color) }
          );
        }}
        value={tint ?? stop?.color ?? "#808080"}
      >
        {stop && (
          <span className="flex items-center text-body-sm text-muted-fg">
            <SliderInput
              className="w-8"
              key={stopIndex}
              label="Position in percent"
              max={100}
              min={0}
              onValueChange={(next) => {
                onChange({
                  ...colors,
                  stops: stops.with(stopIndex, { ...stop, at: next / 100 }),
                });
              }}
              step={1}
              value={stop.at * 100}
            />
            %
          </span>
        )}
        <span className="mx-1 flex">
          <IconButtonTooltip label={removeLabel}>
            <Button
              aria-label={removeLabel}
              disabled={tint === undefined && stops.length <= 2}
              onClick={removeSelected}
              size="icon-xs"
              variant="ghost"
            >
              <Icon aria-hidden icon={Delete02Icon} />
            </Button>
          </IconButtonTooltip>
        </span>
      </InlineColorPicker>
      <div className="flex flex-col gap-2">
        <div className="flex h-7 items-center gap-1">
          <span className="flex-1 text-body-sm text-muted-fg">Tints</span>
          {tints.map((color, index) => (
            <Button
              aria-label={`Tint ${index + 1}, ${color}`}
              aria-pressed={tint !== undefined && target.index === index}
              // oxlint-disable-next-line react/no-array-index-key -- Tints have no identity beyond their slot, and colors can repeat.
              key={index}
              onClick={() => {
                setTarget({ index, isTint: true });
              }}
              size="icon-xs"
              variant="ghost"
            >
              <ColorSwatch
                color={color}
                selected={tint !== undefined && target.index === index}
                size="md"
              />
            </Button>
          ))}
          <IconButtonTooltip label="Add tint">
            <Button
              aria-label="Add tint"
              disabled={tints.length >= MAX_TINTS}
              onClick={() => {
                setTarget({ index: tints.length, isTint: true });
                onChange({
                  ...colors,
                  tints: [...tints, tints.at(-1) ?? stop?.color ?? "#6a5cc8"],
                });
              }}
              size="icon-xs"
              variant="ghost"
            >
              <Icon aria-hidden icon={Add01Icon} />
            </Button>
          </IconButtonTooltip>
        </div>
        <SliderField
          defaultValue={defaultTintAmount}
          label="Tint strength"
          max={1}
          min={0}
          onValueChange={(next) => {
            onChange({ ...colors, tintAmount: next });
          }}
          step={0.01}
          value={tintAmount}
        />
      </div>
    </div>
  );
};
