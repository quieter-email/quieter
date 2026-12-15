import { landingColors } from "@quieter/landing/light-field/settings";
import type {
  LightFieldColors,
  LightFieldSettings,
} from "@quieter/landing/light-field/settings";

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
    ],
    title: "Shape",
  },
  {
    options: [
      { key: "variation", label: "Variation", max: 1, min: 0, step: 0.01 },
      {
        key: "angleVariation",
        label: "Angle range",
        max: 60,
        min: 0,
        step: 1,
      },
    ],
    title: "Randomness",
  },
  {
    options: [{ key: "speed", label: "Speed", max: 10, min: 0, step: 0.1 }],
    title: "Motion",
  },
];

export const palettes: readonly { colors: LightFieldColors; name: string }[] = [
  { colors: landingColors.hero, name: "Blue" },
  { colors: landingColors.closing, name: "Purple" },
  {
    colors: {
      stops: [
        { at: 0, color: "#020308" },
        { at: 0.24, color: "#0e1420" },
        { at: 0.46, color: "#3a455a" },
        { at: 0.74, color: "#97a3b8" },
        { at: 1, color: "#e2eafa" },
      ],
      tintAmount: 0.1,
      tints: ["#4a4f8f"],
    },
    name: "Slate",
  },
  {
    colors: {
      stops: [
        { at: 0, color: "#070304" },
        { at: 0.24, color: "#240a0c" },
        { at: 0.46, color: "#7a1f1c" },
        { at: 0.74, color: "#d9593a" },
        { at: 1, color: "#ffc9a8" },
      ],
      tintAmount: 0.35,
      tints: ["#d93a2a", "#8a3a7a"],
    },
    name: "Ember",
  },
  {
    colors: {
      stops: [
        { at: 0, color: "#020607" },
        { at: 0.24, color: "#08201f" },
        { at: 0.46, color: "#1f5a55" },
        { at: 0.74, color: "#7cc4ae" },
        { at: 1, color: "#e0f7ea" },
      ],
      tintAmount: 0.75,
      tints: ["#2fa58a", "#3f6fd0", "#8a5cc8"],
    },
    name: "Aurora",
  },
  {
    colors: {
      stops: [
        { at: 0, color: "#040404" },
        { at: 0.24, color: "#151515" },
        { at: 0.46, color: "#454545" },
        { at: 0.74, color: "#a3a3a3" },
        { at: 1, color: "#f2f2f2" },
      ],
      tintAmount: 0,
      tints: [],
    },
    name: "Mono",
  },
];

export const wallpaperSizes = [
  { height: 2160, label: "4K, 3840 by 2160", width: 3840 },
  { height: 2880, label: "5K, 5120 by 2880", width: 5120 },
  { height: 2234, label: "MacBook, 3456 by 2234", width: 3456 },
  { height: 1440, label: "Ultrawide, 3440 by 1440", width: 3440 },
  { height: 2868, label: "Phone, 1320 by 2868", width: 1320 },
] as const;
