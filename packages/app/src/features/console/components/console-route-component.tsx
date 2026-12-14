"use client";

import { Menu01Icon } from "@hugeicons/core-free-icons";
import { LoadingPage } from "@quieter/app/components/loading-page";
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
} from "@quieter/app/features/settings/components/settings-loading-page";
import { mailboxesQueryOptions } from "@quieter/app/lib/mailboxes-query";
import { useOrderedOrganizations } from "@quieter/app/lib/use-ordered-organizations";
import type { ConsoleView } from "@quieter/app/route-search";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, useLocation, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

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
  const team = search.organizationId
    ? teams.find((item) => item.id === search.organizationId)
    : (teams.find((item) => sendingTeams.has(item.id)) ?? teams[0]);
  const organizationId = team?.id ?? "";
  const full = useQuery({
    ...fullOrganizationQueryOptions(organizationId),
    enabled: Boolean(team),
  });
  const canManage = canUpdateSettingsTeam(
    full.data?.members.find((member) => member.userId === user.id)?.role
  );
  const hasSent = sendingTeams.has(organizationId);
  const view = search.view ?? (hasSent || !canManage ? "emails" : "start");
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
  const error = organizations.error ?? mailboxes.error ?? full.error;
  if (
    !error &&
    (organizations.isPending || mailboxes.isPending || (team && full.isPending))
  ) {
    return <LoadingPage />;
  }
  const content = () => {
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
    if (view === "emails") {
      return (
        <ConsoleEmails key={organizationId} organizationId={organizationId} />
      );
    }
    if (view === "start" || view === "setup") {
      return (
        <ConsoleSetup
          key={organizationId}
          organizationId={organizationId}
          canManage={canManage}
          step={view}
          onNavigate={open}
        />
      );
    }
    return (
      <SettingsContentFrame mobileMenu={null} scrollKey={from}>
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
      </SettingsContentFrame>
    );
  };
  return (
    <div className={settingsFrameClassName}>
      <ConsoleSidebar
        organization={team}
        teams={teams}
        userId={user.id}
        canManage={canManage}
        hasSent={hasSent}
        view={view}
        onNavigate={open}
        isMobileOpen={mobileOpen}
        onMobileOpenChange={setMobileOpen}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="px-3 pt-2 lg:hidden">
          <IconButtonTooltip label="Open Console menu">
            <Button
              aria-label="Open Console menu"
              variant="ghost"
              size="icon"
              onClick={() => {
                setMobileOpen(true);
              }}
            >
              <Icon icon={Menu01Icon} />
            </Button>
          </IconButtonTooltip>
        </div>
        <div className="flex min-h-0 min-w-0 flex-1">{content()}</div>
      </div>
    </div>
  );
};
