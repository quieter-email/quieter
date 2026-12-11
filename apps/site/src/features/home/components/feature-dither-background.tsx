"use client";

/// <reference types="vgpu/client" />

import { useEffect, useRef } from "react";
import { effect, frame, init, surface } from "vgpu";
import type { Effect, Gpu, Surface } from "vgpu";

import ditherShaderSource from "./feature-dither.wgsl";

const CELL_CSS_PX = 3;

type DitherRenderer = {
  canvasSurface: Surface;
  ditherEffect: Effect;
  gpu: Gpu;
};

export const FeatureDitherBackground = () => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect((): (() => void) | undefined => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!(container && canvas)) {
      return undefined;
    }

    let cancelled = false;
    let renderer: DitherRenderer | null = null;

    const resizeObserver = new ResizeObserver(() => {
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (!renderer || width === 0 || height === 0) {
        return;
      }
      // Whole device pixels per cell keep the grid even at fractional zoom levels.
      const dpr = window.devicePixelRatio;
      const cell = Math.max(1, Math.round(CELL_CSS_PX * dpr)) / dpr;
      const gridWidth = Math.ceil(width / cell);
      const gridHeight = Math.ceil(height / cell);
      const { canvasSurface, ditherEffect, gpu } = renderer;
      canvasSurface.resize([gridWidth, gridHeight]);
      canvas.style.width = `${gridWidth * cell}px`;
      canvas.style.height = `${gridHeight * cell}px`;
      ditherEffect.set({
        params: {
          area: [width, height],
          cell,
          grid: [gridWidth, gridHeight],
        },
      });
      frame(gpu, (currentFrame) => {
        currentFrame.pass(canvasSurface, ditherEffect);
      });
      canvas.dataset.ready = "";
    });

    const initGpu = async () => {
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
          set: { params: { area: [1, 1], cell: 1, grid: [1, 1] } },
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
        resizeObserver.observe(container);
      } catch {
        canvasSurface?.dispose();
        gpu?.dispose();
      }
    };

    const intersectionObserver = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          intersectionObserver.disconnect();
          void initGpu();
        }
      },
      { rootMargin: "120px 0px" }
    );
    intersectionObserver.observe(container);

    return () => {
      cancelled = true;
      intersectionObserver.disconnect();
      resizeObserver.disconnect();
      delete canvas.dataset.ready;
      renderer?.canvasSurface.dispose();
      renderer?.gpu.dispose();
    };
  }, []);

  return (
    <div aria-hidden className="home-dither" ref={containerRef}>
      <canvas ref={canvasRef} />
    </div>
  );
};
