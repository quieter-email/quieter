"use client";

import { SettingsBackgroundPrefetch } from "@quieter/app/features/settings/components/settings-data-prefetch";
import { SettingsLocationContext } from "@quieter/app/features/settings/components/settings-location-context";
import { SettingsScreen } from "@quieter/app/features/settings/components/settings-screen";
import { closeSettings } from "@quieter/app/features/settings/domain/settings-location";
import { usePreviewPersona } from "@quieter/app/lib/preview-personas";
import { workspaceRouteApi } from "@quieter/app/lib/route-apis";
import type { SessionUser } from "@quieter/app/session-user";
import {
  SettingsDialog,
  SettingsDialogContent,
} from "@quieter/ui/settings-dialog";
import { useMatches, useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import type { ReactNode } from "react";

/**
 * Settings as a dialog over mail or Console, driven by the `settings` search
 * param. It lives beside the page, so the page keeps its state underneath.
 */
export const SettingsDialogHost = ({
  renderInternalNavigation,
  user,
}: {
  renderInternalNavigation?: () => ReactNode;
  user: SessionUser | undefined;
}) => {
  const navigate = useNavigate();
  const preview = usePreviewPersona();
  const settings = workspaceRouteApi.useSearch({
    select: (search) => search.settings,
  });
  const isOverWorkspace = useMatches({
    select: (matches) =>
      matches.some(
        ({ routeId }) => routeId === "/_app/" || routeId === "/_app/console"
      ),
  });
  // The dialog keeps its last page while it closes.
  const [location, setLocation] = useState(settings);
  if (settings !== undefined && settings !== location) {
    setLocation(settings);
  }
  /** Returns true when the open page uses Escape itself. */
  const handleEscape = useRef<(() => boolean) | null>(null);

  return (
    <>
      {user !== undefined && isOverWorkspace && preview === null && (
        <SettingsBackgroundPrefetch userId={user.id} />
      )}
      <SettingsDialog
        open={settings !== undefined && user !== undefined && isOverWorkspace}
        onOpenChange={(open, details) => {
          if (open) {
            return;
          }
          if (
            details.reason === "escape-key" &&
            handleEscape.current?.() === true
          ) {
            details.cancel();
            return;
          }
          void navigate({
            resetScroll: false,
            search: closeSettings,
            to: ".",
          });
        }}
      >
        <SettingsDialogContent>
          {location !== undefined && user !== undefined && (
            <SettingsLocationContext value={location}>
              <SettingsScreen
                handleEscape={handleEscape}
                initialUser={user}
                renderInternalNavigation={renderInternalNavigation}
              />
            </SettingsLocationContext>
          )}
        </SettingsDialogContent>
      </SettingsDialog>
    </>
  );
};
