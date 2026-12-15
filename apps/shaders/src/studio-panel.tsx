import { getAppPresenceMotion } from "@quieter/app/features/motion/app-motion";
import { landingLightField } from "@quieter/landing/light-field/settings";
import type { LightFieldSection } from "@quieter/landing/light-field/settings";
import { SliderField } from "@quieter/ui/slider";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@quieter/ui/tabs";
import { m, useReducedMotion } from "motion/react";

import { ColorControls } from "./color-controls";
import { sliderGroups } from "./studio-options";
import { initialState } from "./studio-state";
import type { ColorSet, StudioState } from "./studio-state";

// Follows the open group, so the panel grows and shrinks with it.
const followHeight = (content: HTMLDivElement) => {
  const observer = new ResizeObserver(([entry]) => {
    const height = entry?.borderBoxSize[0]?.blockSize;
    if (height !== undefined && content.parentElement) {
      content.parentElement.style.height = `${height}px`;
    }
  });
  observer.observe(content);
  return () => {
    observer.disconnect();
  };
};

export const StudioPanel = ({
  onChange,
  onSectionChange,
  section,
  state,
}: {
  onChange: (state: StudioState) => void;
  onSectionChange: (section: LightFieldSection) => void;
  section: ColorSet;
  state: StudioState;
}) => {
  const { colors, settings } = state;
  const reducedMotion = useReducedMotion();

  return (
    <m.aside
      {...getAppPresenceMotion({ reducedMotion })}
      aria-label="Shader controls"
      className="z-50 max-h-[45svh] overflow-y-auto overscroll-contain rounded-xl bg-panel shadow-lg md:fixed md:top-4 md:right-4 md:max-h-[calc(100svh-2rem)] md:w-66"
      data-lenis-prevent
    >
      <Tabs defaultValue="Color">
        <div className="grid px-2.5 pt-2.5">
          <TabsList className="justify-between">
            <TabsTab value="Color" variant="plain">
              Color
            </TabsTab>
            {sliderGroups.map(({ title }) => (
              <TabsTab key={title} value={title} variant="plain">
                {title}
              </TabsTab>
            ))}
          </TabsList>
        </div>
        <div className="studio-panel-body">
          <div className="p-4 pt-2" ref={followHeight}>
            <TabsPanel className="mt-0" value="Color">
              {section !== "wallpaper" && (
                <Tabs
                  onValueChange={(next: LightFieldSection) => {
                    onSectionChange(next);
                  }}
                  value={section}
                >
                  <TabsList className="mb-2 -ml-1.5">
                    <TabsTab value="hero" variant="plain">
                      Top
                    </TabsTab>
                    <TabsTab value="closing" variant="plain">
                      Bottom
                    </TabsTab>
                  </TabsList>
                </Tabs>
              )}
              <ColorControls
                colors={colors[section]}
                defaultTintAmount={initialState.colors[section].tintAmount}
                key={section}
                onChange={(next) => {
                  onChange({
                    ...state,
                    colors: { ...colors, [section]: next },
                  });
                }}
              />
            </TabsPanel>
            {sliderGroups.map(({ options, title }) => (
              <TabsPanel className="mt-0" key={title} value={title}>
                <div className="flex flex-col gap-1">
                  {options.map(({ key, ...option }) => (
                    <SliderField
                      {...option}
                      defaultValue={landingLightField[key]}
                      key={key}
                      onValueChange={(value) => {
                        onChange({
                          ...state,
                          settings: { ...settings, [key]: value },
                        });
                      }}
                      value={settings[key]}
                    />
                  ))}
                </div>
              </TabsPanel>
            ))}
          </div>
        </div>
      </Tabs>
    </m.aside>
  );
};
