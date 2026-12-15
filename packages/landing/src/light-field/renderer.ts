/// <reference types="vgpu/client" />

import { effect, frame, init, surface } from "vgpu";
import type { Effect } from "vgpu";

import shaderSource from "./light-field.wgsl";
import { composeLightField, MAX_STOPS, MAX_TINTS } from "./settings";
import type {
  LightFieldColors,
  LightFieldSection,
  LightFieldSettings,
} from "./settings";

export type LightFieldScene = {
  colors: LightFieldColors;
  section: LightFieldSection;
  seed: number;
  settings: LightFieldSettings;
};

const toRgb = (hex: string) =>
  [1, 3, 5].map(
    (start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255
  );

const createParams = (
  { colors, section, seed, settings }: LightFieldScene,
  time: number,
  resolution: readonly [number, number]
) => {
  const composition = composeLightField(seed, settings);
  const stops = colors.stops
    .toSorted((first, second) => first.at - second.at)
    .map(({ at, color }) => [...toRgb(color), at]);
  const tints = colors.tints.map((tint) => [...toRgb(tint), 0]);
  const [bendPhase, crossPhase, risePhase, rollPhase] = composition.phase;
  return {
    axis: composition.axis,
    bend: settings.bend,
    brightness: settings.brightness,
    contrast: settings.contrast,
    count: settings.ribbons,
    // Keeps the hero light between the navigation and the inbox at any aspect ratio.
    focusY: section === "hero" ? [0.35, 0.53] : [0.5, 0.5],
    glow: settings.glow,
    grain: settings.grain,
    grainShadows: settings.grainShadows,
    grainSize: settings.grainSize,
    mirror: composition.mirror,
    phase: [
      bendPhase + time * 0.05,
      crossPhase - time * 0.07,
      risePhase + time * 0.06,
      rollPhase - time * 0.04,
    ],
    pinch: settings.pinch,
    resolution,
    ribbonPhases: composition.ribbonPhases.map(
      ([ripple, swell, tint, unused], index) => {
        const direction = index % 2 === 0 ? 1 : -1;
        return [
          ripple + time * 0.08 * direction,
          swell - time * 0.06 * direction,
          tint,
          unused,
        ];
      }
    ),
    ribbons: composition.ribbons,
    stopCount: stops.length,
    stops: Array.from(
      { length: MAX_STOPS },
      (_, index) => stops[index] ?? [0, 0, 0, 1]
    ),
    swell: settings.swell,
    textShade: settings.textShade,
    tintAmount: tints.length === 0 ? 0 : colors.tintAmount,
    tintCount: tints.length,
    tints: Array.from(
      { length: MAX_TINTS },
      (_, index) => tints[index] ?? [0, 0, 0, 0]
    ),
    warp: settings.warp,
  };
};

/** Follows the canvas layout unless given a fixed pixel size. */
export const createLightFieldRenderer = async (
  canvas: HTMLCanvasElement,
  scene: LightFieldScene,
  size?: readonly [number, number]
) => {
  const gpu = await init({ powerPreference: "high-performance" });
  try {
    const target = surface(gpu, canvas, {
      alphaMode: "opaque",
      clearColor: [0, 0, 0, 1],
      dpr: [1, 2],
      label: "light-field",
      size,
    });
    const field = effect(gpu, shaderSource, {
      label: "light-field",
      set: { params: createParams(scene, 0, target.size) },
    });
    let compilation: ReturnType<Effect["compile"]> | undefined;
    frame(gpu, () => {
      compilation = field.compile(target);
    });
    await compilation;
    return {
      dispose: () => {
        target.dispose();
        gpu.dispose();
      },
      draw: async (nextScene: LightFieldScene, time: number) => {
        await frame(gpu, (currentFrame) => {
          // The surface updates its size at frame start, before this callback.
          field.set({ params: createParams(nextScene, time, target.size) });
          currentFrame.pass(target, field);
        }).done;
      },
    };
  } catch (error) {
    gpu.dispose();
    throw error;
  }
};

export type LightFieldRenderer = Awaited<
  ReturnType<typeof createLightFieldRenderer>
>;
