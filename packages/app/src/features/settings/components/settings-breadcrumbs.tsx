"use client";

import { getMailboxDisplayTitle } from "@quieter/app/features/settings/components/mailboxes-settings-shared";
import { agentInboxesQueryOptions } from "@quieter/app/features/settings/components/organization-settings/agent-inboxes";
import { organizationMailDomainQueryOptions } from "@quieter/app/features/settings/components/organization-settings/mail-domains";
import { useSettingsTeam } from "@quieter/app/features/settings/components/use-settings-team";
import {
  canAccessMailboxSettingsSection,
  settingsTeamSection,
  TEAM_SETTINGS_NAV,
} from "@quieter/app/features/settings/domain/settings-destination";
import { SETTINGS_TITLES } from "@quieter/app/features/settings/domain/settings-navigation";
import { mailboxesQueryOptions } from "@quieter/app/lib/mailboxes-query";
import { settingsRouteApi } from "@quieter/app/lib/route-apis";
import { connectorDisplayNames } from "@quieter/orpc/connector-contracts";
import { Breadcrumbs } from "@quieter/ui/breadcrumbs";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { SettingsBreadcrumbSkeleton } from "./settings-loading-page";

type SettingsSearch = ReturnType<typeof settingsRouteApi.useSearch>;
type Crumb = {
  id: string;
  label: string;
  search: Partial<SettingsSearch>;
};

