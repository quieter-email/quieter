"use client";

import { lazy, Suspense } from "react";
import type { ComponentProps } from "react";

const LightField = lazy(
  async () =>
    await import("../light-field/light-field").then(
      ({ LightField: Component }) => ({ default: Component })
    )
);

export const HomeLightField = (props: ComponentProps<typeof LightField>) => (
  <Suspense fallback={null}>
    <LightField {...props} />
  </Suspense>
);
