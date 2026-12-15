"use client";

import { Button } from "@quieter/ui/button";
import { ColorPicker } from "@quieter/ui/color-picker";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
} from "@quieter/ui/slider";
import { Tabs, TabsList, TabsTab } from "@quieter/ui/tabs";
import { toast } from "@quieter/ui/toast";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, RefObject } from "react";

import { HomePage } from "#/features/home/components/home-page";
import {
  LightField,
  LightFieldContext,
} from "#/features/home/light-field/light-field";
import { createLightFieldRenderer } from "#/features/home/light-field/renderer";
import type { LightFieldScene } from "#/features/home/light-field/renderer";
import { landingLightField } from "#/features/home/light-field/settings";
import type { LightFieldSettings } from "#/features/home/light-field/settings";

import {
  colorOptions,
  palettes,
  sliderGroups,
  wallpaperSizes,
} from "./studio-options";
import type { SliderOption } from "./studio-options";

const STORAGE_KEY = "quieter-shader-studio";
const VARIATION_COUNT = 12;

type StudioView = "landing" | "variations" | "wallpaper";

type StudioState = { seed: number; settings: LightFieldSettings };

const initialState: StudioState = { seed: 1, settings: landingLightField };

const loadState = (): StudioState => {
  try {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Written by this page only, and merged over defaults.
    const saved = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "null"
    ) as Partial<StudioState> | null;
    return {
      seed: saved?.seed ?? initialState.seed,
      settings: {
        ...landingLightField,
        ...saved?.settings,
        colors: { ...landingLightField.colors, ...saved?.settings?.colors },
      },
    };
  } catch {
    return initialState;
  }
};

const exportWallpaper = async (
  scene: LightFieldScene,
  time: number,
  size: (typeof wallpaperSizes)[number]
) => {
  const canvas = document.createElement("canvas");
  const renderer = await createLightFieldRenderer(canvas, scene, [
    size.width,
    size.height,
  ]);
  try {
    const drawn = renderer.draw(scene, time);
    // The canvas only holds its pixels until the end of this task.
    // oxlint-disable-next-line promise/avoid-new -- toBlob only offers a callback.
    const image = new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, "image/png");
    });
    await drawn;
    const blob = await image;
    if (!blob) {
      throw new Error("The browser returned no image");
    }
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `quieter-${scene.seed}-${size.width}x${size.height}.png`;
    link.click();
    setTimeout(() => {
      URL.revokeObjectURL(link.href);
    }, 10_000);
  } finally {
    renderer.dispose();
  }
};

