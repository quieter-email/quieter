"use client";

import { ArrowLeft01Icon, Menu01Icon } from "@hugeicons/core-free-icons";
import { GmailConnectionResult } from "@quieter/app/features/settings/components/gmail-connection-result";
import {
  fullOrganizationQueryOptions,
  getFullOrganizationQueryKey,
  canUpdateSettingsTeam,
} from "@quieter/app/features/settings/components/organization-settings/domain";
import { OrganizationDetailView } from "@quieter/app/features/settings/components/organization-settings/organization-detail-view";
import {
  LockedTeamSettings,
  lockedTeamEnvironment,
} from "@quieter/app/features/settings/components/organization-settings/team-environment";
import {
  SettingsErrorState,
  SettingsPageHeader,
} from "@quieter/app/features/settings/components/settings-layout";
import {
  SettingsContentFrame,
  settingsFrameClassName,
  SettingsPanelLoading,
} from "@quieter/app/features/settings/components/settings-loading-page";
import { settingsTabPanels } from "@quieter/app/features/settings/components/settings-panels";
import { subscribeMailboxAccessLoss } from "@quieter/app/lib/mail-cache-lifecycle";
import { mailboxesQueryOptions } from "@quieter/app/lib/mailboxes-query";
import { getBlockingQueryError } from "@quieter/app/lib/orpc-errors";
import { useOrderedOrganizations } from "@quieter/app/lib/use-ordered-organizations";
import type { ConsoleView } from "@quieter/app/route-search";
import { getOrganizationApiMailboxId } from "@quieter/mail/messages";
import { Button, LinkButton } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Surface } from "@quieter/ui/surface";
import { Text } from "@quieter/ui/text";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Navigate, useNavigate } from "@tanstack/react-router";
import { Suspense, useEffect, useState } from "react";

import { consoleAccess } from "../domain/console-access";
import { ConsoleEmails } from "./console-emails";
import { ConsoleSetup } from "./console-setup";
import { ConsoleSidebar } from "./console-sidebar";

const route = getRouteApi("/_app/console");
const MailboxesPanel = settingsTabPanels.mailboxes.Panel;

export const ConsoleRouteComponent = () => {
  const { gmailError, user } = route.useLoaderData();
  const search = route.useSearch();
  const navigate = useNavigate();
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
  const locked = lockedTeamEnvironment(
    mailboxes.data?.groups.find(
      (group) => group.organizationId === organizationId
    )?.environment
  );
  const full = useQuery({
    ...fullOrganizationQueryOptions(organizationId),
    enabled: Boolean(team) && !locked,
  });
  const client = useQueryClient();
  const { refetch: refetchTeams } = organizations;
  useEffect(() => {
    const mailboxId =
      organizationId && getOrganizationApiMailboxId(organizationId);
    return subscribeMailboxAccessLoss(client, (loss) => {
      if (mailboxId && loss.mailboxId === mailboxId && !loss.threadId) {
        void client.resetQueries({
          exact: true,
          queryKey: getFullOrganizationQueryKey(organizationId),
        });
        void refetchTeams();
      }
    });
  }, [client, organizationId, refetchTeams]);
  const error =
    getBlockingQueryError(organizations) ??
    getBlockingQueryError(full) ??
    getBlockingQueryError(mailboxes);
  const canManage =
    !error &&
    !locked &&
    canUpdateSettingsTeam(
      full.data?.members.find((member) => member.userId === user.id)?.role
    );
  const hasSent = sendingTeams.has(organizationId);
  const view = search.view ?? (hasSent || !canManage ? "emails" : "start");
  const canAccessView = canManage || consoleAccess[view] === "member";
  const open = (next: ConsoleView, domainId?: string) => {
    void navigate({
      search: {
        domainId,
        mailboxView: next === "mailboxes" ? "add" : undefined,
        organizationId,
        view: next,
      },
      to: "/console",
    });
  };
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
    if (team && locked) {
      return <LockedTeamSettings team={team} status={locked} />;
    }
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
    if (!team || !full.data) {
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
    const isMailboxPage = view === "mailboxes";
    const showMailboxBackLink =
      isMailboxPage &&
      (search.mailboxId !== undefined ||
        search.mailboxView === "add" ||
        search.mailboxView === "defaults");
    return (
      <>
        {showMailboxBackLink && (
          <LinkButton
            to="/console"
            search={{ organizationId, view: "mailboxes" }}
            variant="subtle-link"
            size="text"
          >
            <Icon icon={ArrowLeft01Icon} />
            Mailboxes
          </LinkButton>
        )}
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
        {isMailboxPage && search.mailboxView !== "defaults" ? (
          <Suspense
            fallback={<SettingsPanelLoading label="Loading mailboxes" />}
          >
            <MailboxesPanel />
          </Suspense>
        ) : (
          <OrganizationDetailView
            key={organizationId}
            consoleMode
            organization={team}
            userId={user.id}
            view={isMailboxPage ? "mailbox-defaults" : view}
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
        )}
      </>
    );
  };
  const ownHeader =
    !locked &&
    !error &&
    team !== undefined &&
    Boolean(full.data) &&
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
      {!search.settings && (
        <GmailConnectionResult gmailError={gmailError} userId={user.id} />
      )}
      <ConsoleSidebar
        organization={team}
        teams={teams}
        loadingPermissions={!locked && full.isPending}
        userId={user.id}
        canManage={canManage}
        hasSent={hasSent}
        view={view}
        onNavigate={open}
        isMobileOpen={mobileOpen}
        onMobileOpenChange={setMobileOpen}
      />
      {ownHeader ? (
        <main className="flex min-h-0 min-w-0 flex-1">{content()}</main>
      ) : (
        <SettingsContentFrame
          mobileMenu={mobileMenu}
          scrollKey={
            view === "mailboxes"
              ? `${organizationId}:${view}:${search.mailboxView ?? "list"}:${search.mailboxId ?? ""}`
              : `${organizationId}:${view}:${search.domainId ?? ""}`
          }
        >
          {content()}
        </SettingsContentFrame>
      )}
    </div>
  );
};
