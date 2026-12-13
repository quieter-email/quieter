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

export const HomeAtmosphericBackground = (
  props: ComponentProps<typeof AtmosphericBackground>
) => (
  <Suspense fallback={null}>
    <AtmosphericBackground dpr={1} maxFps={30} vignette={false} {...props} />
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
