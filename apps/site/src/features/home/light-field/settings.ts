export type LightFieldColors = {
  accent: string;
  base: string;
  bright: string;
  deep: string;
  mid: string;
  peak: string;
};

export type LightFieldSettings = {
  accentAmount: number;
  angle: number;
  angleVariation: number;
  bend: number;
  brightness: number;
  colors: LightFieldColors;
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

export const landingLightField: LightFieldSettings = {
  accentAmount: 0.15,
  angle: 20,
  angleVariation: 14,
  bend: 0.22,
  brightness: 0.92,
  colors: {
    accent: "#4a4f8f",
    base: "#020308",
    bright: "#97a3b8",
    deep: "#0e1420",
    mid: "#3a455a",
    peak: "#e2eafa",
  },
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
