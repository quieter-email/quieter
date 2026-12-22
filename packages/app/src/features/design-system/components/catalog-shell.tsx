"use client";

import {
  Cancel01Icon,
  DashboardSquare01Icon,
  Layers01Icon,
  Moon02Icon,
  Sun03Icon,
} from "@hugeicons/core-free-icons";
import { MobileHeader } from "@quieter/app/components/mobile-header";
import { SidebarNavItem } from "@quieter/app/features/navigation/components/sidebar-nav-item";
import { Brand } from "@quieter/ui/brand";
import { Button } from "@quieter/ui/button";
import { useColorMode } from "@quieter/ui/color-mode";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Text } from "@quieter/ui/text";
import { ThemePicker } from "@quieter/ui/theme-picker";
import { WorkspaceSidebar } from "@quieter/ui/workspace-sidebar";
import { useState } from "react";
import type { ReactNode } from "react";

import { CatalogLink } from "./catalog-link";

const pages = [
  { href: "/", icon: DashboardSquare01Icon, id: "showcase", title: "Showcase" },
  {
    href: "/components",
    icon: Layers01Icon,
    id: "components",
    title: "All components",
  },
] as const;

/** Sidebar and narrow header shared by the pages of the public UI site. */
export const CatalogShell = ({
  children,
  renderNavigation,
  page,
}: {
  children: ReactNode;
  renderNavigation: (close?: () => void) => ReactNode;
  page: (typeof pages)[number]["id"];
}) => {
  const { colorMode, setColorMode } = useColorMode();
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const nextMode = colorMode === "dark" ? "light" : "dark";

  return (
    <div className="pt-safe pr-safe pb-safe pl-safe relative isolate flex h-dvh min-h-0 overflow-hidden text-fg lg:p-0">
      <WorkspaceSidebar
        isMobileOpen={isMobileOpen}
        label="Component index"
        onMobileOpenChange={setIsMobileOpen}
      >
        {(close) => (
          <div className="relative z-10 flex min-h-0 flex-1 flex-col">
            <div className="flex items-center gap-2 px-5 pt-6 pb-4">
              <Brand className="size-5" />
              <Text as="span" className="flex-1" weight="medium">
                Quieter UI
              </Text>
              {close === undefined ? null : (
                <IconButtonTooltip label="Close index">
                  <Button
                    aria-label="Close index"
                    onClick={close}
                    size="icon-sm"
                    variant="ghost"
                  >
                    <Icon icon={Cancel01Icon} />
                  </Button>
                </IconButtonTooltip>
              )}
            </div>
            <nav aria-label="Pages" className="flex flex-col gap-0.5 px-4 pb-5">
              {pages.map(({ icon, id, title, href }) => (
                <SidebarNavItem
                  active={id === page}
                  aria-current={id === page ? "page" : undefined}
                  key={id}
                  nativeButton={false}
                  onClick={close}
                  render={<CatalogLink href={href} />}
                  // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The shared Button renders a link through its render slot.
                  role="link"
                >
                  <Icon icon={icon} />
                  {title}
                </SidebarNavItem>
              ))}
            </nav>
            {renderNavigation(close)}
            <div className="flex items-center gap-2 px-5 pt-3 pb-5">
              <IconButtonTooltip label={`Switch to ${nextMode} mode`}>
                <Button
                  aria-label={`Switch to ${nextMode} mode`}
                  onClick={() => {
                    setColorMode(nextMode);
                  }}
                  size="icon-sm"
                  variant="ghost"
                >
                  <Icon icon={colorMode === "dark" ? Sun03Icon : Moon02Icon} />
                </Button>
              </IconButtonTooltip>
              <ThemePicker />
            </div>
          </div>
        )}
      </WorkspaceSidebar>
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <MobileHeader
          leading="sidebar"
          onLeadingClick={() => {
            setIsMobileOpen(true);
          }}
          title="Quieter UI"
        />
        <div className="relative min-h-0 flex-1 overflow-hidden">
          {children}
        </div>
      </main>
    </div>
  );
};
