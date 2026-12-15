/** The landing page has one light field at the top and one before the footer. */
export type LightFieldSection = "closing" | "hero";

export type LightFieldColors = {
  /** Colors from darkness to the brightest light, placed between 0 and 1. */
  stops: readonly { at: number; color: string }[];
  tintAmount: number;
  /** Ribbons take these hues in turn and blend where they meet. */
  tints: readonly string[];
};

export type LightFieldSettings = {
  angle: number;
  angleVariation: number;
  bend: number;
  brightness: number;
  contrast: number;
  glow: number;
  grain: number;
  /** How far grain carries into the dark, where light fades out. */
  grainShadows: number;
  /** In device pixels. */
  grainSize: number;
  pinch: number;
  ribbons: number;
  spacing: number;
  speed: number;
  swell: number;
  textShade: number;
  variation: number;
  warp: number;
  width: number;
};

export const MAX_RIBBONS = 6;
export const MAX_STOPS = 8;
export const MAX_TINTS = 6;

export const landingColors: Record<LightFieldSection, LightFieldColors> = {
  closing: {
    stops: [
      { at: 0, color: "#040309" },
      { at: 0.24, color: "#141026" },
      { at: 0.46, color: "#443c66" },
      { at: 0.74, color: "#a397c6" },
      { at: 1, color: "#ece6fb" },
    ],
    tintAmount: 0.35,
    tints: ["#7b5cc4", "#5a63b8"],
  },
  hero: {
    stops: [
      { at: 0, color: "#02040a" },
      { at: 0.24, color: "#0a1728" },
      { at: 0.46, color: "#2c4a6b" },
      { at: 0.74, color: "#86a9ca" },
      { at: 1, color: "#dcecfb" },
    ],
    tintAmount: 0.3,
    tints: ["#3f7fc4", "#4b6fd0"],
  },
};

export const landingLightField: LightFieldSettings = {
  angle: 20,
  angleVariation: 14,
  bend: 0.22,
  brightness: 0.92,
  contrast: 1.6,
  glow: 0.05,
  grain: 0.24,
  grainShadows: 0.57,
  grainSize: 1,
  pinch: 0.45,
  ribbons: 3,
  spacing: 0.8,
  speed: 1,
  swell: 0.4,
  textShade: 0.55,
  variation: 0.5,
  warp: 0.12,
  width: 0.42,
};

type Vec4 = [number, number, number, number];

export type LightFieldComposition = {
  axis: [number, number];
  mirror: 1 | -1;
  phase: Vec4;
  ribbonPhases: Vec4[];
  ribbons: Vec4[];
};

const randomFrom = (seed: number) => {
  let step = 0;
  return () => {
    step += 1;
    const value = Math.sin(seed * 12.9898 + step * 78.233) * 43_758.5453;
    return value - Math.floor(value);
  };
};

/**
 * Random inside a composition that holds for every seed: ribbons keep their own lane,
 * neighbours light up on opposite sides of the copy, and one ribbon leads.
 */
export const composeLightField = (
  seed: number,
  settings: LightFieldSettings
): LightFieldComposition => {
  const random = randomFrom(seed);
  const vary = (amount: number) =>
    (random() * 2 - 1) * amount * settings.variation;
  const angle =
    ((settings.angle + (random() * 2 - 1) * settings.angleVariation) *
      Math.PI) /
    180;
  const mirror = random() < 0.5 ? -1 : 1;
  const firstSide = random() < 0.5 ? -1 : 1;
  const count = settings.ribbons;
  const lead = Math.floor(count / 2 - random());
  const turn = () => random() * Math.PI * 2;
  const phase: Vec4 = [turn(), turn(), turn(), turn()];

  const ribbons: Vec4[] = [];
  const ribbonPhases: Vec4[] = [];
  for (let index = 0; index < MAX_RIBBONS; index += 1) {
    const lane = index - (count - 1) / 2;
    const side = index % 2 === 0 ? firstSide : -firstSide;
    ribbons.push([
      (lane + vary(0.5)) * settings.spacing,
      settings.width * (1 + vary(0.8)),
      index === lead ? 1 : 0.6 + vary(0.35),
      // The lead stays near an edge so its highlight clears the copy.
      side * (index === lead ? 0.85 + vary(0.2) : 0.65 + vary(0.4)),
    ]);
    ribbonPhases.push([turn(), turn(), random(), 0]);
  }
  return {
    axis: [Math.cos(angle), Math.sin(angle)],
    mirror,
    phase,
    ribbonPhases,
    ribbons,
  };
};
