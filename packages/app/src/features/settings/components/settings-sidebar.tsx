"use client";

import {
  Add01Icon,
  AiChat01Icon,
  ArrowDown01Icon,
  ArrowRight01Icon,
  ChartHistogramIcon,
  CodeIcon,
  CreditCardIcon,
  InboxIcon,
  Mail01Icon,
  PaintBoardIcon,
  Plug01Icon,
  Settings01Icon,
  UserGroupIcon,
  UserIcon,
} from "@hugeicons/core-free-icons";
import { SidebarNavItem } from "@quieter/app/features/navigation/components/sidebar-nav-item";
import {
  canUpdateSettingsTeam,
  fullOrganizationQueryOptions,
} from "@quieter/app/features/settings/components/organization-settings/domain";
import { OrganizationFormDialog } from "@quieter/app/features/settings/components/organization-settings/organization-form-dialog";
import { useSettingsLocation } from "@quieter/app/features/settings/components/settings-location-context";
import { useSettingsTeam } from "@quieter/app/features/settings/components/use-settings-team";
import { isDemoModeAvailable } from "@quieter/app/features/settings/domain/demo-mode-setting";
import {
  canAccessTeamSettingsView,
  settingsDestination,
  settingsTeamSection,
  TEAM_SETTINGS_NAV,
} from "@quieter/app/features/settings/domain/settings-destination";
import type { SettingsDestination } from "@quieter/app/features/settings/domain/settings-destination";
import { openSettings } from "@quieter/app/features/settings/domain/settings-location";
import { SETTINGS_NAV_TAB } from "@quieter/app/features/settings/domain/settings-navigation";
import { authClient } from "@quieter/app/lib/auth";
import { warmSettingsDestination } from "@quieter/app/lib/background-prefetch";
import { usePreviewPersona } from "@quieter/app/lib/preview-personas";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@quieter/ui/dropdown-menu";
import { Icon } from "@quieter/ui/icon";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Fragment, useState } from "react";
import type { ReactNode } from "react";

const SETTINGS_PERSONAL_NAV = [
  { tab: "account", title: "Account" },
  { tab: "billing", title: "Billing" },
  { tab: "overview", title: "Preferences" },
  { tab: "appearance", title: "Appearance" },
  { tab: "ai", title: "AI and memories" },
  { tab: "connectors", title: "Connected apps" },
] as const;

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

const SettingsSidebarGroup = ({
  children,
  title,
}: {
  children: ReactNode;
  title: string;
}) => (
  <div className="flex flex-col">
    <p className="mb-1 px-2.25 text-caption font-medium text-muted-fg">
      {title}
    </p>
    {children}
  </div>
);

export const SettingsSidebar = ({
  internalNavigation,
  searching,
}: {
  internalNavigation?: ReactNode;
  searching: boolean;
}) => {
  const queryClient = useQueryClient();
  const preview = usePreviewPersona();
  const [isCreateTeamOpen, setIsCreateTeamOpen] = useState(false);
  const { organizationId, organizationView, section, tab, ...location } =
    useSettingsLocation();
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
          tab: destination.tab,
        });
      }
    };
    return (
      <SidebarNavItem
        active={selected && !searching}
        activeSurfaceClassName="max-lg:hidden"
        entry={{ icon: SETTINGS_ICONS[title] ?? Settings01Icon, label: title }}
        disabled={disabled}
        key={title}
        aria-current={selected && !searching ? "page" : undefined}
        nativeButton={false}
        onFocus={warmDestinationData}
        onMouseEnter={warmDestinationData}
        onPointerDown={warmDestinationData}
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The shared Button renders an anchor through its render slot.
        role="link"
        render={
          <Link
            disabled={disabled}
            search={openSettings(settingsDestination(destination, teamId))}
            to="."
          />
        }
        variant="ghost"
      >
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <Icon
          aria-hidden
          className="lg:hidden"
          icon={ArrowRight01Icon}
          size={14}
          tone="muted"
        />
      </SidebarNavItem>
    );
  };
  return (
    <nav aria-label="Settings" className="space-y-5">
      <SettingsSidebarGroup title="Personal">
        {SETTINGS_PERSONAL_NAV.map((item) =>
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
                render={
                  <Link
                    search={openSettings({
                      connectorProvider: location.connectorProvider,
                      menu: location.menu,
                      organizationId: item.id,
                      organizationView,
                      section: location.mailboxId === "" ? section : "",
                      tab,
                    })}
                    to="."
                  />
                }
              >
                {item.name}
              </DropdownMenuCheckboxItem>
            ))}
            {organizations.length > 0 && <DropdownMenuSeparator />}
            <DropdownMenuItem
              nativeButton={false}
              variant="subtle-link"
              render={
                <Link search={openSettings({ tab: "organization" })} to="." />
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
          <p role="alert" className="px-2.25 text-caption text-destructive">
            Could not load teams.
          </p>
        )}
        {(isTeamPending || team !== undefined) &&
          TEAM_SETTINGS_NAV.filter((item) =>
            lockedEnvironment
              ? item.view === "overview"
              : canAccessTeamSettingsView(item.view, canManage)
          ).map((item) => (
            <Fragment key={item.view}>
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
            </Fragment>
          ))}
      </SettingsSidebarGroup>
    </nav>
  );
};
