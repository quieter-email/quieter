import { HomePage } from "@quieter/landing/components/home-page";
import {
  LightField,
  LightFieldContext,
} from "@quieter/landing/light-field/light-field";
import { createLightFieldRenderer } from "@quieter/landing/light-field/renderer";
import type { LightFieldScene } from "@quieter/landing/light-field/renderer";
import type { LightFieldSection } from "@quieter/landing/light-field/settings";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { toast } from "@quieter/ui/toast";
import { AnimatePresence } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";

import { StudioDock } from "./studio-dock";
import { wallpaperSizes } from "./studio-options";
import { StudioPanel } from "./studio-panel";
import { initialState, loadState, saveState } from "./studio-state";
import type { StudioView } from "./studio-state";

const VARIATION_COUNT = 12;

// A constant element, so tuning only updates the light fields and never the page around them.
// The page is a preview here, so its form and links stay out of reach.
const landingPreview = (
  <div inert>
    <HomePage />
  </div>
);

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

export const ShaderStudio = () => {
  const [state, setState] = useState(loadState);
  const [view, setView] = useState<StudioView>("wallpaper");
  const [section, setSection] = useState<LightFieldSection>("hero");
  const [paused, setPaused] = useState(false);
  const [wallpaper, setWallpaper] = useState(0);
  const [panelOpen, setPanelOpen] = useState(true);
  const [exporting, setExporting] = useState(false);
  const clock = useRef(0);
  const { colors, seed, settings } = state;
  const size = wallpaperSizes[wallpaper] ?? wallpaperSizes[0];

  useEffect(() => {
    const timeout = setTimeout(() => {
      saveState(state);
    }, 200);
    return () => {
      clearTimeout(timeout);
    };
  }, [state]);

  const landing = useMemo(
    () => ({ colors, paused, seed, settings }),
    [colors, paused, seed, settings]
  );
  // Wallpapers carry no copy, so nothing needs dimming behind it.
  const artwork = useMemo(
    () => ({
      clock,
      colors: { closing: colors.wallpaper, hero: colors.wallpaper },
      paused: paused || view === "variations",
      seed: view === "variations" ? undefined : seed,
      settings: { ...settings, textShade: 0 },
    }),
    [colors.wallpaper, paused, seed, settings, view]
  );

  if (!("gpu" in navigator)) {
    return (
      <main className="grid min-h-svh place-items-center bg-black p-6 text-center text-body text-fg">
        This browser can’t draw the shaders. Try the latest Chrome, Edge, Safari
        or Firefox.
      </main>
    );
  }

  const handleExport = async () => {
    setExporting(true);
    try {
      await exportWallpaper(
        {
          colors: colors.wallpaper,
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
  const artworkClassName = cn(
    "studio-artwork fixed inset-x-0 top-0 bottom-1/2 p-4 md:bottom-0",
    {
      "md:pb-20": view === "variations",
      "md:pb-30": view === "wallpaper" && panelOpen,
      "md:pr-74": panelOpen,
    }
  );

  return (
    <div className="dark min-h-svh bg-black font-sans text-fg">
      {view === "wallpaper" && (
        <div className={artworkClassName}>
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
        <div
          className={cn(
            artworkClassName,
            "grid grid-cols-3 content-start gap-2 overflow-y-auto"
          )}
        >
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
      {view === "landing" && (
        <LightFieldContext value={landing}>{landingPreview}</LightFieldContext>
      )}
      <div className="fixed inset-x-1 bottom-1 z-50 flex flex-col gap-1 md:contents">
        <AnimatePresence initial={false}>
          {panelOpen && (
            <StudioPanel
              key="panel"
              onChange={setState}
              onSectionChange={(next) => {
                setSection(next);
                document
                  .querySelector(
                    next === "hero" ? ".home-hero" : ".home-closing"
                  )
                  ?.scrollIntoView({
                    block: next === "hero" ? "start" : "center",
                  });
              }}
              section={view === "landing" ? section : "wallpaper"}
              state={state}
            />
          )}
        </AnimatePresence>
        <StudioDock
          exporting={exporting}
          onCopy={() => {
            void copySettings();
          }}
          onExport={() => {
            void handleExport();
          }}
          onPanelOpenChange={setPanelOpen}
          onPausedChange={setPaused}
          onReset={() => {
            setState({ ...initialState, seed });
            toast("Settings reset.", {
              action: {
                label: "Undo",
                onClick: () => {
                  setState(state);
                },
              },
            });
          }}
          onShuffle={() => {
            setState({ ...state, seed: Math.floor(Math.random() * 1_000_000) });
          }}
          onViewChange={setView}
          onWallpaperChange={setWallpaper}
          panelOpen={panelOpen}
          paused={paused}
          view={view}
          wallpaper={wallpaper}
        />
      </div>
    </div>
  );
};
