"use client";

import {
  ArrowLeftRightIcon,
  Cancel01Icon,
  Calendar03Icon,
  ComputerTerminal01Icon,
  Edit01Icon,
  SidebarLeftIcon,
  FlashIcon,
  NoteEditIcon,
  SlidersHorizontalIcon,
} from "@hugeicons/core-free-icons";
import { LoadingState } from "@quieter/app/components/loading-page";
import { mailFeatures } from "@quieter/app/env";
import { useWorkspacePreference } from "@quieter/app/features/console/domain/workspace-preference";
import { ShortcutHint } from "@quieter/app/features/hotkeys/components/shortcut-hint";
import {
  APP_SHORTCUT_EVENT_OPTIONS,
  claimAppShortcut,
} from "@quieter/app/features/hotkeys/domain/hotkey-guards";
import { KEYBOARD_SHORTCUTS } from "@quieter/app/features/hotkeys/domain/keyboard-shortcuts";
import type { MailboxWorkspaceView } from "@quieter/app/features/mailbox/domain/mailbox-workspace-view";
import {
  isUnifiedMailboxIncluded,
  useUnifiedInboxPreferences,
} from "@quieter/app/features/mailbox/domain/unified-inbox";
import { MailboxSwitcherDropdown } from "@quieter/app/features/navigation/components/mailbox-switcher";
import type { MailboxSwitcherOrder } from "@quieter/app/features/navigation/components/mailbox-switcher";
import { SidebarLabelNav } from "@quieter/app/features/navigation/components/sidebar-label-nav";
import {
  getSidebarMailItems,
  SidebarMailboxNav,
} from "@quieter/app/features/navigation/components/sidebar-mailbox-nav";
import {
  SidebarMode,
  SidebarNavItem,
} from "@quieter/app/features/navigation/components/sidebar-nav-item";
import type { TeamEnvironment } from "@quieter/app/features/settings/components/organization-settings/team-environment";
import { useCharacterShortcutsEnabled } from "@quieter/app/features/settings/domain/shortcut-hints-setting";
import {
  prefetchSnippets,
  scheduleBackgroundPrefetch,
  warmCalendarDestination,
} from "@quieter/app/lib/background-prefetch";
import type { MailboxCategory } from "@quieter/app/lib/mail";
import { managedRulesQueryOptions } from "@quieter/app/lib/managed-mailbox-organization-query";
import { orpc } from "@quieter/app/lib/orpc";
import { usePreviewPersona } from "@quieter/app/lib/preview-personas";
import { isSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import { mailboxSearchSchema } from "@quieter/app/route-search";
import type { MailboxCapabilities } from "@quieter/mail/data-plane";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@quieter/ui/collapsible";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { reorderLayoutTransition } from "@quieter/ui/reorder-motion";
import {
  sidebarLabelMotionClassName,
  WorkspaceSidebar,
  WorkspaceSidebarButton,
} from "@quieter/ui/workspace-sidebar";
import type { SidebarSize } from "@quieter/ui/workspace-sidebar";
import { useHotkey } from "@tanstack/react-hotkeys";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useRouter } from "@tanstack/react-router";
import { LayoutGroup, LazyMotion, domMax, m } from "motion/react";
import { use, useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { prefetchCalendarWorkspace } from "../../calendar/domain/calendar-prefetch";
import {
  SIDEBAR_MAIL,
  SIDEBAR_SECTIONS,
  SIDEBAR_TOOLS,
  orderSidebarEntries,
  updateSidebarEntryOrder,
  useSidebarPreferences,
} from "../domain/sidebar-preferences";
import type {
  SidebarEntry,
  SidebarSection,
} from "../domain/sidebar-preferences";
import {
  SidebarContextActions,
  SidebarContextMenu,
} from "./sidebar-context-menu";
import { SidebarCustomizeDialog } from "./sidebar-customize-dialog";
import { SidebarFooterLinks } from "./sidebar-footer-links";
import { SidebarMailboxNavItem } from "./sidebar-mailbox-nav-item";
import {
  SidebarCustomizeMotionContext,
  SidebarSectionItems,
} from "./sidebar-section-items";
import { UnifiedSidebarLabelNav } from "./unified-sidebar-label-nav";

const CALENDAR_PREFETCH_TIMEOUT_MS = 30_000;

type MailSidebarProps = {
  accountLabel?: string;
  userId: string;
  allInboxesActive?: boolean;
  embedded?: boolean;
  isLoadingMailboxes?: boolean;
  groups: {
    id: string;
    lockedEnvironment?: TeamEnvironment;
    kind: "division" | "organization" | "unassigned";
    mailboxes: {
      archived?: boolean;
      capabilities: MailboxCapabilities;
      connectionStatus: "connected" | "needs_reconnect";
      divisionName?: string | null;
      grantRole?: "manager" | "reader" | "responder" | null;
      id: string;
      importantMailEnabled?: boolean;
      emailAddress: string;
      displayName: string | null;
      senderDomain: string | null;
      groupName: string;
      provider: "api" | "gmail" | "managed";
      unreadNonSpamCount: number;
    }[];
    name: string;
  }[];
  selectedMailboxId: string | null;
  selectedMailboxProvider: "api" | "gmail" | "managed" | null;
  selectedMailbox: MailboxCategory | null;
  selectedView?: MailboxWorkspaceView;
  isSnippetMailbox: boolean;
  onReorderMailboxSwitcher: (order: MailboxSwitcherOrder) => void;
  onReconnectMailbox: (mailbox: { emailAddress: string; id: string }) => void;
  onSelectMailbox: (mailbox: MailboxCategory) => void;
  onSelectMailboxId: (mailboxId: string) => void;
  onSearch: (query: string) => void;
  onComposeNewMail: () => void;
  onManageLabels: (mailboxId?: string) => void;
  onSelectView: (view: MailboxWorkspaceView) => void;
  reconnectingMailboxId: string | null;
  searchQuery: string;
  isMobileOpen: boolean;
  onMobileOpenChange: (open: boolean) => void;
};

type SidebarContentProps = Omit<
  MailSidebarProps,
  "isMobileOpen" | "onMobileOpenChange"
> & {
  onRequestClose?: () => void;
  collapsed?: boolean;
  onToggleSidebar?: () => void;
  switcherSide?: "bottom" | "right";
};

const SidebarInboxSection = ({
  allInboxesActive = false,
  userId,
  embedded,
  excludedIds,
  groups,
  onComposeNewMail,
  onManageLabels,
  onRequestClose,
  onSearch,
  onSelectMailbox,
  isSnippetMailbox,
  searchQuery,
  selectedMailbox,
  selectedMailboxId,
  selectedMailboxProvider,
  selectedView,
  customizing,
  setCustomizing,
}: Pick<
  SidebarContentProps,
  | "allInboxesActive"
  | "userId"
  | "embedded"
  | "groups"
  | "onComposeNewMail"
  | "onManageLabels"
  | "onRequestClose"
  | "onSearch"
  | "onSelectMailbox"
  | "isSnippetMailbox"
  | "searchQuery"
  | "selectedMailbox"
  | "selectedMailboxId"
  | "selectedMailboxProvider"
  | "selectedView"
> & {
  customizing: boolean;
  excludedIds: readonly string[];
  setCustomizing: (open: boolean) => void;
}) => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const mailboxes = groups.flatMap((group) => group.mailboxes);
  const mode = use(SidebarMode);
  const rail = mode === "rail";
  const mailboxItems = getSidebarMailItems(
    selectedMailboxProvider,
    allInboxesActive
      ? mailboxes.some((mailbox) =>
          isUnifiedMailboxIncluded(mailbox, excludedIds, "important")
        )
      : mailboxes.find((mailbox) => mailbox.id === selectedMailboxId)
          ?.importantMailEnabled !== false
  );
  const { preferences, updatePreferences } = useSidebarPreferences(userId);
  const [labelItems, setLabelItems] = useState<
    Record<string, readonly SidebarEntry[]>
  >({});
  const labelOrderKey = allInboxesActive
    ? "labels:all"
    : `labels:mailbox:${selectedMailboxId ?? ""}`;
  const labelLayout = {
    more: preferences.more[labelOrderKey],
    order: preferences.order[labelOrderKey],
  };
  const reportLabelItems = useCallback(
    (items: readonly SidebarEntry[]) => {
      setLabelItems((current) => {
        const previous = current[labelOrderKey];
        if (
          previous?.length === items.length &&
          items.every(
            (item, index) =>
              item.id === previous[index]?.id &&
              item.label === previous[index]?.label &&
              item.color === previous[index]?.color
          )
        ) {
          return current;
        }
        return { ...current, [labelOrderKey]: items };
      });
    },
    [labelOrderKey]
  );
  const preview = usePreviewPersona();
  const fetchCalendar = useCallback(async () => {
    await warmCalendarDestination({
      isSandboxMode: preview !== null,
      queryClient,
      userId,
    });
  }, [preview, queryClient, userId]);
  const fetchSnippets = useCallback(async () => {
    await prefetchSnippets({
      isSandboxMode: preview !== null,
      mailboxId: selectedMailboxId,
      queryClient,
    });
  }, [preview, queryClient, selectedMailboxId]);
  const fetchActions = useCallback(async () => {
    if (
      selectedMailboxId === null ||
      isSandboxMailboxId(selectedMailboxId) ||
      (selectedMailboxProvider !== "gmail" &&
        selectedMailboxProvider !== "managed") ||
      preview !== null
    ) {
      return;
    }
    await Promise.allSettled([
      queryClient.query({
        ...managedRulesQueryOptions(selectedMailboxId),
        gcTime: Infinity,
      }),
      queryClient.query(
        orpc.mailAgent.list.queryOptions({
          gcTime: Infinity,
          input: { mailboxId: selectedMailboxId },
        })
      ),
    ]);
  }, [preview, queryClient, selectedMailboxId, selectedMailboxProvider]);
  // Fetch the tools while mail is idle so they open without a loading state.
  useEffect(
    () =>
      scheduleBackgroundPrefetch(queryClient, async (signal) => {
        await fetchSnippets();
        if (!signal.aborted) {
          await Promise.allSettled([fetchActions(), fetchCalendar()]);
        }
      }),
    [fetchActions, fetchCalendar, fetchSnippets, queryClient]
  );
  const preloadCalendar = () => {
    if (preview === null && userId !== "preview") {
      void prefetchCalendarWorkspace(queryClient, {
        route: mailboxSearchSchema.parse(router.state.location.search),
        signal: AbortSignal.timeout(CALENDAR_PREFETCH_TIMEOUT_MS),
        userId,
      });
    }
  };
  const preloadSnippets = () => {
    void fetchSnippets();
  };
  const preloadActions = () => {
    void fetchActions();
  };
  const selectedMailboxGrantRole = groups
    .flatMap((group) => group.mailboxes)
    .find((mailbox) => mailbox.id === selectedMailboxId)?.grantRole;
  const handleComposeNewMail = () => {
    onComposeNewMail();
    onRequestClose?.();
  };
  const automationsActive =
    !isSnippetMailbox &&
    (selectedView === "actions" || selectedView === "rules");
  const toolItems = [
    {
      content: (
        <SidebarMailboxNavItem
          active={isSnippetMailbox}
          aria-current={isSnippetMailbox ? "page" : undefined}
          entry={{ icon: NoteEditIcon, label: "Snippets" }}
          mailboxSearch={{
            mailbox: "snippets",
            mailboxId: selectedMailboxId,
            messageId: null,
            threadId: null,
            view: "inbox",
            workspace: null,
          }}
          onClick={onRequestClose}
          onFocus={preloadSnippets}
          onMouseEnter={preloadSnippets}
          onPointerDown={preloadSnippets}
          type="button"
          variant="ghost"
        >
          Snippets
        </SidebarMailboxNavItem>
      ),
      icon: NoteEditIcon,
      id: "snippets",
      label: "Snippets",
    },
    ...(mailFeatures.assistant &&
    !allInboxesActive &&
    (selectedMailboxProvider === "gmail" ||
      selectedMailboxProvider === "managed")
      ? [
          {
            content: (
              <SidebarMailboxNavItem
                active={automationsActive}
                aria-current={automationsActive ? "page" : undefined}
                entry={{ icon: FlashIcon, label: "Automations" }}
                mailboxSearch={{
                  mailbox: "inbox",
                  mailboxId: selectedMailboxId,
                  messageId: null,
                  threadId: null,
                  view: "actions",
                  workspace: null,
                }}
                onClick={onRequestClose}
                onFocus={preloadActions}
                onMouseEnter={preloadActions}
                onPointerDown={preloadActions}
                type="button"
                variant="ghost"
              >
                Automations
              </SidebarMailboxNavItem>
            ),
            icon: FlashIcon,
            id: "actions",
            label: "Automations",
          },
        ]
      : []),
  ];
  const handleSetCounts = (ids: readonly string[], enabled: boolean) => {
    updatePreferences((current) => ({
      ...current,
      countEntries: enabled
        ? [...new Set([...current.countEntries, ...ids])]
        : current.countEntries.filter((id) => !ids.includes(id)),
    }));
  };
  const sections: (SidebarSection & { content: ReactNode })[] = [];
  const compose = (
    <WorkspaceSidebarButton
      mode={mode}
      treatment="primary"
      aria-label={rail ? "Compose" : undefined}
      disabled={
        !selectedMailboxId ||
        embedded === true ||
        selectedMailboxProvider === "api" ||
        (allInboxesActive
          ? !groups.some((group) =>
              group.mailboxes.some(
                (mailbox) =>
                  mailbox.provider !== "api" &&
                  mailbox.connectionStatus === "connected" &&
                  mailbox.grantRole !== "reader"
              )
            )
          : selectedMailboxGrantRole === "reader")
      }
      onClick={handleComposeNewMail}
      onFocus={preloadSnippets}
      onMouseEnter={preloadSnippets}
      onPointerDown={(event) => {
        if (event.button !== 0) {
          event.preventDefault();
          return;
        }
        preloadSnippets();
      }}
      type="button"
    >
      <Icon icon={Edit01Icon} />
      {!rail && <span className={sidebarLabelMotionClassName}>Compose</span>}
      {!rail &&
      embedded !== true &&
      selectedMailboxProvider !== "api" &&
      selectedMailboxId ? (
        <ShortcutHint className="ml-auto" shortcutId="compose" />
      ) : null}
    </WorkspaceSidebarButton>
  );
  sections.push({
    content: rail ? (
      <IconButtonTooltip label="Compose">{compose}</IconButtonTooltip>
    ) : (
      compose
    ),
    icon: Edit01Icon,
    id: "compose",
    label: "Compose",
  });
  if (embedded !== true) {
    const calendarEntry = {
      icon: Calendar03Icon,
      id: "calendar",
      label: "Calendar",
    };
    sections.push({
      ...calendarEntry,
      content: (
        <SidebarMailboxNavItem
          entry={calendarEntry}
          mailboxSearch={{
            mailboxId: selectedMailboxId,
            workspace: "calendar",
          }}
          onClick={onRequestClose}
          onFocus={preloadCalendar}
          onMouseEnter={preloadCalendar}
          onPointerDown={preloadCalendar}
          replace={false}
        >
          Calendar
        </SidebarMailboxNavItem>
      ),
    });
  }
  const mailLayout = {
    more: preferences.more[SIDEBAR_MAIL],
    order: preferences.order[SIDEBAR_MAIL],
  };
  sections.push({
    content: (
      <SidebarMailboxNav
        allInboxesActive={allInboxesActive}
        userId={userId}
        mailboxes={mailboxes}
        countEntries={preferences.countEntries}
        onSetCounts={handleSetCounts}
        layout={mailLayout}
        embedded={embedded === true}
        mailboxId={selectedMailboxId}
        mailboxItems={mailboxItems}
        onRequestClose={onRequestClose}
        onSelectMailbox={onSelectMailbox}
        selectedMailbox={selectedMailbox}
      />
    ),
    group: { items: mailboxItems, layout: mailLayout, orderKey: SIDEBAR_MAIL },
    id: SIDEBAR_MAIL,
    label: "Mail",
  });
  if (embedded !== true && selectedMailboxId !== null) {
    const toolLayout = {
      more: preferences.more[SIDEBAR_TOOLS],
      order: preferences.order[SIDEBAR_TOOLS],
    };
    sections.push({
      content: (
        <Collapsible defaultOpen className="w-full">
          <div className="flex h-6 items-center px-2.5">
            <CollapsibleTrigger variant="navigation">Tools</CollapsibleTrigger>
          </div>
          <CollapsiblePanel>
            <nav aria-label="Mail tools" className="flex flex-col">
              <SidebarSectionItems
                items={toolItems}
                layout={toolLayout}
                renderItem={(item) => item.content}
                sectionLabel="Tools"
              />
            </nav>
          </CollapsiblePanel>
        </Collapsible>
      ),
      group: { items: toolItems, layout: toolLayout, orderKey: SIDEBAR_TOOLS },
      id: SIDEBAR_TOOLS,
      label: "Tools",
    });
  }
  if (allInboxesActive || selectedMailboxProvider !== "api") {
    const mailboxProvider =
      selectedMailboxProvider === "managed" ? "managed" : "gmail";
    sections.push({
      content: allInboxesActive ? (
        <UnifiedSidebarLabelNav
          layout={labelLayout}
          onItemsChange={reportLabelItems}
          groups={groups}
          selectedMailbox={selectedMailbox}
          mailboxId={selectedMailboxId}
          onRequestClose={onRequestClose}
          userId={userId}
          searchQuery={searchQuery}
        />
      ) : (
        <SidebarLabelNav
          layout={labelLayout}
          onItemsChange={reportLabelItems}
          canManage={
            embedded !== true &&
            (selectedMailboxProvider === "gmail" ||
              selectedMailboxGrantRole === "manager")
          }
          mailboxId={selectedMailboxId}
          mailboxProvider={mailboxProvider}
          embedded={embedded === true}
          onRequestClose={onRequestClose}
          onManageLabels={onManageLabels}
          selectedMailbox={selectedMailbox}
          onSearch={(query) => {
            onSearch(query);
            onRequestClose?.();
          }}
          searchQuery={searchQuery}
        />
      ),
      group: {
        items: labelItems[labelOrderKey] ?? [],
        layout: labelLayout,
        orderKey: labelOrderKey,
      },
      id: "labels",
      label: "Labels",
    });
  }

  return (
    <>
      <LazyMotion features={domMax}>
        <LayoutGroup>
          <SidebarCustomizeMotionContext value={customizing}>
            <m.div
              className={cn(
                "relative flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto",
                {
                  "mt-2": mode === "expanded",
                  "mt-3 p-1": mode === "standard",
                  "mt-4": rail,
                }
              )}
              layoutScroll
            >
              {orderSidebarEntries(
                sections,
                preferences.order[SIDEBAR_SECTIONS]
              ).map((section) => {
                const expandedOnly =
                  section.group !== undefined && section.id !== SIDEBAR_MAIL;
                return (
                  <m.div
                    key={section.id}
                    className={cn("shrink-0", {
                      "flex justify-center": rail && !section.group,
                      [sidebarLabelMotionClassName]: expandedOnly,
                    })}
                    hidden={rail && expandedOnly}
                    layout="position"
                    transition={reorderLayoutTransition}
                  >
                    {section.content}
                  </m.div>
                );
              })}
            </m.div>
          </SidebarCustomizeMotionContext>
        </LayoutGroup>
      </LazyMotion>
      <SidebarCustomizeDialog
        open={customizing}
        onOpenChange={setCustomizing}
        sections={sections}
        preferences={preferences}
        onSetCounts={
          embedded !== true && (selectedMailboxId !== null || allInboxesActive)
            ? handleSetCounts
            : undefined
        }
        onMove={({ group, ids, moreEntry }) => {
          updatePreferences((current) => {
            const savedMore = current.more[group] ?? [];
            const more = new Set(savedMore);
            if (moreEntry?.nested === true) {
              more.add(moreEntry.id);
            } else if (moreEntry !== undefined) {
              more.delete(moreEntry.id);
            }
            return {
              ...current,
              more:
                moreEntry === undefined
                  ? current.more
                  : { ...current.more, [group]: [...more] },
              order: {
                ...current.order,
                [group]: updateSidebarEntryOrder(ids, current.order[group]),
              },
            };
          });
        }}
      />
    </>
  );
};

