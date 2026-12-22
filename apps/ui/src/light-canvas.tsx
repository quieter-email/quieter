import {
  LightField,
  LightFieldContext,
} from "@quieter/landing/light-field/light-field";
import type {
  LightFieldColors,
  LightFieldSection,
  LightFieldSettings,
} from "@quieter/landing/light-field/settings";
import { useMemo } from "react";

export type LightCanvasProps = {
  colors: LightFieldColors;
  section: LightFieldSection;
  seed: number;
  settings: LightFieldSettings;
};

export const LightCanvas = ({
  colors,
  section,
  seed,
  settings,
}: LightCanvasProps) => {
  const context = useMemo(
    () => ({ colors: { closing: colors, hero: colors }, settings }),
    [colors, settings]
  );
  return (
    <LightFieldContext value={context}>
      <LightField preload section={section} seed={seed} />
    </LightFieldContext>
  );
};
