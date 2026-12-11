"use client";

/// <reference types="vgpu/client" />

import { useEffect, useRef } from "react";
import { effect, frame, init, surface } from "vgpu";
import type { Effect, Gpu, Surface } from "vgpu";

import ditherShaderSource from "./feature-dither.wgsl";

const CELL_CSS_PX = 3;
/** The folds move slowly, so half the display rate looks identical and halves the GPU work. */
const FRAME_INTERVAL_MS = 1000 / 30;

type DitherRenderer = {
  canvasSurface: Surface;
  ditherEffect: Effect;
  gpu: Gpu;
};

/**
 * Animated silk dither behind the landing page features. The canvas spans the whole
 * section at one texel per dither cell and scales up with nearest-neighbor sampling, so
 * the pattern scrolls with the page and costs less per frame than a viewport-sized canvas.
 */
export const FeatureDitherBackground = () => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect((): (() => void) | undefined => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!(container && canvas)) {
      return undefined;
    }

    const animate = !window.matchMedia("(prefers-reduced-motion: reduce)")
      .matches;
    let cancelled = false;
    let initializing = false;
    let renderer: DitherRenderer | null = null;
    let raf = 0;
    let lastDrawnAt = 0;
    let visible = false;
    let width = 0;
    let height = 0;
    let lastGridWidth = 0;
    let lastGridHeight = 0;
    let lastCell = 0;

    const draw = (now: number) => {
      if (!renderer || width === 0 || height === 0) {
        return;
      }
      // Whole device pixels per cell keep the grid even at fractional zoom levels.
      const dpr = window.devicePixelRatio;
      const cell = Math.max(1, Math.round(CELL_CSS_PX * dpr)) / dpr;
      const gridWidth = Math.ceil(width / cell);
      const gridHeight = Math.ceil(height / cell);
      const { canvasSurface, ditherEffect, gpu } = renderer;
      if (
        gridWidth !== lastGridWidth ||
        gridHeight !== lastGridHeight ||
        cell !== lastCell
      ) {
        canvasSurface.resize([gridWidth, gridHeight]);
        canvas.style.width = `${gridWidth * cell}px`;
        canvas.style.height = `${gridHeight * cell}px`;
        lastGridWidth = gridWidth;
        lastGridHeight = gridHeight;
        lastCell = cell;
      }
      ditherEffect.set({
        params: {
          area: [width, height],
          cell,
          grid: [gridWidth, gridHeight],
          time: now / 1000,
        },
      });
      frame(gpu, (currentFrame) => {
        currentFrame.pass(canvasSurface, ditherEffect);
      });
      lastDrawnAt = now;
    };

    const render = (now: number) => {
      if (now - lastDrawnAt >= FRAME_INTERVAL_MS - 2) {
        draw(now);
      }
      raf = requestAnimationFrame(render);
    };

    const startLoop = () => {
      if (animate && visible && !document.hidden && renderer && raf === 0) {
        raf = requestAnimationFrame(render);
      }
    };

    const stopLoop = () => {
      cancelAnimationFrame(raf);
      raf = 0;
    };

    const handleVisibilityChange = () => {
      if (document.hidden || !visible) {
        stopLoop();
        return;
      }
      startLoop();
    };

    const resizeObserver = new ResizeObserver(() => {
      width = container.clientWidth;
      height = container.clientHeight;
      draw(animate ? performance.now() : 0);
    });

    const initGpu = async () => {
      if (renderer || initializing) {
        return;
      }
      initializing = true;
      let gpu: Gpu | null = null;
      let canvasSurface: Surface | null = null;
      try {
        gpu = await init();
        if (cancelled) {
          gpu.dispose();
          return;
        }
        const nextSurface = surface(gpu, canvas, {
          label: "feature-dither",
          size: [1, 1],
        });
        canvasSurface = nextSurface;
        const ditherEffect = effect(gpu, ditherShaderSource, {
          label: "feature-dither",
          set: { params: { area: [1, 1], cell: 1, grid: [1, 1], time: 0 } },
        });
        let compilation: ReturnType<Effect["compile"]> | undefined;
        frame(gpu, () => {
          compilation = ditherEffect.compile(nextSurface);
        });
        await compilation;
        if (cancelled) {
          nextSurface.dispose();
          gpu.dispose();
          return;
        }
        renderer = { canvasSurface: nextSurface, ditherEffect, gpu };
        width = container.clientWidth;
        height = container.clientHeight;
        draw(animate ? performance.now() : 0);
        resizeObserver.observe(container);
        document.addEventListener("visibilitychange", handleVisibilityChange);
        canvas.dataset.ready = "";
        startLoop();
      } catch {
        // Without WebGPU the page keeps its plain canvas color, like the hero shader.
        canvasSurface?.dispose();
        gpu?.dispose();
      } finally {
        initializing = false;
      }
    };

    const intersectionObserver = new IntersectionObserver(
      ([entry]) => {
        visible = entry?.isIntersecting ?? false;
        if (visible) {
          void initGpu();
          startLoop();
        } else {
          stopLoop();
        }
      },
      { rootMargin: "120px 0px" }
    );
    intersectionObserver.observe(container);

    return () => {
      cancelled = true;
      stopLoop();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      intersectionObserver.disconnect();
      resizeObserver.disconnect();
      delete canvas.dataset.ready;
      renderer?.canvasSurface.dispose();
      renderer?.gpu.dispose();
      renderer = null;
    };
  }, []);

  return (
    <div aria-hidden className="home-dither" ref={containerRef}>
      <canvas ref={canvasRef} />
    </div>
  );
};