const sidebarShortcut = KEYBOARD_SHORTCUTS.find(
  (shortcut) => shortcut.id === "toggle-sidebar"
);

const SidebarContent = ({
  accountLabel,
  collapsed = false,
  onToggleSidebar,
  allInboxesActive = false,
  userId,
  embedded = false,
  groups,
  isLoadingMailboxes = false,
  onComposeNewMail,
  onManageLabels,
  onReorderMailboxSwitcher,
  onReconnectMailbox,
  onRequestClose,
  onSelectMailbox,
  isSnippetMailbox,
  onSelectMailboxId,
  onSelectView,
  onSearch,
  reconnectingMailboxId,
  searchQuery,
  selectedMailboxId,
  selectedMailbox,
  selectedMailboxProvider,
  selectedView,
  switcherSide = "right",
}: SidebarContentProps) => {
  const mode = use(SidebarMode);
  const rail = mode === "rail";
  const [customizing, setCustomizing] = useState(false);
  const { showShortcut } = useWorkspacePreference(userId);
  const organizationId = allInboxesActive
    ? undefined
    : groups.find(
        (group) =>
          group.kind === "organization" &&
          group.mailboxes.some((mailbox) => mailbox.id === selectedMailboxId)
      )?.id;
  const handleCustomize = useCallback(() => {
    setCustomizing(true);
  }, []);
  const { excludedIds } = useUnifiedInboxPreferences(userId);
  const handleSelectMailboxId = (mailboxId: string) => {
    onSelectMailboxId(mailboxId);
    onRequestClose?.();
  };

  const handleSelectView = (view: MailboxWorkspaceView) => {
    onSelectView(view);
    onRequestClose?.();
  };

  const toggleRef = useRef<HTMLButtonElement>(null);
  const characterShortcutsEnabled = useCharacterShortcutsEnabled();
  const toggleKey =
    characterShortcutsEnabled && onToggleSidebar
      ? sidebarShortcut?.keys[0]
      : undefined;
  useHotkey(
    toggleKey,
    (event) => {
      if (
        !event.repeat &&
        toggleRef.current?.checkVisibility() === true &&
        claimAppShortcut(event)
      ) {
        onToggleSidebar?.();
      }
    },
    { ...APP_SHORTCUT_EVENT_OPTIONS, ignoreInputs: true }
  );
  const toggleLabel = collapsed ? "Expand sidebar" : "Collapse sidebar";
  const toggle = onToggleSidebar && (
    <div className="shrink-0 transition-opacity duration-(--app-motion-duration-feedback) motion-reduce:transition-none motion-safe:starting:opacity-0">
      <IconButtonTooltip
        label={toggleLabel}
        shortcut={<ShortcutHint shortcutId="toggle-sidebar" variant="keycap" />}
      >
        <Button
          aria-label={toggleLabel}
          aria-expanded={!collapsed}
          aria-keyshortcuts={toggleKey?.key}
          ref={toggleRef}
          onClick={(event) => {
            onToggleSidebar();
            if (event.detail === 0) {
              requestAnimationFrame(() =>
                toggleRef.current?.focus({ preventScroll: true })
              );
            }
          }}
          size={rail ? "icon" : "icon-sm"}
          variant="ghost"
        >
          <Icon aria-hidden icon={SidebarLeftIcon} />
        </Button>
      </IconButtonTooltip>
    </div>
  );
  return (
    <SidebarContextActions.Provider value={handleCustomize}>
      <SidebarContextMenu className="relative z-10 flex min-h-0 flex-1 flex-col">
        <div
          className={cn("flex min-h-0 flex-1 flex-col", {
            "px-3.5 pt-7 pb-4": mode === "expanded",
            "px-4 pt-8 pb-4.5": rail,
            "px-4 py-6": mode === "standard",
          })}
        >
          <div
            className={cn("flex min-w-0 gap-2", {
              "items-center": mode !== "standard",
              "items-start px-1": mode === "standard",
            })}
          >
            <MailboxSwitcherDropdown
              accountLabel={accountLabel}
              organizationId={organizationId}
              allInboxesActive={allInboxesActive}
              isLoading={isLoadingMailboxes}
              onSelectAllInboxes={
                embedded
                  ? undefined
                  : () => {
                      handleSelectView("all-inboxes");
                    }
              }
              embedded={embedded}
              groups={groups}
              onReorderMailboxSwitcher={onReorderMailboxSwitcher}
              onReconnectMailbox={onReconnectMailbox}
              onSelectMailboxId={handleSelectMailboxId}
              reconnectingMailboxId={reconnectingMailboxId}
              selectedMailboxId={selectedMailboxId}
              side={switcherSide}
              unifiedInboxExcludedIds={excludedIds}
            />

            {!rail && toggle}
            {embedded && (
              <IconButtonTooltip label="Customize sidebar">
                <Button
                  aria-label="Customize sidebar"
                  onClick={handleCustomize}
                  size="icon-sm"
                  variant="ghost"
                >
                  <Icon aria-hidden icon={SlidersHorizontalIcon} />
                </Button>
              </IconButtonTooltip>
            )}

            {onRequestClose && (
              <IconButtonTooltip label="Close sidebar">
                <Button
                  aria-label="Close sidebar"
                  className="lg:hidden"
                  onClick={onRequestClose}
                  size="icon-sm"
                  type="button"
                  variant="ghost"
                >
                  <Icon aria-hidden icon={Cancel01Icon} />
                </Button>
              </IconButtonTooltip>
            )}
          </div>

          {isLoadingMailboxes &&
          selectedMailboxId === null &&
          !allInboxesActive ? (
            <LoadingState label="Loading mailboxes" />
          ) : (
            <SidebarInboxSection
              customizing={customizing}
              setCustomizing={setCustomizing}
              userId={userId}
              allInboxesActive={allInboxesActive}
              embedded={embedded}
              excludedIds={excludedIds}
              groups={groups}
              onComposeNewMail={onComposeNewMail}
              onManageLabels={(sourceMailboxId) => {
                onManageLabels(sourceMailboxId);
                onRequestClose?.();
              }}
              onRequestClose={onRequestClose}
              onSearch={onSearch}
              onSelectMailbox={onSelectMailbox}
              isSnippetMailbox={isSnippetMailbox}
              searchQuery={searchQuery}
              selectedMailbox={selectedMailbox}
              selectedMailboxId={selectedMailboxId}
              selectedMailboxProvider={selectedMailboxProvider}
              selectedView={selectedView}
            />
          )}

          {!embedded && (
            <div
              className={cn("mt-auto", {
                "p-1": mode === "standard",
              })}
            >
              {mailFeatures.managed && showShortcut && (
                <SidebarNavItem
                  entry={{
                    icon: ComputerTerminal01Icon,
                    label: "Open Console",
                  }}
                  nativeButton={false}
                  onClick={onRequestClose}
                  render={<Link search={{ organizationId }} to="/console" />}
                  // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The shared Button renders an anchor through its render slot.
                  role="link"
                >
                  Open Console
                  <Icon
                    aria-hidden
                    className="ml-auto"
                    icon={ArrowLeftRightIcon}
                    tone="muted"
                  />
                </SidebarNavItem>
              )}
              <SidebarFooterLinks
                expand={rail ? toggle : undefined}
                onRequestClose={onRequestClose}
                onCustomize={handleCustomize}
              />
            </div>
          )}
        </div>
      </SidebarContextMenu>
    </SidebarContextActions.Provider>
  );
};

