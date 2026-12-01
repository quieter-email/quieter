"use client";

import { Menu01Icon } from "@hugeicons/core-free-icons";
import { BillingCheckoutResult } from "@quieter/app/features/settings/components/billing-checkout-result";
import { ConnectorConnectionResult } from "@quieter/app/features/settings/components/connector-connection-result";
import { GmailConnectionResult } from "@quieter/app/features/settings/components/gmail-connection-result";
import { SettingsBreadcrumbs } from "@quieter/app/features/settings/components/settings-breadcrumbs";
import { SettingsDataPrefetch } from "@quieter/app/features/settings/components/settings-data-prefetch";
import { SettingsPageHeader } from "@quieter/app/features/settings/components/settings-layout";
import { SettingsPanelSkeleton } from "@quieter/app/features/settings/components/settings-loading-page";
import { settingsTabPanels } from "@quieter/app/features/settings/components/settings-panels";
import { SettingsSearch } from "@quieter/app/features/settings/components/settings-search";
import { SettingsSidebar } from "@quieter/app/features/settings/components/settings-sidebar";
import {
  settingsTeamSection,
  TEAM_SETTINGS_NAV,
} from "@quieter/app/features/settings/domain/settings-destination";
import { SETTINGS_TITLES } from "@quieter/app/features/settings/domain/settings-navigation";
import { authClient } from "@quieter/app/lib/auth";
import {
  scheduleBackgroundPrefetch,
  warmInboxDestination,
} from "@quieter/app/lib/background-prefetch";
import { usePreviewPersona } from "@quieter/app/lib/preview-personas";
import { settingsRouteApi } from "@quieter/app/lib/route-apis";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { WorkspaceSection } from "@quieter/ui/workspace-section";
import { WorkspaceSidebar } from "@quieter/ui/workspace-sidebar";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { Suspense, useEffect, useState } from "react";
import type { ReactNode } from "react";

type SettingsUser = {
  email: string;
  emailVerified: boolean;
  id: string;
  image?: string | null;
  name: string;
};

export const SettingsScreen = ({
  initialUser,
  renderInternalNavigation,
}: {
  initialUser: SettingsUser;
  renderInternalNavigation?: (onRequestClose?: () => void) => ReactNode;
}) => {
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const router = useRouter();
  const queryClient = useQueryClient();
  const session = authClient.useSession();
  const preview = usePreviewPersona();
  const routeSearch = settingsRouteApi.useSearch();
  const { from, tab } = routeSearch;
  const userId = session.data?.user.id ?? initialUser.id;
  useEffect(() => {
    void Promise.allSettled(
      [...new Set(Object.values(settingsTabPanels))].map(async (panel) => {
        await panel.preload();
      })
    );
  }, []);
  useEffect(
    () =>
      scheduleBackgroundPrefetch(queryClient, async (signal) => {
        await warmInboxDestination({
          from,
          isSandboxMode: preview !== null,
          queryClient,
          router,
          signal,
          userId,
        });
      }),
    [from, preview, queryClient, router, userId]
  );
  const { Panel } = settingsTabPanels[tab];
  const title = SETTINGS_TITLES[tab];
  const panelHasHeader =
    tab === "organization" || tab === "mailboxes" || tab === "connectors";
  const isAddingMailbox =
    tab === "mailboxes" && routeSearch.mailboxView === "add";
  const loadingTitle =
    tab === "organization" && routeSearch.organizationId !== ""
      ? (TEAM_SETTINGS_NAV.find(
          ({ view }) =>
            view === settingsTeamSection(routeSearch.organizationView)
        )?.title ?? title)
      : title;
  return (
    <SettingsSearch
      key={
        isAddingMailbox
          ? "add-mailbox"
          : `${tab}-${routeSearch.organizationId}-${routeSearch.mailboxId}`
      }
      onSelect={() => {
        setIsMobileOpen(false);
      }}
    >
      {({ clear, input, results, searching }) => (
        <div className="pt-safe pr-safe pb-safe pl-safe relative isolate flex h-dvh min-h-0 overflow-hidden text-fg lg:p-0">
          <SettingsDataPrefetch tab={tab} />
          <BillingCheckoutResult />
          <ConnectorConnectionResult />
          <GmailConnectionResult />
          <WorkspaceSidebar
            isMobileOpen={isMobileOpen}
            onMobileOpenChange={(open) => {
              if (!open) {
                clear();
              }
              setIsMobileOpen(open);
            }}
            label="Settings sidebar"
          >
            {(close) => (
              <SettingsSidebar
                onRequestClose={close}
                internalNavigation={renderInternalNavigation?.(close)}
                searchInput={input}
                searchResults={close ? results : null}
              />
            )}
          </WorkspaceSidebar>
          <main className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
            <WorkspaceSection>
              <div className="px-4 pt-3 lg:hidden">
                <IconButtonTooltip label="Open settings menu">
                  <Button
                    aria-label="Open settings menu"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => {
                      setIsMobileOpen(true);
                    }}
                  >
                    <Icon icon={Menu01Icon} />
                  </Button>
                </IconButtonTooltip>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                <div className="mx-auto w-full max-w-180 space-y-6 px-5 py-8 md:px-8 md:py-14">
                  {!isMobileOpen && results}
                  <div hidden={searching} className="space-y-6">
                    <SettingsBreadcrumbs />
                    {!panelHasHeader && <SettingsPageHeader title={title} />}
                    <Suspense
                      fallback={
                        <>
                          {panelHasHeader && (
                            <SettingsPageHeader title={loadingTitle} />
                          )}
                          <SettingsPanelSkeleton
                            label={`Loading ${loadingTitle}`}
                          />
                        </>
                      }
                    >
                      <Panel initialUser={initialUser} />
                    </Suspense>
                  </div>
                </div>
              </div>
            </WorkspaceSection>
          </main>
        </div>
      )}
    </SettingsSearch>
  );
};
