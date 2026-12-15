import {
  landingColors,
  landingLightField,
} from "@quieter/landing/light-field/settings";
import type {
  LightFieldColors,
  LightFieldSection,
  LightFieldSettings,
} from "@quieter/landing/light-field/settings";

const STORAGE_KEY = "quieter-shader-studio";

export type StudioView = "landing" | "variations" | "wallpaper";

/** The landing page sections, plus colors that only wallpapers use. */
export type ColorSet = LightFieldSection | "wallpaper";

export type StudioState = {
  colors: Record<ColorSet, LightFieldColors>;
  seed: number;
  settings: LightFieldSettings;
};

export const initialState: StudioState = {
  colors: { ...landingColors, wallpaper: landingColors.hero },
  seed: 1,
  settings: landingLightField,
};

export const loadState = (): StudioState => {
  try {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Written by this page only, and merged over defaults.
    const saved = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "null"
    ) as Partial<StudioState> | null;
    return {
      colors: { ...initialState.colors, ...saved?.colors },
      seed: saved?.seed ?? initialState.seed,
      settings: { ...initialState.settings, ...saved?.settings },
    };
  } catch {
    return initialState;
  }
};

export const saveState = (state: StudioState) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Private windows can block storage. The studio still works without it.
  }
};
