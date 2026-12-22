"use client";

import { SidebarNavItem } from "@quieter/app/features/navigation/components/sidebar-nav-item";
import { cn } from "@quieter/ui/cn";
import type { CSSProperties, ReactNode } from "react";

import { CATALOG_SECTIONS } from "../domain/showcase-catalog";
import type { CatalogSectionId } from "../domain/showcase-catalog";
import { CatalogLink } from "./catalog-link";
import { CatalogShell } from "./catalog-shell";
import { ActivityChartShowcase } from "./sections/data-sections";
import { ReminderStackShowcase } from "./sections/mail-sections";
import { CommandMenuShowcase } from "./sections/navigation-sections";
import {
  ButtonsTile,
  DialogTile,
  MenuTile,
  NotificationsTile,
  ShortcutsTile,
  ToolbarTile,
} from "./showcase/action-tiles";
import { HeroTile } from "./showcase/hero-tile";
import {
  AssistantTile,
  CalendarTile,
  ColorTile,
  DictationTile,
  SettingsTile,
  ThemesTile,
} from "./showcase/input-tiles";
import { InboxTile, LabelsTile, ScheduleTile } from "./showcase/mail-tiles";
import {
  BillingTile,
  EmptyReaderTile,
  InboxZeroTile,
  MailboxesTile,
} from "./showcase/product-tiles";
import { ThreadRailExample } from "./thread-rail-showcase";

import "./showcase/showcase.css";

type Tile = {
  /** Replaces the panel color behind the content. */
  backdrop?: ReactNode;
  /** Fills the tile edge to edge instead of centering inside its padding. */
  bleed?: boolean;
  content: ReactNode;
  id: string;
  label: string;
  span?: keyof typeof spans;
  /** A soft backdrop for components that float over content in the app. */
  wash?: boolean;
};

type TileStyle = CSSProperties & { "--tile-index"?: number };

const spans = {
  finale: "h-128 @2xl:col-span-2 @2xl:row-span-2 @2xl:h-auto @5xl:col-span-4",
  large: "@2xl:col-span-2 @2xl:row-span-2",
  schedule: "h-128 @2xl:col-span-2 @2xl:row-span-2 @2xl:h-auto @5xl:col-span-3",
  tall: "@2xl:row-span-2",
  wide: "@2xl:col-span-2",
} as const;

/** The site supplies these, because the landing package builds on this one. */
export type LightTiles = Record<
  "commands" | "headline" | "playground",
  ReactNode
>;

