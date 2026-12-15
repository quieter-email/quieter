import { MailLayoutRegion } from "@quieter/app/features/motion/mail-layout-region";
import { HomePage } from "@quieter/landing/components/home-page";
import {
  LightField,
  LightFieldContext,
} from "@quieter/landing/light-field/light-field";
import { createLightFieldRenderer } from "@quieter/landing/light-field/renderer";
import type { LightFieldScene } from "@quieter/landing/light-field/renderer";
import {
  landingColors,
  landingLightField,
} from "@quieter/landing/light-field/settings";
import type {
  LightFieldColors,
  LightFieldSection,
  LightFieldSettings,
} from "@quieter/landing/light-field/settings";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { Tabs, TabsList, TabsTab } from "@quieter/ui/tabs";
import { toast } from "@quieter/ui/toast";
import { AnimatePresence } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, RefObject } from "react";

import { ColorControls } from "./color-controls";
import { SettingSlider } from "./setting-slider";
import { sliderGroups, wallpaperSizes } from "./studio-options";

const STORAGE_KEY = "quieter-shader-studio";
const VARIATION_COUNT = 12;

type StudioView = "landing" | "variations" | "wallpaper";

type StudioState = {
  colors: Record<LightFieldSection, LightFieldColors>;
  seed: number;
  settings: LightFieldSettings;
};

const initialState: StudioState = {
  colors: landingColors,
  seed: 1,
  settings: landingLightField,
};

