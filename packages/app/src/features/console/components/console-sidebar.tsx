"use client";

import {
  Add01Icon,
  ArrowDown01Icon,
  ArrowLeftRightIcon,
  ArrowRight01Icon,
  ArrowUpRight01Icon,
  BanIcon,
  BookOpen01Icon,
  Cancel01Icon,
  ChartHistogramIcon,
  ComputerTerminal01Icon,
  Globe02Icon,
  InboxIcon,
  Key02Icon,
  Mail01Icon,
  Home01Icon,
  SidebarLeftIcon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { SidebarFooterLinks } from "@quieter/app/features/navigation/components/sidebar-footer-links";
import {
  SidebarMode,
  SidebarNavItem,
} from "@quieter/app/features/navigation/components/sidebar-nav-item";
import type { OrganizationSummary } from "@quieter/app/features/settings/components/organization-settings/domain";
import { OrganizationFormDialog } from "@quieter/app/features/settings/components/organization-settings/organization-form-dialog";
import { openSettings } from "@quieter/app/features/settings/domain/settings-location";
import { orpc } from "@quieter/app/lib/orpc";
import type { ConsoleView } from "@quieter/app/route-search";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@quieter/ui/collapsible";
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
import type { DesktopSidebarMode } from "@quieter/ui/workspace-sidebar";
import {
  WorkspaceSidebar,
  WorkspaceSidebarButton,
} from "@quieter/ui/workspace-sidebar";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { ProfileAvatar } from "../../../components/profile-avatar";
import { useSidebarPreferences } from "../../navigation/domain/sidebar-preferences";
import { consoleAccess } from "../domain/console-access";
import { consoleDocsUrl } from "../domain/documentation";
import { useWorkspacePreference } from "../domain/workspace-preference";
import { ConsoleTestEmail } from "./console-setup";

const groups = [
  {
    items: [
      { icon: Mail01Icon, label: "Emails", view: "emails" },
      {
        icon: ChartHistogramIcon,
        label: "Analytics",
        view: "delivery",
      },
      {
        icon: BanIcon,
        label: "Blocked recipients",
        view: "suppressions",
      },
    ],
    title: "Sending",
  },
  {
    items: [
      { icon: Globe02Icon, label: "Domains", view: "domains" },
      { icon: InboxIcon, label: "Mailboxes", view: "mailboxes" },
      { icon: UserGroupIcon, label: "Members", view: "members" },
    ],
    title: "Team",
  },
  {
    items: [{ icon: Key02Icon, label: "API keys", view: "api-keys" }],
    title: "Developers",
  },
] as const;

export const ConsoleSidebar = ({
  organization,
  teams,
  userId,
  canManage,
  hasSent,
  view,
  onNavigate,
  loadingPermissions,
  isMobileOpen,
  onMobileOpenChange,
}: {
  organization: OrganizationSummary | undefined;
  teams: OrganizationSummary[];
  userId: string;
  canManage: boolean;
  hasSent: boolean;
  view: ConsoleView;
  onNavigate: (view: ConsoleView) => void;
  loadingPermissions: boolean;
  isMobileOpen: boolean;
  onMobileOpenChange: (open: boolean) => void;
}) => {
  const pictures = useQuery(orpc.profilePictures.list.queryOptions());
  const teamPictures = new Map(
    pictures.data?.teams.map((team) => [
      team.organizationId,
      team.pictureId ?? (team.solo ? pictures.data?.accountPictureId : null),
    ])
  );
  const activePictureId = organization && teamPictures.get(organization.id);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const [creating, setCreating] = useState(false);
  const { preferences, updatePreferences } = useSidebarPreferences(userId);
  const { showShortcut } = useWorkspacePreference(userId);
  const router = useRouter();
  const from = useLocation({ select: (location) => location.href });
  const collapsed = preferences.collapsed === true;
  const gettingStarted = view === "start" || view === "setup";
  const toggleLabel = collapsed ? "Expand sidebar" : "Collapse sidebar";
  return (
    <>
      <WorkspaceSidebar
        label="Console sidebar"
        isMobileOpen={isMobileOpen}
        onMobileOpenChange={onMobileOpenChange}
        rail={{
          collapsed,
          onResize: (next) => {
            updatePreferences((current) => ({
              ...current,
              collapsed: next.collapsed,
              width: next.width ?? current.width,
            }));
          },
          width: preferences.width,
        }}
      >
        {(close, mode: DesktopSidebarMode | "standard" = "standard") => {
          const rail = mode === "rail";
          const teamIcon = organization ? (
            <ProfileAvatar
              size={rail ? "rail" : "xs"}
              pictureId={activePictureId}
              fallbackLabel={
                new Intl.Segmenter()
                  .segment(organization.name.trim())
                  .containing(0)
                  ?.segment.toUpperCase() ?? "?"
              }
            />
          ) : (
            <span className="grid size-6.5 place-items-center">
              <Icon icon={ComputerTerminal01Icon} />
            </span>
          );
          const trigger = (
            <DropdownMenuTrigger
              nativeButton
              aria-label={`Console, ${organization?.name ?? "Choose team"}, switch team`}
              render={
                <WorkspaceSidebarButton mode={mode} treatment="switcher" />
              }
            >
              {rail && teamIcon}
              {!rail && (
                <span className="flex min-w-0 flex-col items-start gap-0.5">
                  <span className="flex items-center gap-1">
                    {teamIcon}
                    Console
                    <Icon icon={ArrowDown01Icon} tone="muted" size={12} />
                  </span>
                  <span className="max-w-full truncate text-caption font-normal text-muted-fg">
                    {organization?.name ?? "Choose team"}
                  </span>
                </span>
              )}
            </DropdownMenuTrigger>
          );
          const toggle =
            mode === "standard" ? undefined : (
              <IconButtonTooltip label={toggleLabel}>
                <Button
                  ref={toggleRef}
                  aria-label={toggleLabel}
                  aria-expanded={!collapsed}
                  size={rail ? "icon" : "icon-sm"}
                  variant="ghost"
                  onClick={(event) => {
                    updatePreferences((current) => ({
                      ...current,
                      collapsed: !collapsed,
                    }));
                    if (event.detail === 0) {
                      requestAnimationFrame(() =>
                        toggleRef.current?.focus({ preventScroll: true })
                      );
                    }
                  }}
                >
                  <Icon icon={SidebarLeftIcon} />
                </Button>
              </IconButtonTooltip>
            );
          return (
            <SidebarMode value={mode}>
              <div
                className={cn("relative z-10 flex min-h-0 flex-1 flex-col", {
                  "px-3.5 pt-7 pb-4": mode === "expanded",
                  "px-4 pt-8 pb-4.5": rail,
                  "px-4 py-6": mode === "standard",
                })}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <div className="relative min-w-0 flex-1 rounded-md hover:bg-control-hover">
                    <DropdownMenu>
                      {rail ? (
                        <IconButtonTooltip label="Switch team">
                          <span className="w-8">{trigger}</span>
                        </IconButtonTooltip>
                      ) : (
                        trigger
                      )}
                      <DropdownMenuContent
                        align="start"
                        size="compact"
                        className="w-68"
                      >
                        <p className="px-2 py-1 text-caption font-medium text-muted-fg">
                          Teams
                        </p>
                        {teams.map((team) => (
                          <DropdownMenuCheckboxItem
                            key={team.id}
                            checked={team.id === organization?.id}
                            closeOnSelect
                            render={
                              <Link
                                to="/console"
                                search={{ organizationId: team.id }}
                              />
                            }
                            onClick={close}
                          >
                            <ProfileAvatar
                              pictureId={teamPictures.get(team.id)}
                              size="xs"
                              fallbackLabel={
                                new Intl.Segmenter()
                                  .segment(team.name.trim())
                                  .containing(0)
                                  ?.segment.toUpperCase() ?? "?"
                              }
                            />
                            <span className="truncate">{team.name}</span>
                          </DropdownMenuCheckboxItem>
                        ))}
                        <DropdownMenuSeparator />
                        <div className="grid grid-cols-2">
                          <DropdownMenuItem
                            onSelect={() => {
                              close?.();
                              setCreating(true);
                            }}
                          >
                            <Icon icon={Add01Icon} />
                            Create team
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            render={<Link to="/" search={{ open: "mail" }} />}
                            variant="subtle-link"
                          >
                            <span className="ml-auto">Open Mail</span>
                            <Icon icon={ArrowRight01Icon} tone="muted" />
                          </DropdownMenuItem>
                        </div>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                  {!rail && toggle}
                  {close && (
                    <IconButtonTooltip label="Close Console menu">
                      <Button
                        aria-label="Close Console menu"
                        onClick={close}
                        size="icon-sm"
                        variant="ghost"
                      >
                        <Icon icon={Cancel01Icon} />
                      </Button>
                    </IconButtonTooltip>
                  )}
                </div>
                {organization && !loadingPermissions && (
                  <nav
                    aria-label="Console"
                    className={cn(
                      "flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto",
                      { "mt-1.5": !hasSent, "mt-5": hasSent }
                    )}
                  >
                    {canManage &&
                      (hasSent ? (
                        <ConsoleTestEmail
                          key={organization.id}
                          canManage
                          mode={mode}
                          organizationId={organization.id}
                          onNavigate={(next) => {
                            close?.();
                            onNavigate(next);
                          }}
                        />
                      ) : (
                        <SidebarNavItem
                          entry={{
                            icon: Home01Icon,
                            label: "Get started",
                          }}
                          active={gettingStarted}
                          aria-current={gettingStarted ? "page" : undefined}
                          onClick={() => {
                            close?.();
                            onNavigate("start");
                          }}
                        >
                          Get started
                        </SidebarNavItem>
                      ))}
                    {groups.map((group) => (
                      <Collapsible
                        className="shrink-0"
                        defaultOpen
                        key={group.title + mode}
                      >
                        {!rail && (
                          <div className="flex h-6 items-center px-2.5">
                            <CollapsibleTrigger variant="navigation">
                              {group.title}
                            </CollapsibleTrigger>
                          </div>
                        )}
                        <CollapsiblePanel>
                          {group.items.map((item) => {
                            if (
                              !canManage &&
                              consoleAccess[item.view] === "admin"
                            ) {
                              return null;
                            }
                            const active = view === item.view;
                            return (
                              <SidebarNavItem
                                key={item.view}
                                entry={item}
                                active={active}
                                aria-current={active ? "page" : undefined}
                                nativeButton={false}
                                // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The render slot supplies an anchor.
                                role="link"
                                onClick={close}
                                render={
                                  <Link
                                    to="/console"
                                    search={{
                                      organizationId: organization.id,
                                      view: item.view,
                                    }}
                                  />
                                }
                              >
                                {item.label}
                              </SidebarNavItem>
                            );
                          })}
                          {group.title === "Developers" && consoleDocsUrl && (
                            <SidebarNavItem
                              entry={{
                                icon: BookOpen01Icon,
                                label: "Documentation",
                              }}
                              nativeButton={false}
                              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The render slot supplies an anchor.
                              role="link"
                              render={
                                <a
                                  aria-label="Documentation"
                                  href={consoleDocsUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                />
                              }
                            >
                              Documentation
                              <Icon
                                icon={ArrowUpRight01Icon}
                                className="ml-auto"
                                tone="muted"
                              />
                            </SidebarNavItem>
                          )}
                        </CollapsiblePanel>
                      </Collapsible>
                    ))}
                  </nav>
                )}
                <div className="mt-auto flex flex-col pt-3">
                  {showShortcut && (
                    <SidebarNavItem
                      entry={{ icon: Mail01Icon, label: "Open Mail" }}
                      nativeButton={false}
                      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The render slot supplies an anchor.
                      role="link"
                      render={<Link to="/" search={{ open: "mail" }} />}
                    >
                      Open Mail
                      <Icon
                        className="ml-auto"
                        icon={ArrowLeftRightIcon}
                        tone="muted"
                      />
                    </SidebarNavItem>
                  )}
                  <SidebarFooterLinks
                    expand={rail ? toggle : undefined}
                    organizationId={organization?.id}
                    onRequestClose={close}
                    onCustomize={() => {
                      close?.();
                      void router.navigate({
                        search: openSettings({
                          organizationId: organization?.id,
                          section: "workspace-shortcut",
                          tab: "overview",
                        }),
                        to: ".",
                      });
                    }}
                  />
                </div>
              </div>
            </SidebarMode>
          );
        }}
      </WorkspaceSidebar>
      <OrganizationFormDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={(organizationId) => {
          if (router.state.location.href === from) {
            void router.navigate({
              search: { organizationId },
              to: "/console",
            });
          }
        }}
      />
    </>
  );
};