const createTiles = (light: LightTiles): Tile[] => [
  {
    bleed: true,
    content: <HeroTile />,
    id: "hero",
    label: "quieter ui",
    span: "wide",
  },
  { content: <ButtonsTile />, id: "buttons", label: "Buttons" },
  {
    content: <MenuTile />,
    id: "menu",
    label: "Menu",
    span: "tall",
    wash: true,
  },
  {
    bleed: true,
    content: <InboxTile />,
    id: "inbox",
    label: "Inbox",
    span: "large",
  },
  { content: <ThemesTile />, id: "themes", label: "Themes" },
  {
    // Cleared reminders leave room behind, so the stack keeps its place.
    content: (
      <div className="flex h-33 w-full justify-center">
        <ReminderStackShowcase defaultPinned />
      </div>
    ),
    id: "reminders",
    label: "Reminders",
  },
  { content: <SettingsTile />, id: "settings", label: "Settings" },
  {
    content: <CalendarTile />,
    id: "calendar",
    label: "Calendar",
    span: "tall",
  },
  {
    content: <AssistantTile />,
    id: "assistant",
    label: "Assistant",
    span: "wide",
  },
  {
    bleed: true,
    content: light.headline,
    id: "headline",
    label: "Landing headline",
    span: "wide",
  },
  {
    content: <NotificationsTile />,
    id: "notifications",
    label: "Notifications",
    wash: true,
  },
  { content: <DictationTile />, id: "dictation", label: "Dictation" },
  { content: <ToolbarTile />, id: "toolbar", label: "Toolbar" },
  { content: <ColorTile />, id: "color", label: "Color", span: "tall" },
  {
    backdrop: light.commands,
    content: (
      <div className="relative w-full max-w-md">
        <CommandMenuShowcase />
      </div>
    ),
    id: "commands",
    label: "Commands",
    span: "large",
  },
  { content: <LabelsTile />, id: "labels", label: "Labels" },
  {
    bleed: true,
    content: <BillingTile />,
    id: "billing",
    label: "Billing",
    span: "large",
  },
  {
    content: <MailboxesTile />,
    id: "mailboxes",
    label: "Mailboxes",
    span: "tall",
    wash: true,
  },
  { content: <InboxZeroTile />, id: "inbox-zero", label: "Inbox zero" },
  { content: <EmptyReaderTile />, id: "empty-reader", label: "Empty reader" },
  {
    content: <ThreadRailExample example="mail" />,
    id: "thread",
    label: "Thread",
    span: "wide",
  },
  {
    content: (
      <div className="w-full max-w-xl">
        <ActivityChartShowcase />
      </div>
    ),
    id: "activity",
    label: "Activity",
    span: "wide",
  },
  {
    bleed: true,
    content: <ScheduleTile />,
    id: "schedule",
    label: "Schedule",
    span: "schedule",
  },
  { content: <ShortcutsTile />, id: "shortcuts", label: "Shortcuts" },
  { content: <DialogTile />, id: "dialog", label: "Dialog", wash: true },
  {
    bleed: true,
    content: light.playground,
    id: "light-field",
    label: "Light field",
    span: "finale",
  },
];

const highlights: readonly CatalogSectionId[] = [
  "buttons",
  "mail-list-rows",
  "menus",
  "command-menu",
  "composer-fields",
  "pickers",
  "choice-controls",
  "pills",
  "keyboard-shortcuts",
  "tabs-and-toolbars",
  "dialogs",
  "toasts",
  "reminder-stack",
  "thread-navigator",
  "schedule",
  "activity-chart",
  "usage-summary",
  "empty-state",
  "settings-layouts",
];

export const UiShowcase = ({ light }: { light: LightTiles }) => (
  <CatalogShell
    renderNavigation={(close) => (
      <nav
        aria-label="Components"
        className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-4 pb-6"
      >
        {highlights.map((id) => (
          <SidebarNavItem
            key={id}
            nativeButton={false}
            onClick={close}
            render={<CatalogLink href={`/components#${id}`} />}
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The shared Button renders a link through its render slot.
            role="link"
          >
            {CATALOG_SECTIONS.find((section) => section.id === id)?.title}
          </SidebarNavItem>
        ))}
      </nav>
    )}
    page="showcase"
  >
    <div data-showcase="page" className="absolute inset-0 overflow-y-auto">
      <div className="@container p-2 lg:ps-0">
        <div className="grid grid-flow-dense gap-2 @2xl:auto-rows-(--showcase-row) @2xl:grid-cols-2 @5xl:grid-cols-4">
          {createTiles(light).map(
            (
              {
                backdrop,
                bleed = false,
                content,
                id,
                label,
                span,
                wash = false,
              },
              index
            ) => (
              <section
                aria-label={label}
                className={cn(
                  "@container relative flex min-h-(--showcase-row) min-w-0 items-center justify-center overflow-hidden rounded-panel border border-fg/5 bg-panel shadow-workspace",
                  { "p-5": !bleed },
                  span === undefined ? undefined : spans[span]
                )}
                data-showcase={wash ? "tile wash" : "tile"}
                key={id}
                style={{ "--tile-index": index } as TileStyle}
              >
                {backdrop}
                {content}
              </section>
            )
          )}
        </div>
      </div>
    </div>
  </CatalogShell>
);
