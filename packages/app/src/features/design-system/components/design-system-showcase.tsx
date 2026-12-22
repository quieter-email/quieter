"use client";

import { Button } from "@quieter/ui/button";
import { useColorMode } from "@quieter/ui/color-mode";
import { Text } from "@quieter/ui/text";
import { ThemePicker } from "@quieter/ui/theme-picker";

import { CATALOG_INDEX } from "../domain/showcase-catalog";
import { createCatalogSections } from "./catalog-sections";
import { ShowcaseSection } from "./showcase-section";

const sections = createCatalogSections(false);

export const DesignSystemShowcase = () => {
  const { colorMode, setColorMode } = useColorMode();

  return (
    <main className="@container min-h-dvh text-fg">
      <div className="mx-auto w-full max-w-4xl px-6 py-10">
        <header>
          <Text as="h1" size="title" truncate weight="medium">
            Design system
          </Text>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button
              onClick={() => {
                setColorMode(colorMode === "dark" ? "light" : "dark");
              }}
              variant="secondary"
            >
              {colorMode === "dark" ? "Switch to light" : "Switch to dark"}
            </Button>
            <ThemePicker />
          </div>
        </header>
        {CATALOG_INDEX.map((group) => (
          <section
            aria-labelledby={`${group.id}-title`}
            className="mt-14"
            id={group.id}
            key={group.id}
          >
            <Text
              as="h2"
              className="mb-4"
              id={`${group.id}-title`}
              size="caption"
              tone="muted"
              weight="medium"
            >
              {group.title}
            </Text>
            <div className="space-y-8">
              {group.sections.map((section) => (
                <ShowcaseSection
                  heading="h3"
                  key={section.id}
                  section={section}
                >
                  {sections[section.id]}
                </ShowcaseSection>
              ))}
            </div>
          </section>
        ))}
      </div>
    </main>
  );
};
