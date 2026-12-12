"use client";

import {
  Cancel01Icon,
  Calendar03Icon,
  Edit01Icon,
  Folder01Icon,
  SidebarLeftIcon,
  Sun03Icon,
  FlashIcon,
  NoteEditIcon,
  SlidersHorizontalIcon,
  Sorting05Icon,
} from "@hugeicons/core-free-icons";
import { LoadingState } from "@quieter/app/components/loading-page";
import { ShortcutHint } from "@quieter/app/features/hotkeys/components/shortcut-hint";
import {
  APP_SHORTCUT_EVENT_OPTIONS,
  claimAppShortcut,
} from "@quieter/app/features/hotkeys/domain/hotkey-guards";
import { KEYBOARD_SHORTCUTS } from "@quieter/app/features/hotkeys/domain/keyboard-shortcuts";
import {
  loadMailActionsWorkspace,
  loadMailboxOrganizer,
  loadSnippetWorkspace,
} from "@quieter/app/features/mailbox/components/mailbox-workspace/workspace-component-loaders";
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
  SidebarMailboxNavItem,
  SidebarMode,
} from "@quieter/app/features/navigation/components/sidebar-nav-item";
import { useCharacterShortcutsEnabled } from "@quieter/app/features/settings/domain/shortcut-hints-setting";
import {
  warmCalendarDestination,
  warmComposeDestination,
} from "@quieter/app/lib/background-prefetch";
import type { MailboxCategory } from "@quieter/app/lib/mail";
import { orpc } from "@quieter/app/lib/orpc";
import { usePreviewPersona } from "@quieter/app/lib/preview-personas";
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
import { LayoutGroup, LazyMotion, domMax, m } from "motion/react";
import { use, useCallback, useRef, useState } from "react";
import type { ReactNode } from "react";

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
import type { MailNavigationEntry } from "./sidebar-mailbox-nav";
import {
  SidebarCustomizeMotionContext,
  SidebarSectionItems,
} from "./sidebar-section-items";
import { UnifiedSidebarLabelNav } from "./unified-sidebar-label-nav";

type MailDestinations = {
  onSelectToday?: () => void;
  onSelectFiles?: () => void;
  activeDestination?: "today" | "files";
  todayCount?: string;
};

