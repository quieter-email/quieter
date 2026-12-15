import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
} from "@quieter/ui/slider";

export const SettingSlider = ({
  onValueChange,
  option,
  value,
}: {
  onValueChange: (value: number) => void;
  option: { label: string; max: number; min: number; step: number };
  value: number;
}) => (
  <div className="flex flex-col gap-1">
    <div className="flex justify-between text-body-sm">
      <span className="text-muted-fg">{option.label}</span>
      <span className="tabular-nums">
        {option.step < 1 ? value.toFixed(2) : value}
      </span>
    </div>
    <Slider
      max={option.max}
      min={option.min}
      onValueChange={(next) => {
        onValueChange(typeof next === "number" ? next : value);
      }}
      step={option.step}
      value={value}
    >
      <SliderControl>
        <SliderTrack>
          <SliderIndicator />
        </SliderTrack>
        <SliderThumb aria-label={option.label} />
      </SliderControl>
    </Slider>
  </div>
);
