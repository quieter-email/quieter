"use client";

import {
  ArrowLeft01Icon,
  ArrowDown01Icon,
  Add01Icon,
  Cancel01Icon,
  Settings01Icon,
  UserIcon,
  Mail01Icon,
  ChartHistogramIcon,
  UserGroupIcon,
  InboxIcon,
  CreditCardIcon,
  AiChat01Icon,
  Plug01Icon,
  CodeIcon,
  PaintBoardIcon,
} from "@hugeicons/core-free-icons";
import { SidebarNavItem } from "@quieter/app/features/navigation/components/sidebar-nav-item";
import {
  canUpdateSettingsTeam,
  fullOrganizationQueryOptions,
} from "@quieter/app/features/settings/components/organization-settings/domain";
import { OrganizationFormDialog } from "@quieter/app/features/settings/components/organization-settings/organization-form-dialog";
import { useSettingsTeam } from "@quieter/app/features/settings/components/use-settings-team";
import { isDemoModeAvailable } from "@quieter/app/features/settings/domain/demo-mode-setting";
import {
  settingsDestinationSearch,
  settingsTeamSection,
  canAccessTeamSettingsView,
  supportsSettingsTab,
  TEAM_SETTINGS_NAV,
} from "@quieter/app/features/settings/domain/settings-destination";
import type { SettingsDestination } from "@quieter/app/features/settings/domain/settings-destination";
import { SETTINGS_NAV_TAB } from "@quieter/app/features/settings/domain/settings-navigation";
import { authClient } from "@quieter/app/lib/auth";
import {
  warmInboxDestination,
  warmSettingsDestination,
} from "@quieter/app/lib/background-prefetch";
import { usePreviewPersona } from "@quieter/app/lib/preview-personas";
import { settingsRouteApi } from "@quieter/app/lib/route-apis";
import {
  consoleSearchSchema,
  isWorkspaceStart,
  mailboxSearchSchema,
} from "@quieter/app/route-search";
import { Button } from "@quieter/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@quieter/ui/dropdown-menu";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { reorderLayoutTransition } from "@quieter/ui/reorder-motion";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { defaultParseSearch, Link, useRouter } from "@tanstack/react-router";
import { m } from "motion/react";
import { useState } from "react";
import type { ReactNode } from "react";

import {
  SETTINGS_PERSONAL_NAV,
  SettingsSidebarGroup,
  SettingsSidebarLayout,
  SettingsSidebarNavigation,
} from "./settings-sidebar-layout";

const SETTINGS_ICONS: Record<string, typeof Settings01Icon> = {
  "AI and memories": AiChat01Icon,
  Account: UserIcon,
  "Agent inboxes": InboxIcon,
  Appearance: PaintBoardIcon,
  Billing: CreditCardIcon,
  "Connected apps": Plug01Icon,
  Development: CodeIcon,
  Divisions: UserGroupIcon,
  General: Settings01Icon,
  "Mailbox activity": ChartHistogramIcon,
  Mailboxes: Mail01Icon,
  "Members & invitations": UserGroupIcon,
  Preferences: Settings01Icon,
  "Usage & limits": CreditCardIcon,
};