type MailSidebarProps = MailDestinations & {
  accountLabel?: string;
  userId: string;
  allInboxesActive?: boolean;
  embedded?: boolean;
  isLoadingMailboxes?: boolean;
  groups: {
    id: string;
    kind: "division" | "organization" | "unassigned";
    mailboxes: {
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
  activeDestination,
  onSelectToday,
  onSelectFiles,
  todayCount,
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
> &
  MailDestinations & {
    customizing: boolean;
    excludedIds: readonly string[];
    setCustomizing: (open: boolean) => void;
  }) => {
  const queryClient = useQueryClient();
  const mailboxes = groups.flatMap((group) => group.mailboxes);
  const mode = use(SidebarMode);
  const rail = mode === "rail";
  const folders = getSidebarMailItems(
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
  const preloadCalendar = () => {
    void warmCalendarDestination({
      isSandboxMode: preview !== null,
      queryClient,
      userId,
    });
  };
  const preloadCompose = () => {
    void warmComposeDestination({
      isSandboxMode: preview !== null,
      mailboxId: selectedMailboxId,
      queryClient,
    });
  };
  const preloadActions = () => {
    void loadMailActionsWorkspace();
    if (selectedMailboxId !== null && preview === null) {
      void Promise.allSettled([
        queryClient.query(
          orpc.mailAgent.list.queryOptions({
            input: { mailboxId: selectedMailboxId },
          })
        ),
      ]);
    }
  };
  const selectedMailboxGrantRole = groups
    .flatMap((group) => group.mailboxes)
    .find((mailbox) => mailbox.id === selectedMailboxId)?.grantRole;
  const handleComposeNewMail = () => {
    onComposeNewMail();
    onRequestClose?.();
  };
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
          onFocus={() => void loadSnippetWorkspace()}
          onMouseEnter={() => void loadSnippetWorkspace()}
          onPointerDown={() => void loadSnippetWorkspace()}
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
    ...(!allInboxesActive && selectedMailboxProvider === "managed"
      ? [
          {
            content: (
              <SidebarMailboxNavItem
                active={selectedView === "rules"}
                aria-current={selectedView === "rules" ? "page" : undefined}
                entry={{ icon: Sorting05Icon, label: "Organize mailbox" }}
                mailboxSearch={{
                  mailbox: "inbox",
                  mailboxId: selectedMailboxId,
                  messageId: null,
                  threadId: null,
                  view: "rules",
                  workspace: null,
                }}
                onClick={onRequestClose}
                onFocus={() => void loadMailboxOrganizer()}
                onMouseEnter={() => void loadMailboxOrganizer()}
                onPointerDown={() => void loadMailboxOrganizer()}
                type="button"
                variant="ghost"
              >
                Organize mailbox
              </SidebarMailboxNavItem>
            ),
            icon: Sorting05Icon,
            id: "rules",
            label: "Organize mailbox",
          },
        ]
      : []),
    ...(!allInboxesActive &&
    (selectedMailboxProvider === "gmail" ||
      selectedMailboxProvider === "managed")
      ? [
          {
            content: (
              <SidebarMailboxNavItem
                active={selectedView === "actions" && !isSnippetMailbox}
                aria-current={
                  selectedView === "actions" && !isSnippetMailbox
                    ? "page"
                    : undefined
                }
                entry={{ icon: FlashIcon, label: "Actions" }}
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
                Actions
              </SidebarMailboxNavItem>
            ),
            icon: FlashIcon,
            id: "actions",
            label: "Actions",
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
  const mailboxItems: MailNavigationEntry[] = [];
  if (embedded !== true) {
    const destinations = [
      {
        count: todayCount,
        icon: Sun03Icon,
        id: "today",
        label: "Today",
        onSelect: onSelectToday,
      },
      {
        icon: Folder01Icon,
        id: "files",
        label: "Files",
        onSelect: onSelectFiles,
      },
    ];
    for (const { onSelect, count, ...entry } of destinations) {
      if (!onSelect) {
        continue;
      }
      const active = activeDestination === entry.id;
      mailboxItems.push({
        ...entry,
        content: (
          <SidebarMailboxNavItem
            active={active}
            aria-current={active ? "page" : undefined}
            entry={entry}
            onClick={() => {
              onSelect();
              onRequestClose?.();
            }}
          >
            {entry.label}
            {count !== undefined && (
              <span className="ml-auto text-micro text-muted-fg tabular-nums">
                {count}
              </span>
            )}
          </SidebarMailboxNavItem>
        ),
      });
    }
    const calendar = {
      icon: Calendar03Icon,
      id: "calendar",
      label: "Calendar",
    };
    const calendarItem = {
      ...calendar,
      content: (
        <SidebarMailboxNavItem
          entry={calendar}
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
    };
    if (preferences.order[SIDEBAR_SECTIONS]?.includes("calendar")) {
      sections.push(calendarItem);
    } else {
      mailboxItems.push(calendarItem);
    }
  }
  const inbox = folders.find((item) => item.id === "inbox");
  if (inbox) {
    mailboxItems.splice(mailboxItems[0]?.id === "today" ? 1 : 0, 0, inbox);
  }
  mailboxItems.push(...folders.filter((item) => item.id !== "inbox"));
  sections.push({
    content: (
      <SidebarMailboxNav
        allInboxesActive={allInboxesActive}
        userId={userId}
        mailboxes={mailboxes}
        countEntries={preferences.countEntries}
        onSetCounts={handleSetCounts}
        layout={{
          more: preferences.more[SIDEBAR_MAIL],
          order: preferences.order[SIDEBAR_MAIL],
        }}
        embedded={embedded === true}
        mailboxId={selectedMailboxId}
        mailboxItems={mailboxItems}
        onRequestClose={onRequestClose}
        onSelectMailbox={onSelectMailbox}
        selectedMailbox={activeDestination ? null : selectedMailbox}
      />
    ),
    id: SIDEBAR_MAIL,
    items: mailboxItems,
    label: "Mail",
    orderKey: SIDEBAR_MAIL,
  });
  if (embedded !== true && selectedMailboxId !== null) {
    sections.push({
      content: (
        <Collapsible defaultOpen className="mt-5 w-full">
          <div className="flex h-6 items-center px-2.5">
            <CollapsibleTrigger variant="navigation">Tools</CollapsibleTrigger>
          </div>
          <CollapsiblePanel>
            <nav aria-label="Mail tools" className="flex flex-col">
              <SidebarSectionItems
                items={toolItems}
                layout={{
                  more: preferences.more[SIDEBAR_TOOLS],
                  order: preferences.order[SIDEBAR_TOOLS],
                }}
                renderItem={(item) => item.content}
                sectionLabel="Tools"
              />
            </nav>
          </CollapsiblePanel>
        </Collapsible>
      ),
      id: SIDEBAR_TOOLS,
      items: toolItems,
      label: "Tools",
      orderKey: SIDEBAR_TOOLS,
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
          selectedMailbox={activeDestination ? null : selectedMailbox}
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
          selectedMailbox={activeDestination ? null : selectedMailbox}
          onSearch={(query) => {
            onSearch(query);
            onRequestClose?.();
          }}
          searchQuery={searchQuery}
        />
      ),
      id: "labels",
      items: labelItems[labelOrderKey],
      label: "Labels",
      orderKey: labelOrderKey,
    });
  }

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
      onFocus={preloadCompose}
      onMouseEnter={preloadCompose}
      onPointerDown={(event) => {
        if (event.button !== 0) {
          event.preventDefault();
          return;
        }
        preloadCompose();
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
  return (
    <>
      <LazyMotion features={domMax}>
        <LayoutGroup>
          <m.div
            className={cn({
              "justify-center": rail,
              "mt-2": mode === "expanded",
              "mt-3 p-1": mode === "standard",
              "mt-4 flex": rail || mode === "preview",
            })}
            layout="position"
            transition={reorderLayoutTransition}
          >
            {rail ? (
              <IconButtonTooltip label="Compose">{compose}</IconButtonTooltip>
            ) : (
              compose
            )}
          </m.div>
          <SidebarCustomizeMotionContext value={customizing}>
            <m.div
              className={cn("relative min-h-0 flex-1 overflow-y-auto", {
                "mt-2 p-1": mode === "standard",
                "mt-4": mode === "expanded",
                "mt-4.5": rail || mode === "preview",
              })}
              layoutScroll
            >
              {orderSidebarEntries(
                sections,
                preferences.order[SIDEBAR_SECTIONS]
              ).map((section) => (
                <m.div
                  key={section.id}
                  className={cn({
                    [sidebarLabelMotionClassName]:
                      section.orderKey !== SIDEBAR_MAIL &&
                      section.id !== "calendar",
                  })}
                  hidden={
                    rail &&
                    section.orderKey !== SIDEBAR_MAIL &&
                    section.id !== "calendar"
                  }
                  layout="position"
                  transition={reorderLayoutTransition}
                >
                  {section.content}
                </m.div>
              ))}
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
  activeDestination,
  onSelectToday,
  onSelectFiles,
  todayCount,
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
  const stacked = mode === "rail" || mode === "preview";
  const [customizing, setCustomizing] = useState(false);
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
          size={stacked ? "icon" : "icon-sm"}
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
            "px-4 pt-8 pb-4.5": stacked,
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

            {!stacked && toggle}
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
              activeDestination={activeDestination}
              onSelectToday={onSelectToday}
              onSelectFiles={onSelectFiles}
              todayCount={todayCount}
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
              <SidebarFooterLinks
                expand={stacked ? toggle : undefined}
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
  const agenda = sidebarProps.activeDestination === "today";
  const [agendaExpanded, setAgendaExpanded] = useState(false);
  if (!agenda && agendaExpanded) {
    setAgendaExpanded(false);
  }
  const collapsed = agenda ? !agendaExpanded : preferences.collapsed === true;
  const resizeSidebar = (next: SidebarSize) => {
    if (agenda) {
      setAgendaExpanded(!next.collapsed);
      if (next.width === undefined) {
        return;
      }
    }
    updatePreferences((current) => ({
      ...current,
      collapsed: agenda ? current.collapsed : next.collapsed,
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
            switcherSide={close ? "bottom" : undefined}
          />
        </SidebarMode>
      )}
    </WorkspaceSidebar>
  );
};
