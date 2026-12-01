"use client";

import {
  Cancel01Icon,
  Calendar03Icon,
  Edit01Icon,
  NoteEditIcon,
  SlidersHorizontalIcon,
  Sorting05Icon,
} from "@hugeicons/core-free-icons";
import { ShortcutHint } from "@quieter/app/features/hotkeys/components/shortcut-hint";
import {
  loadMailboxOrganizer,
  loadSnippetWorkspace,
} from "@quieter/app/features/mailbox/components/mailbox-workspace/workspace-component-loaders";
import type { MailboxWorkspaceView } from "@quieter/app/features/mailbox/domain/mailbox-workspace-view";
import { useUnifiedInboxPreferences } from "@quieter/app/features/mailbox/domain/unified-inbox";
import { MailboxSwitcherDropdown } from "@quieter/app/features/navigation/components/mailbox-switcher";
import type { MailboxSwitcherOrder } from "@quieter/app/features/navigation/components/mailbox-switcher";
import { SidebarLabelNav } from "@quieter/app/features/navigation/components/sidebar-label-nav";
import {
  getSidebarMailItems,
  SidebarMailboxNav,
} from "@quieter/app/features/navigation/components/sidebar-mailbox-nav";
import { SidebarMailboxNavItem } from "@quieter/app/features/navigation/components/sidebar-nav-item";
import { SidebarEntrance } from "@quieter/app/features/navigation/components/sidebar-surfaces";
import {
  warmCalendarDestination,
  warmComposeDestination,
} from "@quieter/app/lib/background-prefetch";
import type { MailboxCategory } from "@quieter/app/lib/mail";
import { usePreviewPersona } from "@quieter/app/lib/preview-personas";
import type { MailboxCapabilities } from "@quieter/mail/data-plane";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { WorkspaceSidebar } from "@quieter/ui/workspace-sidebar";
import { useQueryClient } from "@tanstack/react-query";
import { Fragment, useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";

import {
  SIDEBAR_MAIL,
  SIDEBAR_SECTIONS,
  SIDEBAR_TOOLS,
  moveSidebarEntry,
  orderSidebarEntries,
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
import { UnifiedSidebarLabelNav } from "./unified-sidebar-label-nav";

type MailSidebarProps = {
  accountLabel?: string;
  userId: string;
  allInboxesActive?: boolean;
  embedded?: boolean;
  isLoadingMailboxes?: boolean;
  groups: {
    id: string;
    kind: "division" | "organization" | "unassigned";
    mailboxes: {
      accessMode: "private" | "shared" | null;
      capabilities: MailboxCapabilities;
      connectionStatus: "connected" | "needs_reconnect";
      divisionName?: string | null;
      grantRole?: "manager" | "reader" | "responder" | null;
      id: string;
      emailAddress: string;
      displayName: string | null;
      senderDomain: string | null;
      signatureHtml?: string | null;
      signatureText?: string | null;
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
  animateEntrance: boolean;
  onRequestClose?: () => void;
  switcherSide?: "bottom" | "right";
};

let hasPlayedSidebarEntrance = false;

const SidebarInboxSection = ({
  allInboxesActive = false,
  userId,
  animateEntrance,
  embedded,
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
  | "animateEntrance"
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
> & { customizing: boolean; setCustomizing: (open: boolean) => void }) => {
  const queryClient = useQueryClient();
  const { preferences, updatePreferences } = useSidebarPreferences(userId);
  const [labelItems, setLabelItems] = useState<
    Record<string, readonly SidebarEntry[]>
  >({});
  const labelOrderKey = allInboxesActive
    ? "labels:all"
    : `labels:mailbox:${selectedMailboxId ?? ""}`;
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
          <Icon tone="default" icon={NoteEditIcon} />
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
                <Icon aria-hidden tone="default" icon={Sorting05Icon} />
                Organize mailbox
              </SidebarMailboxNavItem>
            ),
            icon: Sorting05Icon,
            id: "rules",
            label: "Organize mailbox",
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
  if (embedded !== true) {
    sections.push({
      content: (
        <SidebarEntrance
          animateEntrance={animateEntrance}
          className="mb-2 w-full"
          index={2}
        >
          <SidebarMailboxNavItem
            mailboxSearch={{
              mailboxId: selectedMailboxId,
              workspace: "calendar",
            }}
            onClick={onRequestClose}
            onFocus={preloadCalendar}
            onMouseEnter={preloadCalendar}
            onPointerDown={preloadCalendar}
            replace={false}
            type="button"
            variant="ghost"
          >
            <Icon aria-hidden tone="default" icon={Calendar03Icon} />
            Calendar
          </SidebarMailboxNavItem>
        </SidebarEntrance>
      ),
      icon: Calendar03Icon,
      id: "calendar",
      label: "Calendar",
    });
  }
  sections.push({
    content: (
      <SidebarMailboxNav
        allInboxesActive={allInboxesActive}
        userId={userId}
        mailboxes={groups.flatMap((group) => group.mailboxes)}
        countEntries={preferences.countEntries}
        onSetCounts={handleSetCounts}
        order={preferences.order[SIDEBAR_MAIL]}
        animateEntrance={animateEntrance}
        embedded={embedded === true}
        mailboxId={selectedMailboxId}
        mailboxProvider={selectedMailboxProvider}
        onRequestClose={onRequestClose}
        onSelectMailbox={onSelectMailbox}
        selectedMailbox={selectedMailbox}
      />
    ),
    id: SIDEBAR_MAIL,
    items: getSidebarMailItems(selectedMailboxProvider),
    label: "Mail",
    orderKey: SIDEBAR_MAIL,
  });
  if (embedded !== true && selectedMailboxId !== null) {
    sections.push({
      content: (
        <SidebarEntrance
          animateEntrance={animateEntrance}
          className="mt-4 w-full"
          index={10}
        >
          <nav aria-label="Mail tools" className="flex flex-col">
            <p className="mb-1 px-3 text-caption font-medium text-muted-fg">
              Tools
            </p>
            {orderSidebarEntries(
              toolItems,
              preferences.order[SIDEBAR_TOOLS]
            ).map((item) => (
              <Fragment key={item.id}>{item.content}</Fragment>
            ))}
          </nav>
        </SidebarEntrance>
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
          order={preferences.order[labelOrderKey]}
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
          order={preferences.order[labelOrderKey]}
          onItemsChange={reportLabelItems}
          animateEntrance={animateEntrance}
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
      id: "labels",
      items: labelItems[labelOrderKey],
      label: "Labels",
      orderKey: labelOrderKey,
    });
  }

  return (
    <>
      <SidebarEntrance
        animateEntrance={animateEntrance}
        className="mt-3 p-1"
        index={2}
      >
        <Button
          aria-disabled={embedded === true || selectedMailboxProvider === "api"}
          // oxlint-disable-next-line shadcn/no-restyle -- Compose action stays full-width and left-aligned.
          className="w-full justify-start px-4"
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
          Compose
          {embedded !== true &&
          selectedMailboxProvider !== "api" &&
          selectedMailboxId ? (
            <ShortcutHint className="ml-auto" shortcutId="compose" />
          ) : null}
        </Button>
      </SidebarEntrance>
      <div className="mt-2 min-h-0 flex-1 overflow-y-auto p-1">
        {orderSidebarEntries(sections, preferences.order[SIDEBAR_SECTIONS]).map(
          (section) => (
            <div key={section.id}>{section.content}</div>
          )
        )}
      </div>
      <SidebarCustomizeDialog
        open={customizing}
        onOpenChange={setCustomizing}
        sections={sections}
        order={preferences.order}
        countEntries={preferences.countEntries}
        onSetCounts={
          embedded !== true && (selectedMailboxId !== null || allInboxesActive)
            ? handleSetCounts
            : undefined
        }
        onMove={({ group, ids, id, targetId }) => {
          updatePreferences((current) => {
            const next = moveSidebarEntry(
              ids,
              current.order[group],
              id,
              targetId
            );
            return next === undefined
              ? current
              : {
                  ...current,
                  order: { ...current.order, [group]: next },
                };
          });
        }}
      />
    </>
  );
};

const SidebarFooter = ({
  animateEntrance,
  onRequestClose,
  onCustomize,
}: Pick<SidebarContentProps, "animateEntrance" | "onRequestClose"> & {
  onCustomize: () => void;
}) => (
  <SidebarEntrance
    animateEntrance={animateEntrance}
    className="mt-auto p-1"
    index={9}
  >
    <SidebarFooterLinks
      onRequestClose={onRequestClose}
      onCustomize={onCustomize}
    />
  </SidebarEntrance>
);

const SidebarContent = ({
  accountLabel,
  allInboxesActive,
  userId,
  animateEntrance,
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

  return (
    <SidebarContextActions.Provider value={handleCustomize}>
      <SidebarContextMenu className="relative z-10 flex min-h-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 flex-col px-4 py-6">
          <SidebarEntrance
            animateEntrance={animateEntrance}
            className="flex min-w-0 items-start gap-2 rounded-md px-1"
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
          </SidebarEntrance>

          <SidebarInboxSection
            customizing={customizing}
            setCustomizing={setCustomizing}
            userId={userId}
            allInboxesActive={allInboxesActive}
            animateEntrance={animateEntrance}
            embedded={embedded}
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

          {!embedded && (
            <SidebarFooter
              animateEntrance={animateEntrance}
              onRequestClose={onRequestClose}
              onCustomize={handleCustomize}
            />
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
  const [animateEntrance, setAnimateEntrance] = useState(
    () => !hasPlayedSidebarEntrance
  );

  useEffect((): (() => void) | undefined => {
    if (!animateEntrance) {
      return undefined;
    }

    const timeout = window.setTimeout(() => {
      hasPlayedSidebarEntrance = true;
      setAnimateEntrance(false);
    }, 750);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [animateEntrance]);

  return (
    <WorkspaceSidebar
      animateEntrance={animateEntrance}
      isMobileOpen={isMobileOpen}
      onMobileOpenChange={onMobileOpenChange}
      label="Mail sidebar"
    >
      {(close) => (
        <SidebarContent
          {...sidebarProps}
          animateEntrance={animateEntrance}
          onRequestClose={close}
          switcherSide={close ? "bottom" : undefined}
        />
      )}
    </WorkspaceSidebar>
  );
};