export const MailSidebar = ({
  isMobileOpen,
  onMobileOpenChange,
  ...sidebarProps
}: MailSidebarProps) => {
  const { preferences, updatePreferences } = useSidebarPreferences(
    sidebarProps.userId
  );
  const collapsed = preferences.collapsed === true;
  const resizeSidebar = (next: SidebarSize) => {
    updatePreferences((current) => ({
      ...current,
      collapsed: next.collapsed,
      width: next.width ?? current.width,
    }));
  };
  return (
    <WorkspaceSidebar
      isMobileOpen={isMobileOpen}
      onMobileOpenChange={onMobileOpenChange}
      label="Mail sidebar"
      rail={
        sidebarProps.embedded === true
          ? undefined
          : {
              collapsed,
              onResize: resizeSidebar,
              shortcut: (
                <ShortcutHint shortcutId="toggle-sidebar" variant="keycap" />
              ),
              width: preferences.width,
            }
      }
    >
      {(close, mode) => (
        <SidebarMode value={mode ?? "standard"}>
          <SidebarContent
            {...sidebarProps}
            collapsed={collapsed}
            onToggleSidebar={
              mode === undefined
                ? undefined
                : () => {
                    resizeSidebar({ collapsed: !collapsed });
                  }
            }
            onRequestClose={close}
            switcherSide={mode === "rail" ? "right" : "bottom"}
          />
        </SidebarMode>
      )}
    </WorkspaceSidebar>
  );
};
