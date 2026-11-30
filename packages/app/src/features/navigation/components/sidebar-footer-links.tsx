"use client";

import { useHeadlessConsentUI } from "@c15t/react/headless";
import {
  HelpCircleIcon,
  KeyboardIcon,
  Settings01Icon,
  SlidersHorizontalIcon,
} from "@hugeicons/core-free-icons";
import { PublicSiteLink } from "@quieter/app/components/public-site-link";
import { useKeyboardShortcuts } from "@quieter/app/features/hotkeys/components/keyboard-shortcuts-context";
import { ShortcutHint } from "@quieter/app/features/hotkeys/components/shortcut-hint";
import { SidebarNavItem } from "@quieter/app/features/navigation/components/sidebar-nav-item";
import { warmSettingsDestination } from "@quieter/app/lib/background-prefetch";
import { usePreviewPersona } from "@quieter/app/lib/preview-personas";
import { appRuntime } from "@quieter/app/runtime";
import { Button } from "@quieter/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@quieter/ui/dropdown-menu";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { SidebarContextMenu } from "./sidebar-context-menu";

const BrowserPrivacyPreferencesItem = ({
  onRequestClose,
}: {
  onRequestClose?: () => void;
}) => {
  const { openDialog } = useHeadlessConsentUI();

  return (
    <DropdownMenuItem
      onSelect={() => {
        onRequestClose?.();
        openDialog();
      }}
    >
      Privacy preferences
    </DropdownMenuItem>
  );
};

const SidebarHelpMenu = ({
  onRequestClose,
}: {
  onRequestClose?: () => void;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const { openKeyboardShortcuts } = useKeyboardShortcuts();

  return (
    <SidebarContextMenu
      actions={[
        {
          label: "Keyboard shortcuts",
          onSelect: () => {
            onRequestClose?.();
            openKeyboardShortcuts();
          },
        },
      ]}
    >
      <DropdownMenu onOpenChange={setIsOpen} open={isOpen}>
        <div className="relative shrink-0 rounded-md hover:bg-control-hover">
          <IconButtonTooltip label="Help and legal">
            <DropdownMenuTrigger
              appearance="icon-transparent"
              aria-label="Help and legal"
              className="relative z-10"
            >
              <Icon aria-hidden icon={HelpCircleIcon} />
            </DropdownMenuTrigger>
          </IconButtonTooltip>
        </div>
        <DropdownMenuContent align="end" side="top" size="compact">
          <DropdownMenuItem
            onSelect={() => {
              onRequestClose?.();
              openKeyboardShortcuts();
            }}
          >
            <Icon aria-hidden icon={KeyboardIcon} />
            Keyboard shortcuts
            <ShortcutHint
              className="ml-auto"
              shortcutId="show-keyboard-shortcuts"
            />
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={onRequestClose}
            render={<PublicSiteLink href="/privacy" />}
          >
            Privacy
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={onRequestClose}
            render={<PublicSiteLink href="/cookies" />}
          >
            Cookies
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={onRequestClose}
            render={<PublicSiteLink href="/terms" />}
          >
            Terms
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={onRequestClose}
            render={<PublicSiteLink href="/imprint" />}
          >
            Imprint
          </DropdownMenuItem>
          {appRuntime.platform === "desktop" ? null : (
            <BrowserPrivacyPreferencesItem onRequestClose={onRequestClose} />
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            render={
              <a href="https://logo.dev" rel="noreferrer" target="_blank">
                Logos by logo.dev
              </a>
            }
          />
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarContextMenu>
  );
};

export const SidebarFooterLinks = ({
  onRequestClose,
  onCustomize,
}: {
  onRequestClose?: () => void;
  onCustomize?: () => void;
}) => {
  const queryClient = useQueryClient();
  const router = useRouter();
  const preview = usePreviewPersona();
  const returnTo = useLocation({ select: (location) => location.href });
  const warmSettings = () => {
    void warmSettingsDestination({
      isSandboxMode: preview !== null,
      queryClient,
      router,
    });
  };
  return (
    <div className="flex items-center gap-1">
      <SidebarContextMenu className="min-w-0 flex-1">
        <SidebarNavItem
          onClick={onRequestClose}
          onFocus={warmSettings}
          onMouseEnter={warmSettings}
          onPointerDown={warmSettings}
          nativeButton={false}
          render={<Link search={{ from: returnTo }} to="/settings" />}
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The shared Button renders a native anchor through its render slot.
          role="link"
        >
          <Icon icon={Settings01Icon} />
          Settings
        </SidebarNavItem>
      </SidebarContextMenu>
      {onCustomize && (
        <IconButtonTooltip label="Customize sidebar">
          <Button
            aria-label="Customize sidebar"
            onClick={onCustomize}
            size="icon-sm"
            variant="ghost"
          >
            <Icon aria-hidden icon={SlidersHorizontalIcon} />
          </Button>
        </IconButtonTooltip>
      )}
      <SidebarHelpMenu onRequestClose={onRequestClose} />
    </div>
  );
};
