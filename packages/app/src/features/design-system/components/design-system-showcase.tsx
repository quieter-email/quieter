"use client";

import { Button } from "@quieter/ui/button";
import { useColorMode } from "@quieter/ui/color-mode";
import { Text } from "@quieter/ui/text";
import { ThemePicker } from "@quieter/ui/theme-picker";
import type { ReactNode } from "react";

import { CATALOG_INDEX } from "../domain/showcase-catalog";
import type { CatalogSectionId } from "../domain/showcase-catalog";
import { PublicCatalog } from "./public-catalog";
import {
  ButtonsShowcase,
  KeyboardShortcutsShowcase,
  PillsShowcase,
} from "./sections/actions-sections";
import {
  CompositionChartShowcase,
  ScheduleShowcase,
  UsageSummaryShowcase,
} from "./sections/data-sections";
import {
  IconsShowcase,
  SurfaceCompositionShowcase,
  SurfacesShowcase,
  TypographyShowcase,
} from "./sections/foundations-sections";
import {
  ChoiceControlsShowcase,
  ComposerFieldsShowcase,
  PickersShowcase,
  TextFieldsShowcase,
} from "./sections/inputs-sections";
import {
  EmptyStateShowcase,
  MobileHeaderShowcase,
  SettingsLayoutsShowcase,
  WorkspaceDockShowcase,
} from "./sections/layouts-sections";
import {
  MailListRowsShowcase,
  ReminderStackShowcase,
  SenderAvatarsShowcase,
} from "./sections/mail-sections";
import {
  CommandMenuShowcase,
  MenusShowcase,
  TabsAndToolbarsShowcase,
} from "./sections/navigation-sections";
import {
  DialogsShowcase,
  DisclosuresShowcase,
  MotionShowcase,
  PopoversShowcase,
  ToastsShowcase,
} from "./sections/overlays-sections";
import { ShowcaseSection } from "./showcase-section";
import { ThreadRailShowcase } from "./thread-rail-showcase";

export const DesignSystemShowcase = ({
  publicCatalog = false,
}: {
  publicCatalog?: boolean;
}) => {
  const { colorMode, setColorMode } = useColorMode();

  const sections: Record<CatalogSectionId, ReactNode> = {
    buttons: <ButtonsShowcase publicCatalog={publicCatalog} />,
    "choice-controls": <ChoiceControlsShowcase />,
    "command-menu": <CommandMenuShowcase />,
    "composer-fields": <ComposerFieldsShowcase />,
    "composition-chart": <CompositionChartShowcase />,
    dialogs: <DialogsShowcase />,
    disclosures: <DisclosuresShowcase />,
    "empty-state": <EmptyStateShowcase />,
    icons: <IconsShowcase />,
    "keyboard-shortcuts": <KeyboardShortcutsShowcase />,
    "mail-list-rows": <MailListRowsShowcase />,
    menus: <MenusShowcase />,
    "mobile-header": <MobileHeaderShowcase />,
    motion: <MotionShowcase />,
    pickers: <PickersShowcase />,
    pills: <PillsShowcase />,
    popovers: <PopoversShowcase />,
    "reminder-stack": <ReminderStackShowcase />,
    schedule: <ScheduleShowcase />,
    "sender-avatars": <SenderAvatarsShowcase />,
    "settings-layouts": <SettingsLayoutsShowcase />,
    "surface-composition": <SurfaceCompositionShowcase />,
    surfaces: <SurfacesShowcase />,
    "tabs-and-toolbars": <TabsAndToolbarsShowcase />,
    "text-fields": <TextFieldsShowcase />,
    "thread-navigator": <ThreadRailShowcase />,
    toasts: <ToastsShowcase />,
    typography: <TypographyShowcase />,
    "usage-summary": <UsageSummaryShowcase />,
    "workspace-dock": <WorkspaceDockShowcase />,
  };

  if (publicCatalog) {
    return <PublicCatalog sections={sections} />;
  }

  return (
    <main className="@container min-h-dvh text-fg">
      <div className="mx-auto w-full max-w-4xl px-6 py-10">
        <header>
          <Text as="h1" size="title" truncate weight="medium">
            Design system
          </Text>
          <p className="mt-2 max-w-prose text-body-sm text-muted-fg">
            Every control the product composes from. If a view needs something
            that is not here, extend a shared component rather than building one
            locally.
          </p>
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
