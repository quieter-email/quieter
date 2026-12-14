"use client";

import { Menu01Icon } from "@hugeicons/core-free-icons";
import {
  fullOrganizationQueryOptions,
  canUpdateSettingsTeam,
} from "@quieter/app/features/settings/components/organization-settings/domain";
import { OrganizationDetailView } from "@quieter/app/features/settings/components/organization-settings/organization-detail-view";
import {
  SettingsErrorState,
  SettingsPageHeader,
} from "@quieter/app/features/settings/components/settings-layout";
import {
  SettingsContentFrame,
  settingsFrameClassName,
  SettingsPanelLoading,
} from "@quieter/app/features/settings/components/settings-loading-page";
import { mailboxesQueryOptions } from "@quieter/app/lib/mailboxes-query";
import { useOrderedOrganizations } from "@quieter/app/lib/use-ordered-organizations";
import type { ConsoleView } from "@quieter/app/route-search";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Surface } from "@quieter/ui/surface";
import { Text } from "@quieter/ui/text";
import { useQuery } from "@tanstack/react-query";
import {
  getRouteApi,
  Navigate,
  useLocation,
  useNavigate,
} from "@tanstack/react-router";
import { useState } from "react";

import { consoleAccess } from "../domain/console-access";
import { ConsoleEmails } from "./console-emails";
import { ConsoleSetup } from "./console-setup";
import { ConsoleSidebar } from "./console-sidebar";

const route = getRouteApi("/_app/console");

export const ConsoleRouteComponent = () => {
  const { user } = route.useLoaderData();
  const search = route.useSearch();
  const navigate = useNavigate();
  const from = useLocation({ select: (location) => location.href });
  const [mobileOpen, setMobileOpen] = useState(false);
  const organizations = useOrderedOrganizations();
  const teams = organizations.data ?? [];
  const mailboxes = useQuery(mailboxesQueryOptions());
  const sendingTeams = new Set(
    mailboxes.data?.groups
      .filter((group) =>
        group.mailboxes.some((mailbox) => mailbox.provider === "api")
      )
      .map((group) => group.organizationId)
  );
  const defaultTeam = mailboxes.isPending
    ? undefined
    : (teams.find((item) => sendingTeams.has(item.id)) ?? teams[0]);
  const team = search.organizationId
    ? teams.find((item) => item.id === search.organizationId)
    : defaultTeam;
  const organizationId = team?.id ?? "";
  const full = useQuery({
    ...fullOrganizationQueryOptions(organizationId),
    enabled: Boolean(team),
  });
  const canManage =
    !full.isError &&
    canUpdateSettingsTeam(
      full.data?.members.find((member) => member.userId === user.id)?.role
    );
  const hasSent = sendingTeams.has(organizationId);
  const view = search.view ?? (hasSent || !canManage ? "emails" : "start");
  const canAccessView = canManage || consoleAccess[view] === "member";
  const open = (next: ConsoleView | "mailboxes", domainId?: string) => {
    if (next === "mailboxes") {
      void navigate({
        search: { from, mailboxView: "add", organizationId, tab: "mailboxes" },
        to: "/settings",
      });
      return;
    }
    void navigate({
      search: { domainId, organizationId, view: next },
      to: "/console",
    });
  };
  const { error: mailboxError } = mailboxes;
  const accessDenied =
    mailboxError !== null &&
    "status" in mailboxError &&
    (mailboxError.status === 401 || mailboxError.status === 403);
  const error =
    organizations.error ??
    full.error ??
    (mailboxes.isRefetchError && !accessDenied ? null : mailboxError);
  const mobileMenu = (
    <div className="shrink-0 lg:hidden">
      <IconButtonTooltip label="Open Console menu">
        <Button
          aria-label="Open Console menu"
          variant="ghost"
          size="icon-sm"
          onClick={() => {
            setMobileOpen(true);
          }}
        >
          <Icon icon={Menu01Icon} />
        </Button>
      </IconButtonTooltip>
    </div>
  );
  const content = () => {
    if (
      !error &&
      (organizations.isPending ||
        mailboxes.isPending ||
        (team && full.isPending))
    ) {
      return <SettingsPanelLoading label="Loading Console" />;
    }
    if (error) {
      return (
        <SettingsErrorState
          message="Could not load Console."
          onRetry={() => {
            void organizations.refetch();
            void mailboxes.refetch();
            if (team) {
              void full.refetch();
            }
          }}
        />
      );
    }
    if (!team) {
      return (
        <SettingsPageHeader
          title={teams.length ? "Team unavailable" : "Create a team"}
        >
          Use the Console menu to choose or create a team.
        </SettingsPageHeader>
      );
    }
    if (!canAccessView) {
      return (
        <SettingsPageHeader title="Team admin access required">
          Choose another team or ask an owner to grant you access.
        </SettingsPageHeader>
      );
    }
    if (view === "emails") {
      return (
        <ConsoleEmails
          mobileMenu={mobileMenu}
          key={organizationId}
          organizationId={organizationId}
        />
      );
    }
    if (view === "start" || view === "setup") {
      return (
        <ConsoleSetup
          mobileMenu={mobileMenu}
          teamName={team.name}
          key={organizationId}
          organizationId={organizationId}
          canManage={canManage}
          step={view}
          onNavigate={open}
        />
      );
    }
    return (
      <>
        {view === "domains" &&
          !search.domainId &&
          search.domainConnect === "error" && (
            <Surface>
              <div className="flex items-center justify-between gap-3">
                <Text tone="destructive">
                  One-click setup failed. Open the domain to try again or add
                  the records manually.
                </Text>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    void navigate({
                      replace: true,
                      search: { organizationId, view },
                      to: "/console",
                    })
                  }
                >
                  Dismiss
                </Button>
              </div>
            </Surface>
          )}
        <OrganizationDetailView
          key={organizationId}
          consoleMode
          organization={team}
          userId={user.id}
          view={view}
          domainId={search.domainId ?? ""}
          onBackToList={() => {
            open("emails");
          }}
          onBackToOrganization={() => {
            open("emails");
          }}
          onOpenDomains={() => {
            open("domains");
          }}
          onOpenDomain={(id) => {
            open("domains", id);
          }}
        />
      </>
    );
  };
  const ownHeader =
    !error &&
    team !== undefined &&
    full.isSuccess &&
    canAccessView &&
    !organizations.isPending &&
    !mailboxes.isPending &&
    (view === "emails" || view === "start" || view === "setup");
  return (
    <div className={settingsFrameClassName}>
      {!search.organizationId && team && !error && (
        <Navigate
          replace
          to="/console"
          search={{ ...search, organizationId: team.id }}
        />
      )}
      <ConsoleSidebar
        organization={team}
        teams={teams}
        loadingPermissions={full.isPending}
        userId={user.id}
        canManage={canManage}
        hasSent={hasSent}
        view={view}
        onNavigate={open}
        isMobileOpen={mobileOpen}
        onMobileOpenChange={setMobileOpen}
      />
      {ownHeader ? (
        content()
      ) : (
        <SettingsContentFrame mobileMenu={mobileMenu} scrollKey={from}>
          {content()}
        </SettingsContentFrame>
      )}
    </div>
  );
};