const loadState = (): StudioState => {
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

const StudioControls = ({
  clock,
  onChange,
  onPausedChange,
  onSectionChange,
  onViewChange,
  paused,
  section,
  state,
  view,
  wallpaper,
  setWallpaper,
}: {
  clock: RefObject<number>;
  onChange: (state: StudioState) => void;
  onPausedChange: (paused: boolean) => void;
  onSectionChange: (section: LightFieldSection) => void;
  onViewChange: (view: StudioView) => void;
  paused: boolean;
  section: LightFieldSection;
  setWallpaper: (index: number) => void;
  state: StudioState;
  view: StudioView;
  wallpaper: number;
}) => {
  const [exporting, setExporting] = useState(false);
  const { colors, seed, settings } = state;
  const setSettings = (next: Partial<LightFieldSettings>) => {
    onChange({ ...state, settings: { ...settings, ...next } });
  };
  const size = wallpaperSizes[wallpaper] ?? wallpaperSizes[0];

  const handleExport = async () => {
    setExporting(true);
    try {
      await exportWallpaper(
        {
          colors: colors[section],
          section: "closing",
          seed,
          settings: { ...settings, textShade: 0 },
        },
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
      await navigator.clipboard.writeText(JSON.stringify(state, null, 2));
      toast.success("Settings copied.");
    } catch {
      toast.error("Could not copy the settings.");
    }
  };

  return (
    <aside className="fixed inset-x-2 bottom-2 z-50 flex h-1/2 flex-col overflow-hidden rounded-xl border border-border bg-panel font-sans text-fg shadow-lg md:inset-x-auto md:inset-y-4 md:right-4 md:h-auto md:w-72">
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
                ...state,
                seed: Math.floor(Math.random() * 1_000_000),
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
          <Tabs
            onValueChange={(next: LightFieldSection) => {
              onSectionChange(next);
            }}
            value={section}
          >
            <TabsList>
              <TabsTab value="hero" variant="compact">
                Top
              </TabsTab>
              <TabsTab value="closing" variant="compact">
                Bottom
              </TabsTab>
            </TabsList>
          </Tabs>
          <ColorControls
            colors={colors[section]}
            onChange={(next) => {
              onChange({ ...state, colors: { ...colors, [section]: next } });
            }}
          />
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
      <div className="border-t border-border p-3">
        <AnimatePresence initial={false}>
          {view === "wallpaper" && (
            <MailLayoutRegion key="size">
              <div className="p-1">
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
              </div>
            </MailLayoutRegion>
          )}
        </AnimatePresence>
        <div className="p-1">
          <ActionFooter>
            <Button
              onClick={() => {
                void copySettings();
              }}
              variant="secondary"
            >
              Copy settings
            </Button>
            <Button
              onClick={() => {
                onChange({ ...initialState, seed });
              }}
              variant="destructive"
            >
              Reset
            </Button>
          </ActionFooter>
        </div>
        <AnimatePresence initial={false}>
          {view === "wallpaper" && (
            <MailLayoutRegion key="export">
              <div className="p-1">
                <ActionFooter>
                  <Button
                    disabled={exporting}
                    onClick={() => {
                      void handleExport();
                    }}
                  >
                    {exporting ? "Exporting" : "Export PNG"}
                  </Button>
                </ActionFooter>
              </div>
            </MailLayoutRegion>
          )}
        </AnimatePresence>
      </div>
    </aside>
  );
};

export const ShaderStudio = () => {
  const [state, setState] = useState(loadState);
  const [view, setView] = useState<StudioView>("landing");
  const [section, setSection] = useState<LightFieldSection>("hero");
  const [paused, setPaused] = useState(false);
  const [wallpaper, setWallpaper] = useState(0);
  const clock = useRef(0);
  const { colors, seed, settings } = state;
  const size = wallpaperSizes[wallpaper] ?? wallpaperSizes[0];

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Private windows can block storage. The studio still works without it.
    }
  }, [state]);

  const landing = useMemo(
    () => ({ colors, paused, seed, settings }),
    [colors, paused, seed, settings]
  );
  // Wallpapers carry no copy, so nothing needs dimming behind it.
  const artwork = useMemo(
    () => ({
      clock,
      colors: { closing: colors[section], hero: colors[section] },
      paused: paused || view === "variations",
      seed: view === "variations" ? undefined : seed,
      settings: { ...settings, textShade: 0 },
    }),
    [colors, paused, section, seed, settings, view]
  );

  if (!("gpu" in navigator)) {
    return (
      <main className="grid min-h-svh place-items-center bg-black p-6 text-center text-body text-fg">
        This browser can’t draw the shaders. Try the latest Chrome, Edge, Safari
        or Firefox.
      </main>
    );
  }

  return (
    <div className="dark min-h-svh bg-black text-fg">
      {view === "landing" && (
        <LightFieldContext value={landing}>
          {/* The page is a preview here, so its form and links stay out of reach. */}
          <div inert>
            <HomePage />
          </div>
        </LightFieldContext>
      )}
      {view === "wallpaper" && (
        <div className="fixed inset-x-0 top-0 bottom-1/2 p-4 md:bottom-0 md:pr-80">
          <LightFieldContext value={artwork}>
            <div className="@container-size grid size-full place-items-center">
              <div
                // oxlint-disable-next-line shadcn/no-arbitrary-values -- Fits any aspect ratio beside the controls.
                className="relative aspect-(--ratio) w-[min(100cqw,calc(100cqh*var(--ratio)))] overflow-hidden"
                // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- React types omit custom properties.
                style={{ "--ratio": size.width / size.height } as CSSProperties}
              >
                <LightField section="closing" />
              </div>
            </div>
          </LightFieldContext>
        </div>
      )}
      {view === "variations" && (
        <div className="fixed inset-x-0 top-0 bottom-1/2 grid grid-cols-3 content-start gap-2 overflow-y-auto p-4 md:bottom-0 md:pr-80">
          <LightFieldContext value={artwork}>
            {Array.from({ length: VARIATION_COUNT }, (_, index) => {
              const variation = seed + index;
              return (
                <div className="relative aspect-video" key={variation}>
                  <Button
                    aria-label={`Use seed ${variation}`}
                    className="absolute inset-0 overflow-hidden"
                    onClick={() => {
                      setState({ ...state, seed: variation });
                      setView("wallpaper");
                    }}
                    size="auto"
                    variant="ghost"
                  >
                    <LightField section="closing" seed={variation} />
                  </Button>
                </div>
              );
            })}
          </LightFieldContext>
        </div>
      )}
      <StudioControls
        clock={clock}
        onChange={setState}
        onPausedChange={setPaused}
        onSectionChange={(next) => {
          setSection(next);
          document
            .querySelector(next === "hero" ? ".home-hero" : ".home-closing")
            ?.scrollIntoView({ block: next === "hero" ? "start" : "center" });
        }}
        onViewChange={setView}
        paused={paused}
        section={section}
        setWallpaper={setWallpaper}
        state={state}
        view={view}
        wallpaper={wallpaper}
      />
    </div>
  );
};
