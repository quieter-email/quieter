"use client";

import { mailFeatures } from "@quieter/app/env";
import { BillingCheckoutResult } from "@quieter/app/features/settings/components/billing-checkout-result";
import { ConnectorConnectionResult } from "@quieter/app/features/settings/components/connector-connection-result";
import { GmailConnectionResult } from "@quieter/app/features/settings/components/gmail-connection-result";
import { getMailboxDisplayTitle } from "@quieter/app/features/settings/components/mailboxes-settings-shared";
import { SettingsDataPrefetch } from "@quieter/app/features/settings/components/settings-data-prefetch";
import { useSettingsLocation } from "@quieter/app/features/settings/components/settings-location-context";
import { settingsTabPanels } from "@quieter/app/features/settings/components/settings-panels";
import { SettingsSearch } from "@quieter/app/features/settings/components/settings-search";
import { SettingsSidebar } from "@quieter/app/features/settings/components/settings-sidebar";
import {
  supportsSettingsTab,
  supportsTeamSettingsView,
} from "@quieter/app/features/settings/domain/settings-destination";
import { openSettings } from "@quieter/app/features/settings/domain/settings-location";
import { settingsParent } from "@quieter/app/features/settings/domain/settings-parent";
import { settingsTitle } from "@quieter/app/features/settings/domain/settings-title";
import { mailboxesQueryOptions } from "@quieter/app/lib/mailboxes-query";
import { usePreviewPersona } from "@quieter/app/lib/preview-personas";
import { extractRouteGmailError } from "@quieter/app/lib/route-apis";
import {
  SettingsDialogPage,
  SettingsDialogSidebar,
} from "@quieter/ui/settings-dialog";
import { useQuery } from "@tanstack/react-query";
import { Navigate, useMatches, useNavigate } from "@tanstack/react-router";
import { useImperativeHandle } from "react";
import type { ReactNode, RefObject } from "react";

import { isConsoleSetting } from "../../console/domain/console-access";
import { SidebarMode } from "../../navigation/components/sidebar-nav-item";

type SettingsUser = {
  email: string;
  emailVerified: boolean;
  id: string;
  image?: string | null;
  name: string;
};

const SettingsView = ({
  clear,
  handleEscape,
  initialUser,
  input,
  internalNavigation,
  results,
  scrollKey,
  searching,
}: {
  clear: () => void;
  handleEscape: RefObject<(() => boolean) | null>;
  initialUser: SettingsUser;
  input: ReactNode;
  internalNavigation?: ReactNode;
  results: ReactNode;
  scrollKey: string;
  searching: boolean;
}) => {
  const navigate = useNavigate();
  const location = useSettingsLocation();
  const { data: mailboxes } = useQuery(mailboxesQueryOptions());
  useImperativeHandle(
    handleEscape,
    () => () => {
      if (searching) {
        clear();
      }
      return searching;
    },
    [clear, searching]
  );
  const Panel = settingsTabPanels[location.tab];
  const parent = settingsParent(location);
  const mailbox = mailboxes?.groups
    .flatMap((group) => group.mailboxes)
    .find(({ id }) => id === location.mailboxId);
  const title = settingsTitle(
    location,
    mailbox && getMailboxDisplayTitle(mailbox.displayName, mailbox.emailAddress)
  );
  return (
    <>
      <SidebarMode value="expanded">
        <SettingsDialogSidebar
          menuOpen={location.menu}
          search={input}
          searching={searching}
        >
          <SettingsSidebar
            internalNavigation={internalNavigation}
            searching={searching}
          />
        </SettingsDialogSidebar>
      </SidebarMode>
      <SettingsDialogPage
        backLabel={parent === null ? "Back to settings" : "Back"}
        menuOpen={location.menu}
        nested={parent !== null}
        onBack={() => {
          void navigate({
            resetScroll: false,
            search: openSettings(
              parent ?? { menu: true, organizationId: location.organizationId }
            ),
            to: ".",
          });
        }}
        results={results}
        scrollKey={scrollKey}
        title={title}
      >
        <Panel initialUser={initialUser} />
      </SettingsDialogPage>
    </>
  );
};

export const SettingsScreen = ({
  handleEscape,
  initialUser,
  renderInternalNavigation,
}: {
  handleEscape: RefObject<(() => boolean) | null>;
  initialUser: SettingsUser;
  renderInternalNavigation?: () => ReactNode;
}) => {
  const preview = usePreviewPersona();
  const gmailError = useMatches({ select: extractRouteGmailError });
  const { mailboxId, mailboxView, organizationId, organizationView, tab } =
    useSettingsLocation();
  if (
    !supportsSettingsTab(tab) ||
    (tab === "organization" && !supportsTeamSettingsView(organizationView))
  ) {
    return (
      <Navigate replace to="." search={openSettings({ tab: "overview" })} />
    );
  }
  if (tab === "organization" && isConsoleSetting(organizationView)) {
    return (
      <Navigate
        replace
        to="/console"
        search={{
          organizationId: organizationId || undefined,
          view: organizationView,
        }}
      />
    );
  }
  const scrollKey =
    tab === "mailboxes" && mailboxView === "add"
      ? "add-mailbox"
      : `${tab}-${organizationId}-${mailboxId}`;
  return (
    <>
      {preview === null && <SettingsDataPrefetch userId={initialUser.id} />}
      {mailFeatures.billing && <BillingCheckoutResult />}
      {mailFeatures.assistant && <ConnectorConnectionResult />}
      {mailFeatures.gmail && (
        <GmailConnectionResult
          gmailError={gmailError}
          userId={initialUser.id}
        />
      )}
      <SettingsSearch scope={scrollKey}>
        {(search) => (
          <SettingsView
            {...search}
            handleEscape={handleEscape}
            initialUser={initialUser}
            internalNavigation={renderInternalNavigation?.()}
            scrollKey={scrollKey}
          />
        )}
      </SettingsSearch>
    </>
  );
};
