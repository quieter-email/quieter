"use client";

import type { ReactNode } from "react";

import type { CatalogSectionId } from "../domain/showcase-catalog";
import {
  ButtonsShowcase,
  KeyboardShortcutsShowcase,
  PillsShowcase,
} from "./sections/actions-sections";
import {
  ActivityChartShowcase,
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
import { ThreadRailShowcase } from "./thread-rail-showcase";

export const createCatalogSections = (
  publicCatalog: boolean
): Record<CatalogSectionId, ReactNode> => ({
  "activity-chart": <ActivityChartShowcase />,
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
});
