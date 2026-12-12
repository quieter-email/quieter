"use client";

import { lazy, Suspense } from "react";
import type { ComponentProps } from "react";

const AtmosphericBackground = lazy(
  async () =>
    await import("@quieter/app/components/atmospheric-background").then(
      ({ AtmosphericBackground: Component }) => ({
        default: Component,
      })
    )
);

const CanvasFallback = () => (
  <div aria-hidden className="pointer-events-none absolute inset-0 bg-canvas" />
);

export const HomeAtmosphericBackground = (
  props: ComponentProps<typeof AtmosphericBackground>
) => (
  <Suspense fallback={<CanvasFallback />}>
    <AtmosphericBackground dpr={1} maxFps={30} {...props} />
  </Suspense>
);

const FeatureDitherBackground = lazy(
  async () =>
    await import("./feature-dither-background").then(
      ({ FeatureDitherBackground: Component }) => ({ default: Component })
    )
);

export const HomeFeatureDitherBackground = () => (
  <Suspense fallback={null}>
    <FeatureDitherBackground />
  </Suspense>
);