export const SettingsSidebar = ({
  internalNavigation,
  onRequestClose,
  returnTo,
  searching,
  searchInput,
  searchResults,
}: {
  internalNavigation?: ReactNode;
  onRequestClose?: () => void;
  returnTo: URL;
  searching: boolean;
  searchInput: ReactNode;
  searchResults?: ReactNode;
}) => {
  const queryClient = useQueryClient();
  const router = useRouter();
  const preview = usePreviewPersona();
  const [isCreateTeamOpen, setIsCreateTeamOpen] = useState(false);
  const { tab, from, organizationView, organizationId } =
    settingsRouteApi.useSearch();
  const {
    isTeamPending,
    lockedEnvironment,
    organizations,
    organizationsState,
    team,
    teamId,
  } = useSettingsTeam();
  const { data: session } = authClient.useSession();
  const hasResolvedTeam = team !== undefined && !isTeamPending;
  const returnSearch = defaultParseSearch(returnTo.search);
  const backToConsole = returnTo.pathname === "/console";
  const backLabel = backToConsole ? "Back to Console" : "Back to mail";
  const warmBackToMail = () => {
    if (backToConsole) {
      return;
    }
    void warmInboxDestination({
      from,
      isSandboxMode: preview !== null,
      queryClient,
      router,
      userId: session?.user.id,
    });
  };
  const { data: details } = useQuery({
    ...fullOrganizationQueryOptions(teamId),
    enabled: hasResolvedTeam && !lockedEnvironment,
  });
  const member = details?.members.find(
    (item) => item.userId === session?.user.id
  );
  const canManage = hasResolvedTeam && canUpdateSettingsTeam(member?.role);
  const navigationLink = (
    title: string,
    destination: SettingsDestination,
    selected: boolean
  ) => {
    const disabled =
      !hasResolvedTeam &&
      (destination.tab === "organization" || destination.tab === "mailboxes");
    const warmDestinationData = () => {
      if (!disabled) {
        void warmSettingsDestination({
          isSandboxMode: preview !== null,
          queryClient,
          router,
          tab: destination.tab,
        });
      }
    };
    return (
      <SidebarNavItem
        active={selected && !searching}
        entry={{ icon: SETTINGS_ICONS[title] ?? Settings01Icon, label: title }}
        disabled={disabled}
        key={title}
        aria-current={selected && !searching ? "page" : undefined}
        nativeButton={false}
        onClick={onRequestClose}
        onFocus={warmDestinationData}
        onMouseEnter={warmDestinationData}
        onPointerDown={warmDestinationData}
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The shared Button renders an anchor through its render slot.
        role="link"
        render={
          <Link
            disabled={disabled}
            search={(previous) => ({
              ...previous,
              ...settingsDestinationSearch(destination, teamId),
            })}
            to="/settings"
          />
        }
        variant="ghost"
      >
        {title}
      </SidebarNavItem>
    );
  };
  return (
    <SettingsSidebarLayout
      header={
        <>
          <SidebarNavItem
            entry={{ icon: ArrowLeft01Icon, label: backLabel }}
            nativeButton={false}
            onFocus={warmBackToMail}
            onMouseEnter={warmBackToMail}
            onPointerDown={warmBackToMail}
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The shared Button renders an anchor through its render slot.
            role="link"
            render={
              backToConsole ? (
                <Link
                  search={
                    consoleSearchSchema.safeParse(returnSearch).data ?? {}
                  }
                  to="/console"
                />
              ) : (
                <Link
                  search={
                    isWorkspaceStart(returnTo.search)
                      ? { open: "mail" }
                      : (mailboxSearchSchema.safeParse(returnSearch).data ?? {
                          open: "mail",
                        })
                  }
                  to="/"
                />
              )
            }
          >
            {backLabel}
          </SidebarNavItem>
          {onRequestClose && (
            <IconButtonTooltip label="Close settings menu">
              <Button
                aria-label="Close settings menu"
                size="icon-sm"
                variant="ghost"
                onClick={onRequestClose}
              >
                <Icon icon={Cancel01Icon} />
              </Button>
            </IconButtonTooltip>
          )}
        </>
      }
      search={searchInput}
    >
      {searchResults !== undefined && searchResults !== null ? (
        <div className="px-1">{searchResults}</div>
      ) : (
        <SettingsSidebarNavigation>
          <SettingsSidebarGroup title="Personal">
            {SETTINGS_PERSONAL_NAV.filter((item) =>
              supportsSettingsTab(item.tab)
            ).map((item) =>
              navigationLink(
                item.title,
                { tab: item.tab },
                item.tab === SETTINGS_NAV_TAB[tab]
              )
            )}
            {isDemoModeAvailable() &&
              navigationLink(
                "Development",
                { tab: "development" },
                tab === "development"
              )}
            {internalNavigation}
          </SettingsSidebarGroup>
          <SettingsSidebarGroup title="Team settings">
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <SidebarNavItem
                    entry={{ icon: UserGroupIcon, label: "Team settings" }}
                  >
                    <span className="sr-only">Team settings, </span>
                    <span className="min-w-0 flex-1 truncate text-left">
                      {isTeamPending
                        ? "Loading teams"
                        : (team?.name ?? "Choose a team")}
                    </span>
                    <Icon icon={ArrowDown01Icon} size={14} tone="muted" />
                  </SidebarNavItem>
                }
              />
              <DropdownMenuContent align="start" size="compact">
                {organizations.map((item) => (
                  <DropdownMenuCheckboxItem
                    checked={item.id === team?.id}
                    closeOnSelect
                    key={item.id}
                    nativeButton={false}
                    onClick={onRequestClose}
                    render={
                      <Link
                        search={(previous) => ({
                          ...previous,
                          agentKeyId: "",
                          domainId: "",
                          mailboxId: "",
                          mailboxView: "list",
                          organizationId: item.id,
                          section:
                            previous.mailboxId !== "" ||
                            previous.domainId !== ""
                              ? ""
                              : previous.section,
                        })}
                        to="/settings"
                      />
                    }
                  >
                    {item.name}
                  </DropdownMenuCheckboxItem>
                ))}
                {organizations.length > 0 && <DropdownMenuSeparator />}
                <DropdownMenuItem
                  nativeButton={false}
                  onSelect={onRequestClose}
                  variant="subtle-link"
                  render={
                    <Link
                      search={(previous) => ({
                        ...previous,
                        ...settingsDestinationSearch(
                          { organizationId: "", tab: "organization" },
                          teamId
                        ),
                      })}
                      to="/settings"
                    />
                  }
                >
                  <Icon icon={UserGroupIcon} size={14} />
                  Teams & invitations
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => {
                    setIsCreateTeamOpen(true);
                  }}
                >
                  <Icon icon={Add01Icon} size={14} />
                  Create team
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <OrganizationFormDialog
              open={isCreateTeamOpen}
              onOpenChange={setIsCreateTeamOpen}
            />
            {organizationsState.error && (
              <p role="alert" className="px-3 text-caption text-destructive">
                Could not load teams.
              </p>
            )}
            {(isTeamPending || team !== undefined) &&
              TEAM_SETTINGS_NAV.filter((item) =>
                lockedEnvironment
                  ? item.view === "overview"
                  : canAccessTeamSettingsView(item.view, canManage)
              ).map((item) => (
                <m.div
                  key={item.view}
                  layout="position"
                  transition={reorderLayoutTransition}
                >
                  {navigationLink(
                    item.title,
                    { organizationView: item.view, tab: "organization" },
                    tab === "organization" &&
                      organizationId !== "" &&
                      settingsTeamSection(organizationView) === item.view
                  )}
                  {item.view === "members" &&
                    navigationLink(
                      "Mailboxes",
                      { tab: "mailboxes" },
                      tab === "mailboxes" ||
                        (tab === "organization" &&
                          organizationView === "mailbox-defaults")
                    )}
                </m.div>
              ))}
          </SettingsSidebarGroup>
        </SettingsSidebarNavigation>
      )}
    </SettingsSidebarLayout>
  );
};
