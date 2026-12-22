"use client";

import { createContext, use, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

import { createLightFieldRenderer } from "./renderer";
import type { LightFieldRenderer, LightFieldScene } from "./renderer";
import { landingColors, landingLightField } from "./settings";
import type { LightFieldColors, LightFieldSection } from "./settings";

const FRAME_INTERVAL_MS = 1000 / 30;

type LightFieldContextValue = Pick<LightFieldScene, "settings"> & {
  /** Elapsed animation time, shared so an export can match the preview. */
  clock?: RefObject<number>;
  colors: Record<LightFieldSection, LightFieldColors>;
  paused?: boolean;
  /** Fixed composition. Visitors get a new one on every load. */
  seed?: number;
};

/** Lets the shader studio drive the real landing page. */
export const LightFieldContext = createContext<LightFieldContextValue>({
  colors: landingColors,
  settings: landingLightField,
});

export const LightField = ({
  preload = false,
  section,
  seed: fixedSeed,
}: {
  /** Draws the first frame on mount instead of when the canvas comes near the screen. */
  preload?: boolean;
  section: LightFieldSection;
  seed?: number;
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ownClock = useRef(0);
  // oxlint-disable-next-line react/hook-use-state -- Each mount keeps one random composition.
  const [randomSeed] = useState(() => Math.floor(Math.random() * 1_000_000));
  const context = use(LightFieldContext);
  const { clock = ownClock, paused = false, settings } = context;
  const colors = context.colors[section];
  const seed = fixedSeed ?? context.seed ?? randomSeed;
  const latest = useRef({
    clock,
    paused,
    scene: { colors, section, seed, settings },
  });
  const refreshRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    latest.current = {
      clock,
      paused,
      scene: { colors, section, seed, settings },
    };
    refreshRef.current?.();
  }, [clock, colors, paused, section, seed, settings]);

  useEffect((): (() => void) | undefined => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return undefined;
    }
    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    let cancelled = false;
    let started = false;
    let renderer: LightFieldRenderer | null = null;
    let visible = false;
    let raf = 0;
    let lastDrawnAt = 0;
    let drawing = false;
    let stale = false;

    const draw = async () => {
      if (!renderer) {
        return;
      }
      if (drawing) {
        stale = true;
        return;
      }
      drawing = true;
      try {
        // Changes during a frame share the next one, so dragging a control never builds a queue.
        do {
          stale = false;
          // oxlint-disable-next-line no-await-in-loop -- Each frame waits for the one before it.
          await renderer.draw(
            latest.current.scene,
            latest.current.clock.current
          );
          // oxlint-disable-next-line no-unmodified-loop-condition -- Cleanup cancels while a frame is pending.
        } while (stale && !cancelled);
        if (!cancelled) {
          canvas.dataset.ready = "";
        }
      } catch (error) {
        // Losing the GPU leaves the dark panel behind the copy.
        if (import.meta.env.DEV && !cancelled) {
          // oxlint-disable-next-line no-console -- Shader errors are otherwise invisible in the studio.
          console.error(error);
        }
      } finally {
        drawing = false;
      }
    };

    const render = (now: number) => {
      if (!drawing && now - lastDrawnAt >= FRAME_INTERVAL_MS - 2) {
        // A long gap means the loop was stopped, so resume from the same frame.
        const elapsed = Math.min(now - lastDrawnAt, 100) / 1000;
        latest.current.clock.current +=
          elapsed * latest.current.scene.settings.speed;
        lastDrawnAt = now;
        void draw();
      }
      raf = requestAnimationFrame(render);
    };

    const updateLoop = () => {
      cancelAnimationFrame(raf);
      if (
        renderer &&
        visible &&
        !document.hidden &&
        !reducedMotion &&
        !latest.current.paused
      ) {
        raf = requestAnimationFrame(render);
      }
    };

    const refresh = () => {
      if (visible) {
        void draw();
      }
      updateLoop();
    };
    const resize = new ResizeObserver(refresh);

    const start = async () => {
      if (started) {
        return;
      }
      started = true;
      try {
        const next = await createLightFieldRenderer(
          canvas,
          latest.current.scene
        );
        if (cancelled) {
          next.dispose();
          return;
        }
        renderer = next;
        refreshRef.current = refresh;
        resize.observe(canvas);
        document.addEventListener("visibilitychange", updateLoop);
      } catch (error) {
        // Browsers without WebGPU keep the dark panel behind the copy.
        if (import.meta.env.DEV) {
          // oxlint-disable-next-line no-console -- Shader errors are otherwise invisible in the studio.
          console.error(error);
        }
      }
    };

    // Compile slightly before the section scrolls into view.
    const intersection = new IntersectionObserver(
      ([entry]) => {
        visible = entry?.isIntersecting ?? false;
        if (visible) {
          void start();
          void draw();
        }
        updateLoop();
      },
      { rootMargin: "120px 0px" }
    );
    intersection.observe(canvas);
    if (preload) {
      void (async () => {
        await start();
        await draw();
      })();
    }

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      intersection.disconnect();
      resize.disconnect();
      document.removeEventListener("visibilitychange", updateLoop);
      refreshRef.current = null;
      delete canvas.dataset.ready;
      renderer?.dispose();
    };
  }, [preload]);

  return (
    <canvas
      aria-hidden
      className="pointer-events-none absolute inset-0 size-full"
      ref={canvasRef}
    />
  );
};