const SettingSlider = ({
  onValueChange,
  option,
  value,
}: {
  onValueChange: (value: number) => void;
  option: SliderOption;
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

const StudioControls = ({
  clock,
  onChange,
  onPausedChange,
  onViewChange,
  paused,
  state,
  view,
  wallpaper,
  setWallpaper,
}: {
  clock: RefObject<number>;
  onChange: (state: StudioState) => void;
  onPausedChange: (paused: boolean) => void;
  onViewChange: (view: StudioView) => void;
  paused: boolean;
  setWallpaper: (index: number) => void;
  state: StudioState;
  view: StudioView;
  wallpaper: number;
}) => {
  const [exporting, setExporting] = useState(false);
  const { seed, settings } = state;
  const setSettings = (next: Partial<LightFieldSettings>) => {
    onChange({ seed, settings: { ...settings, ...next } });
  };
  const size = wallpaperSizes[wallpaper] ?? wallpaperSizes[0];

  const handleExport = async () => {
    setExporting(true);
    try {
      await exportWallpaper(
        { anchor: "center", seed, settings: { ...settings, textShade: 0 } },
        clock.current,
        size
      );
    } catch {
      toast.error("Could not export the wallpaper. Try a smaller size.");
    } finally {
      setExporting(false);
    }
  };
  const copySettings = async () => {
    try {
      await navigator.clipboard.writeText(
        JSON.stringify({ seed, settings }, null, 2)
      );
      toast.success("Settings copied.");
    } catch {
      toast.error("Could not copy the settings.");
    }
  };

  return (
    <aside className="fixed inset-y-4 right-4 z-50 flex w-72 flex-col overflow-hidden rounded-xl border border-border bg-panel font-sans text-fg shadow-lg">
      <div className="flex flex-col gap-3 border-b border-border p-4">
        <Tabs
          onValueChange={(next: StudioView) => {
            onViewChange(next);
          }}
          value={view}
        >
          <TabsList>
            <TabsTab value="landing" variant="compact">
              Landing
            </TabsTab>
            <TabsTab value="wallpaper" variant="compact">
              Wallpaper
            </TabsTab>
            <TabsTab value="variations" variant="compact">
              Variations
            </TabsTab>
          </TabsList>
        </Tabs>
        <div className="grid grid-cols-2 gap-2">
          <Button
            onClick={() => {
              onChange({
                seed: Math.floor(Math.random() * 1_000_000),
                settings,
              });
            }}
          >
            Shuffle
          </Button>
          <Button
            onClick={() => {
              onPausedChange(!paused);
            }}
            variant="secondary"
          >
            {paused ? "Play" : "Pause"}
          </Button>
        </div>
        <span className="text-body-sm text-muted-fg tabular-nums">
          Seed {seed}
        </span>
      </div>
      <div
        className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-contain p-4"
        data-lenis-prevent
      >
        <section className="flex flex-col gap-3">
          <h2 className="text-body-sm font-medium">Colors</h2>
          <div className="grid grid-cols-3 gap-2">
            {palettes.map((palette) => (
              <Button
                key={palette.name}
                onClick={() => {
                  setSettings({ colors: palette.colors });
                }}
                size="sm"
                variant="secondary"
              >
                {palette.name}
              </Button>
            ))}
          </div>
          {colorOptions.map(({ key, label }) => (
            <div
              className="flex items-center justify-between text-body-sm"
              key={key}
            >
              <span className="text-muted-fg">{label}</span>
              <div className="flex items-center gap-2">
                <span className="font-mono text-caption">
                  {settings.colors[key]}
                </span>
                <ColorPicker
                  label={`${label} color`}
                  onValueChange={(color) => {
                    setSettings({
                      colors: { ...settings.colors, [key]: color },
                    });
                  }}
                  trigger="swatch"
                  value={settings.colors[key]}
                />
              </div>
            </div>
          ))}
        </section>
        {sliderGroups.map((group) => (
          <section className="flex flex-col gap-3" key={group.title}>
            <h2 className="text-body-sm font-medium">{group.title}</h2>
            {group.options.map((option) => (
              <SettingSlider
                key={option.key}
                onValueChange={(value) => {
                  setSettings({ [option.key]: value });
                }}
                option={option}
                value={settings[option.key]}
              />
            ))}
          </section>
        ))}
      </div>
      <div className="flex flex-col gap-2 border-t border-border p-4">
        {view === "wallpaper" && (
          <>
            <Select
              items={wallpaperSizes.map(({ label }, index) => ({
                label,
                value: index,
              }))}
              onValueChange={(index) => {
                setWallpaper(index ?? 0);
              }}
              value={wallpaper}
            >
              <SelectTrigger aria-label="Wallpaper size" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {wallpaperSizes.map(({ label }, index) => (
                  <SelectItem key={label} value={index}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              disabled={exporting}
              onClick={() => {
                void handleExport();
              }}
            >
              {exporting ? "Exporting" : "Export PNG"}
            </Button>
          </>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Button
            onClick={() => {
              onChange({ seed, settings: landingLightField });
            }}
            variant="destructive"
          >
            Reset
          </Button>
          <Button
            onClick={() => {
              void copySettings();
            }}
            variant="secondary"
          >
            Copy settings
          </Button>
        </div>
      </div>
    </aside>
  );
};

export const ShaderStudio = () => {
  const [state, setState] = useState(loadState);
  const [view, setView] = useState<StudioView>("landing");
  const [paused, setPaused] = useState(false);
  const [wallpaper, setWallpaper] = useState(0);
  const clock = useRef(0);
  const { seed, settings } = state;
  const size = wallpaperSizes[wallpaper] ?? wallpaperSizes[0];

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Private windows can block storage. The studio still works without it.
    }
  }, [state]);

  const landing = useMemo(
    () => ({ paused, seed, settings }),
    [paused, seed, settings]
  );
  // Wallpapers carry no copy, so nothing needs dimming behind it.
  const artwork = useMemo(
    () => ({
      clock,
      paused: paused || view === "variations",
      seed: view === "variations" ? undefined : seed,
      settings: { ...settings, textShade: 0 },
    }),
    [paused, seed, settings, view]
  );

  return (
    <div className="dark min-h-svh bg-black text-fg">
      {view === "landing" && (
        <LightFieldContext value={landing}>
          <HomePage />
        </LightFieldContext>
      )}
      {view === "wallpaper" && (
        <div className="grid h-svh place-items-center p-4 pr-80">
          <LightFieldContext value={artwork}>
            <div
              // oxlint-disable-next-line shadcn/no-arbitrary-values -- Fits any aspect ratio beside the controls.
              className="relative aspect-(--ratio) w-[min(100%,calc((100svh-2rem)*var(--ratio)))] overflow-hidden"
              // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- React types omit custom properties.
              style={{ "--ratio": size.width / size.height } as CSSProperties}
            >
              <LightField />
            </div>
          </LightFieldContext>
        </div>
      )}
      {view === "variations" && (
        <div className="grid grid-cols-3 gap-2 p-4 pr-80">
          <LightFieldContext value={artwork}>
            {Array.from({ length: VARIATION_COUNT }, (_, index) => {
              const variation = seed + index;
              return (
                <Button
                  aria-label={`Use seed ${variation}`}
                  className="relative aspect-video w-full overflow-hidden"
                  key={variation}
                  onClick={() => {
                    setState({ seed: variation, settings });
                    setView("wallpaper");
                  }}
                  size="auto"
                  variant="ghost"
                >
                  <LightField seed={variation} />
                </Button>
              );
            })}
          </LightFieldContext>
        </div>
      )}
      <StudioControls
        clock={clock}
        onChange={setState}
        onPausedChange={setPaused}
        onViewChange={setView}
        paused={paused}
        setWallpaper={setWallpaper}
        state={state}
        view={view}
        wallpaper={wallpaper}
      />
    </div>
  );
};