export const SettingsBreadcrumbs = () => {
  const {
    agentKeyId,
    tab,
    connectorProvider,
    mailboxId,
    mailboxView,
    organizationId,
    organizationView,
    domainId,
    section,
  } = settingsRouteApi.useSearch();
  const { organizationsState, team, teamId } = useSettingsTeam();
  const { data: mailboxes, isPending: areMailboxesPending } = useQuery(
    mailboxesQueryOptions()
  );
  const isDomainDetail =
    tab === "organization" &&
    organizationView === "domains" &&
    domainId !== "" &&
    organizationId !== "";
  const { data: domain, isPending: isDomainPending } = useQuery({
    ...organizationMailDomainQueryOptions(organizationId, domainId),
    enabled: isDomainDetail,
  });
  const isAgentKeyDetail =
    tab === "organization" &&
    organizationView === "agent-inboxes" &&
    agentKeyId !== "" &&
    organizationId !== "";
  const { data: agentInboxes } = useQuery({
    ...agentInboxesQueryOptions(organizationId, agentKeyId),
    enabled: isAgentKeyDetail,
  });
  const isTeamDetail = tab === "organization" && organizationId !== "";
  if (
    ((tab === "mailboxes" || isTeamDetail) && organizationsState.isPending) ||
    (tab === "mailboxes" && areMailboxesPending) ||
    (isDomainDetail && isDomainPending)
  ) {
    return <SettingsBreadcrumbSkeleton />;
  }
  const baseSearch = {
    agentKeyId: "",
    connectorProvider: undefined,
    domainId: "",
    mailboxId: "",
    mailboxView: "list" as const,
    organizationId: "",
    organizationView: "overview" as const,
    section: "",
    tab: "overview" as const,
  };
  const crumbs: Crumb[] = [{ id: "settings", label: "Settings", search: {} }];

  if (tab === "organization" || tab === "mailboxes") {
    crumbs.push({
      id: "teams",
      label: "Teams",
      search: { tab: "organization" },
    });
    const selectedTeamId = tab === "mailboxes" ? teamId : organizationId;
    if (selectedTeamId !== "") {
      const teamSearch = {
        organizationId: selectedTeamId,
        tab: "organization" as const,
      };
      crumbs.push({
        id: "team",
        label: team?.name ?? "Team",
        search: teamSearch,
      });
      const isMailboxDefaults =
        tab === "organization" && organizationView === "mailbox-defaults";
      if (tab === "mailboxes" || isMailboxDefaults) {
        const mailboxSearch = {
          organizationId: selectedTeamId,
          tab: "mailboxes" as const,
        };
        crumbs.push({
          id: "mailboxes",
          label: "Mailboxes",
          search: mailboxSearch,
        });
        if (isMailboxDefaults) {
          crumbs.push({
            id: "mailbox-defaults",
            label: "Mailbox defaults",
            search: { ...teamSearch, organizationView },
          });
        } else if (mailboxView === "add") {
          crumbs.push({
            id: "add-mailbox",
            label: "Add mailbox",
            search: { ...mailboxSearch, mailboxView: "add" },
          });
        } else if (mailboxId !== "") {
          const mailbox = mailboxes?.groups
            .flatMap((group) => group.mailboxes)
            .find((item) => item.id === mailboxId);
          crumbs.push({
            id: "mailbox",
            label: mailbox
              ? getMailboxDisplayTitle(
                  mailbox.displayName,
                  mailbox.emailAddress
                )
              : "Mailbox",
            search: { ...mailboxSearch, mailboxId },
          });
          const mailboxSections = ["intelligence", "connection", "access"];
          if (
            mailbox !== undefined &&
            canAccessMailboxSettingsSection(mailbox, "email-apps")
          ) {
            mailboxSections.push("email-apps");
          }
          if (mailboxSections.includes(section)) {
            crumbs.push({
              id: "mailbox-section",
              label:
                section.charAt(0).toUpperCase() +
                section.slice(1).replace("-", " "),
              search: { ...mailboxSearch, mailboxId, section },
            });
          }
        }
      } else {
        const view = settingsTeamSection(organizationView);
        const item = TEAM_SETTINGS_NAV.find((entry) => entry.view === view);
        const sectionLabel = item?.title ?? "General";
        crumbs.push({
          id: "team-section",
          label: sectionLabel,
          search: { ...teamSearch, organizationView: view },
        });
        let subsection = "";
        if (view === "members") {
          subsection =
            organizationView === "divisions"
              ? "Access groups"
              : "Members & invitations";
        } else if (view === "delivery") {
          subsection =
            organizationView === "suppressions"
              ? "Blocked recipients"
              : "Tracking & metrics";
        } else if (view === "billing") {
          subsection = section === "usage" ? "Team safety limits" : "";
        } else if (view === "domains" && domainId !== "") {
          subsection = domain?.domain.domain ?? "Domain";
        } else if (isAgentKeyDetail) {
          subsection =
            agentInboxes?.credentials.find(
              (credential) => credential.id === agentKeyId
            )?.name ?? "Key";
        }
        if (subsection && subsection !== sectionLabel) {
          crumbs.push({
            id: "team-subsection",
            label: subsection,
            search: {
              ...teamSearch,
              agentKeyId,
              domainId,
              organizationView,
              section,
            },
          });
        }
      }
    }
  } else {
    crumbs.push({
      id: "personal-section",
      label: SETTINGS_TITLES[tab],
      search: tab === "connectors" ? { organizationId, tab } : { tab },
    });
    if (tab === "connectors" && connectorProvider) {
      crumbs.push({
        id: "connector-provider",
        label: connectorDisplayNames[connectorProvider],
        search: { connectorProvider, tab },
      });
    }
  }

  return (
    <Breadcrumbs
      className="[&_ol]:flex-nowrap"
      items={crumbs.map((crumb, index) => {
        if (crumb.id === "settings" || index === crumbs.length - 1) {
          return {
            content: (
              <span
                aria-current={index === crumbs.length - 1 ? "page" : undefined}
                className="truncate"
                title={crumb.label}
              >
                {crumb.label}
              </span>
            ),
            id: crumb.id,
          };
        }
        return {
          content: (
            <Link
              className="truncate"
              search={(previous) => ({
                ...previous,
                ...baseSearch,
                ...crumb.search,
              })}
              title={crumb.label}
              to="/settings"
            >
              {crumb.label}
            </Link>
          ),
          id: crumb.id,
        };
      })}
    />
  );
};
