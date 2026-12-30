"use client";

import { SettingsLocationContext } from "@quieter/app/features/settings/components/settings-location-context";
import { settingsScreen } from "@quieter/app/features/settings/components/settings-panels";
import {
  closeSettings,
  openSettings,
} from "@quieter/app/features/settings/domain/settings-location";
import { settingsTitle } from "@quieter/app/features/settings/domain/settings-title";
import { workspaceRouteApi } from "@quieter/app/lib/route-apis";
import type { SessionUser } from "@quieter/app/session-user";
import {
  SettingsDialog,
  SettingsDialogContent,
  SettingsDialogPage,
  SettingsDialogSidebar,
} from "@quieter/ui/settings-dialog";
import { SettingsRowsLoading } from "@quieter/ui/settings-layout";
import { Skeleton } from "@quieter/ui/skeleton";
import { useMatches, useNavigate } from "@tanstack/react-router";
import { Suspense, useRef, useState } from "react";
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
            <Suspense
              fallback={
                <>
                  <SettingsDialogSidebar
                    menuOpen={location.menu}
                    search={<Skeleton className="h-8 w-full" />}
                    searching={false}
                  >
                    {null}
                  </SettingsDialogSidebar>
                  <SettingsDialogPage
                    backLabel="Back"
                    menuOpen={location.menu}
                    nested={false}
                    onBack={() => {
                      void navigate({
                        resetScroll: false,
                        search: openSettings(),
                        to: ".",
                      });
                    }}
                    results={null}
                    scrollKey="loading"
                    title={settingsTitle(location, undefined)}
                  >
                    <SettingsRowsLoading label="Loading settings" />
                  </SettingsDialogPage>
                </>
              }
            >
              <settingsScreen.Panel
                handleEscape={handleEscape}
                initialUser={user}
                renderInternalNavigation={renderInternalNavigation}
              />
            </Suspense>
          </SettingsLocationContext>
        )}
      </SettingsDialogContent>
    </SettingsDialog>
  );
};
