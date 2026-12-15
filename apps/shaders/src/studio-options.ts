import type { LightFieldSettings } from "@quieter/landing/light-field/settings";

export type SliderOption = {
  key: keyof LightFieldSettings;
  label: string;
  max: number;
  min: number;
  step: number;
};

export const sliderGroups: readonly {
  options: readonly SliderOption[];
  title: string;
}[] = [
  {
    options: [
      { key: "grain", label: "Amount", max: 0.8, min: 0, step: 0.01 },
      {
        key: "grainShadows",
        label: "In shadows",
        max: 0.9,
        min: 0,
        step: 0.01,
      },
      { key: "grainSize", label: "Size", max: 4, min: 1, step: 1 },
    ],
    title: "Grain",
  },
  {
    options: [
      {
        key: "brightness",
        label: "Brightness",
        max: 2.5,
        min: 0.3,
        step: 0.01,
      },
      { key: "contrast", label: "Contrast", max: 3, min: 0.5, step: 0.01 },
      { key: "glow", label: "Ambient glow", max: 0.5, min: 0, step: 0.01 },
      {
        key: "textShade",
        label: "Dim behind copy",
        max: 1,
        min: 0,
        step: 0.01,
      },
    ],
    title: "Light",
  },
  {
    options: [
      { key: "ribbons", label: "Ribbons", max: 6, min: 1, step: 1 },
      { key: "width", label: "Softness", max: 0.9, min: 0.15, step: 0.01 },
      { key: "swell", label: "Swell", max: 0.8, min: 0, step: 0.01 },
      { key: "spacing", label: "Spacing", max: 1.4, min: 0.1, step: 0.01 },
      { key: "pinch", label: "Fan", max: 1, min: 0, step: 0.01 },
      { key: "bend", label: "Bend", max: 0.7, min: 0, step: 0.01 },
      { key: "warp", label: "Warp", max: 0.5, min: 0, step: 0.01 },
      { key: "angle", label: "Angle", max: 90, min: 0, step: 1 },
      { key: "variation", label: "Variation", max: 1, min: 0, step: 0.01 },
      {
        key: "angleVariation",
        label: "Angle range",
        max: 60,
        min: 0,
        step: 1,
      },
    ],
    title: "Shape",
  },
  {
    options: [{ key: "speed", label: "Speed", max: 10, min: 0, step: 0.1 }],
    title: "Motion",
  },
];

export const wallpaperSizes = [
  { height: 2160, label: "4K, 3840 by 2160", width: 3840 },
  { height: 2880, label: "5K, 5120 by 2880", width: 5120 },
  { height: 2234, label: "MacBook, 3456 by 2234", width: 3456 },
  { height: 1440, label: "Ultrawide, 3440 by 1440", width: 3440 },
  { height: 2868, label: "Phone, 1320 by 2868", width: 1320 },
] as const;
