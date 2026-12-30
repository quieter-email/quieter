"use client";

import { Menu01Icon } from "@hugeicons/core-free-icons";
import { SidebarMode } from "@quieter/app/features/navigation/components/sidebar-nav-item";
import { BillingCheckoutResult } from "@quieter/app/features/settings/components/billing-checkout-result";
import { ConnectorConnectionResult } from "@quieter/app/features/settings/components/connector-connection-result";
import { GmailConnectionResult } from "@quieter/app/features/settings/components/gmail-connection-result";
import { SettingsBreadcrumbs } from "@quieter/app/features/settings/components/settings-breadcrumbs";
import { SettingsDataPrefetch } from "@quieter/app/features/settings/components/settings-data-prefetch";
import { SettingsPageHeader } from "@quieter/app/features/settings/components/settings-layout";
import {
  SettingsContentFrame,
  settingsFrameClassName,
  SettingsPanelLoading,
} from "@quieter/app/features/settings/components/settings-loading-page";
import { settingsTabPanels } from "@quieter/app/features/settings/components/settings-panels";
import { SettingsSearch } from "@quieter/app/features/settings/components/settings-search";
import { SettingsSidebar } from "@quieter/app/features/settings/components/settings-sidebar";
import {
  settingsTeamSection,
  supportsSettingsTab,
  supportsTeamSettingsView,
  TEAM_SETTINGS_NAV,
} from "@quieter/app/features/settings/domain/settings-destination";
import { SETTINGS_TITLES } from "@quieter/app/features/settings/domain/settings-navigation";
import { authClient } from "@quieter/app/lib/auth";
import {
  scheduleBackgroundPrefetch,
  warmInboxDestination,
} from "@quieter/app/lib/background-prefetch";
import { usePreviewPersona } from "@quieter/app/lib/preview-personas";
import { getSafeAuthReturnTo } from "@quieter/app/lib/return-to";
import { settingsRouteApi } from "@quieter/app/lib/route-apis";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { WorkspaceSidebar } from "@quieter/ui/workspace-sidebar";
import { useQueryClient } from "@tanstack/react-query";
import { Navigate, useRouter } from "@tanstack/react-router";
import { Suspense, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { isConsoleSetting } from "../../console/domain/console-access";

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
  const pendingSearchResult = useRef<(() => void) | null>(null);
  const router = useRouter();
  const queryClient = useQueryClient();
  const session = authClient.useSession();
  const preview = usePreviewPersona();
  const routeSearch = settingsRouteApi.useSearch();
  const { from, tab } = routeSearch;
  const returnTo = new URL(
    getSafeAuthReturnTo(from) ?? "/",
    "https://quieter.local"
  );
  const shouldWarmMail = returnTo.pathname === "/";
  const userId = session.data?.user.id ?? initialUser.id;
  useEffect(
    () =>
      shouldWarmMail
        ? scheduleBackgroundPrefetch(queryClient, async (signal) => {
            await warmInboxDestination({
              from,
              isSandboxMode: preview !== null,
              queryClient,
              router,
              signal,
              userId,
            });
          })
        : undefined,
    [from, preview, queryClient, router, shouldWarmMail, userId]
  );
  if (
    !supportsSettingsTab(tab) ||
    (tab === "organization" &&
      !supportsTeamSettingsView(routeSearch.organizationView))
  ) {
    return (
      <Navigate replace to="/settings" search={{ from, tab: "overview" }} />
    );
  }
  if (
    tab === "organization" &&
    isConsoleSetting(routeSearch.organizationView)
  ) {
    return (
      <Navigate
        replace
        to="/console"
        search={{
          domainConnect: routeSearch.domainConnect,
          domainId: routeSearch.domainId || undefined,
          organizationId: routeSearch.organizationId || undefined,
          view: routeSearch.organizationView,
        }}
      />
    );
  }
  const { Panel } = settingsTabPanels[tab];
  const title = SETTINGS_TITLES[tab];
  const panelHasHeader =
    tab === "organization" ||
    tab === "mailboxes" ||
    tab === "connectors" ||
    tab === "billing";
  const isAddingMailbox =
    tab === "mailboxes" && routeSearch.mailboxView === "add";
  const contentKey = isAddingMailbox
    ? "add-mailbox"
    : `${tab}-${routeSearch.organizationId}-${routeSearch.mailboxId}`;
  let loadingTitle: string = title;
  if (tab === "organization" && routeSearch.organizationId !== "") {
    loadingTitle =
      routeSearch.organizationView === "mailbox-defaults"
        ? "Mailbox defaults"
        : (TEAM_SETTINGS_NAV.find(
            ({ view }) =>
              view === settingsTeamSection(routeSearch.organizationView)
          )?.title ?? title);
  }
  return (
    <SettingsSearch
      scope={contentKey}
      onSelect={(openResult) => {
        if (isMobileOpen) {
          // Wait for the drawer to release focus before focusing the matched setting.
          pendingSearchResult.current = openResult;
          setIsMobileOpen(false);
        } else {
          openResult();
        }
      }}
    >
      {({ clear, input, results, searching }) => (
        <div className={settingsFrameClassName}>
          {preview === null &&
            (tab !== "organization" || routeSearch.organizationId !== "") && (
              <SettingsDataPrefetch tab={tab} />
            )}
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
            onMobileOpenChangeComplete={(open) => {
              if (!open) {
                pendingSearchResult.current?.();
                pendingSearchResult.current = null;
              }
            }}
            label="Settings sidebar"
          >
            {(close) => (
              <SidebarMode value={close ? "standard" : "expanded"}>
                <SettingsSidebar
                  returnTo={returnTo}
                  onRequestClose={close}
                  internalNavigation={renderInternalNavigation?.(close)}
                  searchInput={input}
                  searching={searching}
                  searchResults={close ? results : null}
                />
              </SidebarMode>
            )}
          </WorkspaceSidebar>
          <SettingsContentFrame
            scrollKey={contentKey}
            mobileMenu={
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
            }
          >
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
                    <SettingsPanelLoading label={`Loading ${loadingTitle}`} />
                  </>
                }
              >
                <Panel initialUser={initialUser} />
              </Suspense>
            </div>
          </SettingsContentFrame>
        </div>
      )}
    </SettingsSearch>
  );
};
