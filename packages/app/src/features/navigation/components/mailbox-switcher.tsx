"use client";

import { CollisionPriority, CollisionType } from "@dnd-kit/abstract";
import type { CollisionDetector } from "@dnd-kit/abstract";
import { useDragDropManager } from "@dnd-kit/react";
import {
  Add01Icon,
  ArrowDown01Icon,
  ArrowRight01Icon,
  Loading03Icon,
  Mail01Icon,
  Settings01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { loadCombinedMailPanels } from "@quieter/app/features/mailbox/components/mailbox-workspace/workspace-component-loaders";
import {
  appEaseOut,
  appMotionDuration,
} from "@quieter/app/features/motion/app-motion";
import { MailLayoutRegion } from "@quieter/app/features/motion/mail-layout-region";
import { warmSettingsDestination } from "@quieter/app/lib/background-prefetch";
import { usePreviewPersona } from "@quieter/app/lib/preview-personas";
import {
  moveItem,
  ReorderProvider,
  useReorderEscape,
  useReorderRow,
} from "@quieter/app/lib/reorder";
import { Button, LinkButton } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuViewport,
} from "@quieter/ui/dropdown-menu";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import { sortableRowClassName } from "@quieter/ui/reorder-motion";
import { Tooltip, TooltipContent, TooltipTrigger } from "@quieter/ui/tooltip";
import { WorkspaceSidebarButton } from "@quieter/ui/workspace-sidebar";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useRouter } from "@tanstack/react-router";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { use, useRef, useState } from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  ReactNode,
  Ref,
} from "react";

import { ProfileAvatar } from "../../../components/profile-avatar";
import { SidebarMode } from "./sidebar-nav-item";

type MailboxSwitcherMailbox = {
  archived?: boolean;
  connectionStatus: "connected" | "needs_reconnect";
  displayName: string | null;
  divisionName?: string | null;
  emailAddress: string;
  groupName: string;
  id: string;
  pictureId?: string;
  provider: "api" | "gmail" | "managed";
  grantRole?: "manager" | "reader" | "responder" | null;
  unreadNonSpamCount: number;
};

type MailboxSwitcherGroup = {
  id: string;
  kind: "division" | "organization" | "unassigned";
  mailboxes: MailboxSwitcherMailbox[];
  name: string;
};

export type MailboxSwitcherOrder = {
  groupIds: string[];
  mailboxIdsByGroupId: Record<string, string[]>;
};

type MailboxSummaryProps = {
  className?: string;
  mailbox: MailboxSwitcherMailbox;
};

type MailboxSwitcherDropdownProps = {
  accountLabel?: string;
  organizationId?: string;
  allInboxesActive?: boolean;
  onSelectAllInboxes?: () => void;
  embedded?: boolean;
  groups: MailboxSwitcherGroup[];
  isLoading?: boolean;
  onReorderMailboxSwitcher: (order: MailboxSwitcherOrder) => void;
  onReconnectMailbox: (
    mailbox: Pick<MailboxSwitcherMailbox, "emailAddress" | "id">
  ) => void;
  onSelectMailboxId: (mailboxId: string) => void;
  reconnectingMailboxId: string | null;
  selectedMailboxId: string | null;
  side?: "bottom" | "right";
  unifiedInboxExcludedIds: readonly string[];
};

const getMailboxSwitcherSummary = (
  mailboxes: MailboxSwitcherMailbox[],
  selectedMailboxId: string | null
) => {
  const selectedMailbox =
    mailboxes.find((mailbox) => mailbox.id === selectedMailboxId) ??
    mailboxes.find((mailbox) => mailbox.provider !== "api") ??
    null;
  const selectedDisplayName = selectedMailbox?.displayName?.trim();
  const primaryLabel =
    selectedDisplayName || (selectedMailbox?.emailAddress ?? "no mailbox");
  const secondaryLabel =
    (selectedDisplayName && selectedMailbox?.provider !== "api"
      ? selectedMailbox?.emailAddress
      : selectedMailbox?.groupName) ?? "No team";

  return { primaryLabel, secondaryLabel, selectedMailbox };
};

const filterMailboxGroups = (
  groups: MailboxSwitcherGroup[],
  normalizedSearchQuery: string
) =>
  groups.flatMap((group) => {
    const matchingMailboxes = group.mailboxes.filter((mailbox) =>
      [
        mailbox.displayName,
        mailbox.emailAddress,
        mailbox.groupName,
        mailbox.divisionName,
        mailbox.grantRole,
        mailbox.provider,
      ]
        .filter(
          (value): value is string => value !== null && value !== undefined
        )
        .some((value) => value.toLowerCase().includes(normalizedSearchQuery))
    );
    return matchingMailboxes.length > 0 ||
      group.name.toLowerCase().includes(normalizedSearchQuery)
      ? [{ ...group, mailboxes: matchingMailboxes }]
      : [];
  });

const limitSwitcherArchives = (
  group: MailboxSwitcherGroup,
  selectedMailboxId: string | null
) => {
  const mailboxes = [];
  let archives = 0;
  for (const mailbox of group.mailboxes) {
    if (mailbox.archived === true && mailbox.id !== selectedMailboxId) {
      archives += 1;
      if (archives > 20) {
        continue;
      }
    }
    mailboxes.push(mailbox);
  }
  return { ...group, mailboxes };
};

type SwitcherDragData = {
  groupId: string;
  mailboxId?: string;
  name: string;
};

// Read live bounds because team headers move while their mailbox lists collapse.
// Clamp the pointer into the visible list so drags past an edge keep the nearest row.
const switcherCollision: CollisionDetector = ({ droppable, dragOperation }) => {
  const pointerY = dragOperation.position.current.y;
  const element = "element" in droppable ? droppable.element : null;
  const list =
    element instanceof HTMLElement
      ? element.closest("[data-mailbox-switcher-list]")
      : null;
  if (!(element instanceof HTMLElement) || !list) {
    return null;
  }
  const panel = list.getBoundingClientRect();
  // Measure the slot, not the translation of a row animating into it.
  const top = panel.top + element.offsetTop - list.scrollTop;
  const height =
    element.querySelector<HTMLElement>("[data-mailbox-switcher-navigation-row]")
      ?.offsetHeight ?? element.offsetHeight;
  if (top + height <= panel.top || top >= panel.bottom) {
    return null;
  }
  const y = Math.min(Math.max(pointerY, panel.top), panel.bottom);
  return {
    id: droppable.id,
    priority: CollisionPriority.Normal,
    type: CollisionType.Collision,
    value: -Math.abs(y - (top + height / 2)),
  };
};

const getMailboxSwitcherOrder = (
  groups: MailboxSwitcherGroup[]
): MailboxSwitcherOrder => ({
  groupIds: groups.map((group) => group.id),
  mailboxIdsByGroupId: Object.fromEntries(
    groups.map((group) => [
      group.id,
      group.mailboxes.map((mailbox) => mailbox.id),
    ])
  ),
});

const hasUnreadMail = (mailbox: MailboxSwitcherMailbox) =>
  mailbox.connectionStatus === "connected" &&
  mailbox.provider !== "api" &&
  mailbox.unreadNonSpamCount > 0;

const formatUnreadCount = (count: number) =>
  count > 99 ? "99+" : String(count);

const MailboxRow = ({
  children,
  disabled,
  groupId,
  index,
  mailbox,
}: {
  children: (handleRef: Ref<HTMLButtonElement>) => ReactNode;
  disabled: boolean;
  groupId: string;
  index: number;
  mailbox: MailboxSwitcherMailbox;
}) => {
  const { ref, handleRef } = useReorderRow<SwitcherDragData>({
    collisionDetector: switcherCollision,
    data: {
      groupId,
      mailboxId: mailbox.id,
      name: mailbox.displayName ?? mailbox.emailAddress,
    },
    disabled,
    group: `mailboxes:${groupId}`,
    id: JSON.stringify([groupId, mailbox.id]),
    index,
  });
  return (
    <div
      className={sortableRowClassName}
      data-mailbox-switcher-group={groupId}
      data-mailbox-switcher-mailbox={mailbox.id}
      data-mailbox-switcher-navigation-row
      ref={ref}
    >
      {children(handleRef)}
    </div>
  );
};

const MailboxMenuItem = ({
  action,
  children,
  isActive,
  onSelect,
  handleRef,
}: {
  action?: ReactNode;
  children: ReactNode;
  isActive: boolean;
  onSelect: () => void;
  handleRef: Ref<HTMLButtonElement>;
}) => (
  <div className="flex items-center gap-1">
    <DropdownMenuItem
      nativeButton
      // oxlint-disable-next-line jsx-a11y/control-has-associated-label -- The menu supplies the mailbox summary as button content.
      render={<button ref={handleRef} type="button" />}
      aria-current={isActive ? "page" : undefined}
      aria-describedby="mailbox-order-help"
      aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
      className="min-w-0 flex-1 touch-pan-y"
      data-mailbox-switcher-navigation-item
      onSelect={(event) => {
        if (!event.defaultPrevented) {
          onSelect();
        }
      }}
    >
      <span aria-hidden className="flex size-4 shrink-0 items-center">
        {isActive && <Icon icon={Tick02Icon} size={14} />}
      </span>
      {children}
    </DropdownMenuItem>
    {action !== null && action !== undefined && action !== false && (
      <div className="shrink-0 pe-2.5">{action}</div>
    )}
  </div>
);

const MailboxInboxStatus = ({
  mailbox,
}: {
  mailbox: MailboxSwitcherMailbox;
}) => {
  if (mailbox.connectionStatus === "needs_reconnect") {
    return null;
  }

  if (!hasUnreadMail(mailbox)) {
    return null;
  }

  return (
    <span className="shrink-0 text-right text-caption text-fg tabular-nums">
      <span aria-hidden>{formatUnreadCount(mailbox.unreadNonSpamCount)}</span>
      <span className="sr-only">{mailbox.unreadNonSpamCount} unread</span>
    </span>
  );
};

const MailboxSummary = ({ className, mailbox }: MailboxSummaryProps) => {
  const trimmedDisplayName = mailbox.displayName?.trim();
  const displayName =
    trimmedDisplayName === undefined || trimmedDisplayName === ""
      ? null
      : trimmedDisplayName;
  return (
    <span className={cn("flex min-h-8 min-w-0 items-center gap-2", className)}>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body-sm/4 text-fg">
          {displayName ?? mailbox.emailAddress}
        </span>
        {displayName !== null && (
          <span className="block truncate text-caption/4 text-muted-fg">
            {mailbox.emailAddress}
          </span>
        )}
      </span>
      <MailboxInboxStatus mailbox={mailbox} />
    </span>
  );
};

const MailboxTeam = ({
  children,
  collapsed,
  disabled,
  embedded,
  group,
  index,
  sortingTeams,
  onToggle,
  onRestored,
}: {
  children: ReactNode;
  collapsed: boolean;
  disabled: boolean;
  embedded: boolean;
  group: MailboxSwitcherGroup;
  index: number;
  sortingTeams: boolean;
  onToggle: (id: string) => void;
  onRestored: () => void;
}) => {
  const reducedMotion = useReducedMotion();
  const closed = collapsed || sortingTeams;
  const from = useLocation({ select: (location) => location.href });
  const dragManager = useDragDropManager<SwitcherDragData>();
  const { ref, handleRef } = useReorderRow<SwitcherDragData>({
    collisionDetector: switcherCollision,
    data: { groupId: group.id, name: group.name },
    disabled,
    group: "teams",
    id: JSON.stringify([group.id, null]),
    index,
  });
  return (
    // The sensor measures the expanded section before the mailbox rows collapse.
    <section
      data-mailbox-switcher-team={group.id}
      ref={ref}
      className={cn(sortableRowClassName, "data-dnd-dragging:h-auto!")}
    >
      <div
        data-mailbox-switcher-group={group.id}
        data-mailbox-switcher-navigation-row
      >
        <div className="flex items-center gap-1">
          <DropdownMenuItem
            closeOnSelect={false}
            nativeButton
            // oxlint-disable-next-line jsx-a11y/control-has-associated-label -- The menu supplies the group name as button content.
            render={<button ref={handleRef} type="button" />}
            aria-describedby={disabled ? undefined : "mailbox-order-help"}
            aria-expanded={!closed}
            aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
            // oxlint-disable-next-line shadcn/no-restyle -- Keep the drag handle at its measured size while pressed.
            className="min-w-0 flex-1 touch-pan-y active:scale-100"
            data-mailbox-switcher-navigation-item
            onSelect={(event) => {
              if (!event.defaultPrevented) {
                onToggle(group.id);
              }
            }}
          >
            <m.span
              animate={{ rotate: closed ? 0 : 90 }}
              className="flex size-4 shrink-0 items-center justify-center text-muted-fg"
              initial={false}
              transition={{
                duration: reducedMotion === true ? 0 : 0.2,
                ease: appEaseOut,
              }}
            >
              <Icon aria-hidden size={12} icon={ArrowRight01Icon} />
            </m.span>
            <span className="min-w-0 truncate text-caption text-muted-fg">
              {group.name}
            </span>
            {collapsed &&
              !sortingTeams &&
              group.mailboxes.some(hasUnreadMail) && (
                <>
                  <span
                    aria-hidden
                    className="size-1.5 shrink-0 rounded-full bg-primary"
                  />
                  <span className="sr-only">Unread mail</span>
                </>
              )}
          </DropdownMenuItem>
          {group.kind === "organization" && !embedded && (
            <IconButtonTooltip label={`Open ${group.name} settings`}>
              <LinkButton
                aria-label={`Open ${group.name} settings`}
                className="mr-0.5"
                data-mailbox-switcher-navigation-action
                search={{
                  from,
                  organizationId: group.id,
                  organizationView: "overview",
                  tab: "organization",
                }}
                size="icon-sm"
                to="/settings"
                variant="ghost"
              >
                <Icon aria-hidden icon={Settings01Icon} />
              </LinkButton>
            </IconButtonTooltip>
          )}
        </div>
      </div>
      <m.div
        animate={{ height: closed ? 0 : "auto", opacity: closed ? 0 : 1 }}
        className="overflow-hidden"
        inert={closed}
        onUpdate={() => {
          if (sortingTeams) {
            dragManager?.collisionObserver.forceUpdate(true);
          }
        }}
        onAnimationComplete={() => {
          if (!closed) {
            onRestored();
          }
        }}
        initial={false}
        transition={{
          height: {
            duration: reducedMotion === true ? 0 : 0.24,
            ease: appEaseOut,
          },
          opacity: { duration: reducedMotion === true ? 0 : 0.16 },
        }}
      >
        <div className="space-y-0.5">{children}</div>
      </m.div>
    </section>
  );
};

const getFocusedNavigationItem = (
  target: HTMLElement,
  primaryItem: HTMLElement | null | undefined
) => {
  const currentItem =
    target.closest<HTMLElement>("[data-mailbox-switcher-navigation-item]") ??
    primaryItem;
  if (currentItem !== null && currentItem !== undefined) {
    return currentItem;
  }

  const { activeElement } = document;
  return activeElement instanceof HTMLElement ? activeElement : null;
};

export const MailboxSwitcherDropdown = ({
  accountLabel,
  organizationId,
  allInboxesActive = false,
  onSelectAllInboxes,
  embedded = false,
  groups: allGroups,
  isLoading = false,
  onReorderMailboxSwitcher,
  onReconnectMailbox,
  onSelectMailboxId,
  reconnectingMailboxId,
  selectedMailboxId,
  side = "right",
  unifiedInboxExcludedIds,
}: MailboxSwitcherDropdownProps) => {
  const mode = use(SidebarMode);
  const rail = mode === "rail";
  const queryClient = useQueryClient();
  const router = useRouter();
  const returnTo = useLocation({ select: (location) => location.href });
  const mailGroups = allGroups.flatMap((group) => {
    const mailboxes = group.mailboxes.filter(
      (mailbox) => mailbox.provider !== "api"
    );
    return mailboxes.length ? [{ ...group, mailboxes }] : [];
  });
  const mailboxes = mailGroups.flatMap((group) => group.mailboxes);
  const [searchQuery, setSearchQuery] = useState("");
  const normalizedSearchQuery = searchQuery.trim().toLowerCase();
  const isFiltering = normalizedSearchQuery.length > 0;
  const matchingGroups = isFiltering
    ? filterMailboxGroups(mailGroups, normalizedSearchQuery)
    : mailGroups;
  const groups = matchingGroups.map((group) =>
    limitSwitcherArchives(group, selectedMailboxId)
  );
  const hiddenArchives = groups.some(
    (group, index) =>
      group.mailboxes.length < matchingGroups[index].mailboxes.length
  );
  const { primaryLabel, secondaryLabel, selectedMailbox } =
    getMailboxSwitcherSummary(
      allGroups.flatMap((group) => group.mailboxes),
      selectedMailboxId
    );
  const loadingEmpty = isLoading && mailboxes.length === 0;
  const selectionLabel = allInboxesActive ? "All inboxes" : primaryLabel;
  const selectionDescription = allInboxesActive ? null : secondaryLabel;
  const currentLabel = loadingEmpty
    ? (accountLabel ?? "Mailboxes")
    : selectionLabel;
  const currentSecondaryLabel = loadingEmpty
    ? "Loading mailboxes…"
    : selectionDescription;
  const preview = usePreviewPersona();
  const warmMailboxSettings = () => {
    void warmSettingsDestination({
      isSandboxMode: preview !== null,
      queryClient,
      router,
      tab: "mailboxes",
    });
  };
  const hasOtherUnread = mailboxes.some(
    (mailbox) =>
      hasUnreadMail(mailbox) &&
      (allInboxesActive
        ? unifiedInboxExcludedIds.includes(mailbox.id)
        : mailbox.id !== selectedMailbox?.id)
  );
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const [isOpen, setIsOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [draggingTeam, setDraggingTeam] = useState(false);
  const [dragPanelHeight, setDragPanelHeight] = useState<number>();
  const listRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  const reorder = (nextGroups: MailboxSwitcherGroup[]) => {
    const nextOrder = getMailboxSwitcherOrder(nextGroups);
    const visibleIds = new Set(nextOrder.groupIds);
    const reorderedIds = nextOrder.groupIds.values();
    onReorderMailboxSwitcher({
      groupIds: allGroups.map(({ id }) =>
        visibleIds.has(id) ? (reorderedIds.next().value ?? id) : id
      ),
      mailboxIdsByGroupId: nextOrder.mailboxIdsByGroupId,
    });
  };
  const { dragManagerRef, handleEscapeCapture } =
    useReorderEscape<SwitcherDragData>();
  const [orderAnnouncement, setOrderAnnouncement] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const canReorderGroups = !isFiltering && groups.length > 1;
  const handleArrowNavigation = (event: ReactKeyboardEvent<HTMLElement>) => {
    const list = listRef.current;
    if (!(event.target instanceof HTMLElement) || list === null) {
      return;
    }

    const { target } = event;
    if (event.key === "/" && !(target instanceof HTMLInputElement)) {
      event.preventDefault();
      event.stopPropagation();
      searchRef.current?.focus();
      return;
    }
    if (
      event.altKey &&
      (event.key === "ArrowDown" || event.key === "ArrowUp")
    ) {
      const groupId = target.closest<HTMLElement>(
        "[data-mailbox-switcher-group]"
      )?.dataset.mailboxSwitcherGroup;
      const mailboxId = target.closest<HTMLElement>(
        "[data-mailbox-switcher-mailbox]"
      )?.dataset.mailboxSwitcherMailbox;
      const groupIndex = groups.findIndex((group) => group.id === groupId);
      const group = groups[groupIndex];
      if (isFiltering || groupIndex === -1) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const items = mailboxId ? group.mailboxes : groups;
      const fromIndex = mailboxId
        ? group.mailboxes.findIndex((mailbox) => mailbox.id === mailboxId)
        : groupIndex;
      const toIndex = fromIndex + (event.key === "ArrowDown" ? 1 : -1);
      if (fromIndex < 0 || toIndex < 0 || toIndex >= items.length) {
        return;
      }
      if (mailboxId) {
        const nextGroups = groups.map((candidate) =>
          candidate.id === group.id
            ? {
                ...candidate,
                mailboxes: moveItem(candidate.mailboxes, fromIndex, toIndex),
              }
            : candidate
        );
        reorder(nextGroups);
        setOrderAnnouncement(
          `Mailbox moved to position ${toIndex + 1} of ${items.length} in ${group.name}.`
        );
      } else {
        reorder(moveItem(groups, fromIndex, toIndex));
        setOrderAnnouncement(
          `${group.name} moved to position ${toIndex + 1} of ${groups.length}.`
        );
      }
      return;
    }
    if (target instanceof HTMLInputElement && event.key !== "ArrowDown") {
      return;
    }
    const row = target.closest<HTMLElement>(
      "[data-mailbox-switcher-navigation-row]"
    );
    const primaryItem = row?.querySelector<HTMLElement>(
      "[data-mailbox-switcher-navigation-item]"
    );
    const action = row?.querySelector<HTMLElement>(
      "[data-mailbox-switcher-navigation-action]"
    );

    if (
      event.key === "ArrowRight" &&
      target.closest("[data-mailbox-switcher-navigation-item]")
    ) {
      if (action) {
        event.preventDefault();
        event.stopPropagation();
        action.focus();
      }
      return;
    }

    if (
      event.key === "ArrowLeft" &&
      target.closest("[data-mailbox-switcher-navigation-action]")
    ) {
      if (primaryItem) {
        event.preventDefault();
        event.stopPropagation();
        primaryItem.focus();
      }
      return;
    }

    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      return;
    }

    const items = [list, footerRef.current]
      .flatMap((container) => [
        ...(container?.querySelectorAll<HTMLElement>(
          "[data-mailbox-switcher-navigation-item]"
        ) ?? []),
      ])
      .filter(
        (item) =>
          !item.matches(":disabled") &&
          !item.closest("[inert]") &&
          item.checkVisibility()
      );
    if (target instanceof HTMLInputElement) {
      event.preventDefault();
      event.stopPropagation();
      items[0]?.focus();
      return;
    }
    const focusedItem = getFocusedNavigationItem(target, primaryItem);
    if (focusedItem === null) {
      return;
    }
    const currentIndex = items.indexOf(focusedItem);

    if (currentIndex === -1) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    let nextIndex = Math.max(
      0,
      Math.min(
        items.length - 1,
        currentIndex + (event.key === "ArrowDown" ? 1 : -1)
      )
    );
    if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = items.length - 1;
    }
    items[nextIndex]?.focus();
  };
  const toggleGroup = (groupId: string) => {
    setCollapsedGroupIds((current) => {
      const next = new Set(current);
      if (next.has(groupId)) {
        next.delete(groupId);
      } else {
        next.add(groupId);
      }
      return next;
    });
  };
  const reducedMotion = useReducedMotion();
  const switcherMotion = {
    animate: { opacity: 1 },
    exit: { opacity: 0 },
    initial: { opacity: 0 },
    transition: {
      duration: reducedMotion === true ? 0 : appMotionDuration.feedback,
      ease: appEaseOut,
    },
  };
  const trigger = (
    <DropdownMenuTrigger
      disabled={loadingEmpty}
      onKeyDownCapture={handleEscapeCapture}
      render={<WorkspaceSidebarButton mode={mode} treatment="switcher" />}
      nativeButton
    >
      <span className="sr-only">
        Switch mailbox, {currentLabel}
        {!rail && currentSecondaryLabel && `, ${currentSecondaryLabel}`}
      </span>
      <AnimatePresence initial={false} mode="popLayout">
        {rail ? (
          <m.span key="avatar" {...switcherMotion} aria-hidden>
            <ProfileAvatar
              size="rail"
              pictureId={
                allInboxesActive ? undefined : selectedMailbox?.pictureId
              }
              fallbackLabel={
                new Intl.Segmenter()
                  .segment(currentLabel)
                  .containing(0)
                  ?.segment.toUpperCase() ?? "?"
              }
            />
          </m.span>
        ) : (
          <m.div
            key="summary"
            {...switcherMotion}
            aria-hidden
            className="min-w-0 flex-1 text-left"
          >
            <div className="flex items-center gap-1.5">
              <p className="truncate text-body-sm/5 font-medium text-fg">
                {currentLabel}
              </p>
              <Icon aria-hidden icon={ArrowDown01Icon} tone="muted" />
            </div>
            <AnimatePresence initial={false}>
              {currentSecondaryLabel && (
                <MailLayoutRegion>
                  <p className="truncate pt-1 text-caption text-muted-fg">
                    {currentSecondaryLabel}
                  </p>
                </MailLayoutRegion>
              )}
            </AnimatePresence>
          </m.div>
        )}
      </AnimatePresence>
      {hasOtherUnread && (
        <span className="sr-only">, unread mail in other mailboxes</span>
      )}
      {hasOtherUnread && (
        <span
          aria-hidden
          className={cn("size-1.5 shrink-0 rounded-full bg-primary", {
            "absolute top-0 right-0 ring-2 ring-canvas": rail,
          })}
        />
      )}
    </DropdownMenuTrigger>
  );
  return (
    <DropdownMenu
      modal={false}
      onOpenChange={(open, details) => {
        if (!open && isDragging) {
          details.cancel();
          return;
        }
        setIsOpen(open);
        if (!open) {
          setDraggingTeam(false);
          setDragPanelHeight(undefined);
          setSearchQuery("");
        }
      }}
      open={isOpen}
    >
      <div className="relative min-w-0 flex-1 rounded-md hover:bg-control-hover">
        <Tooltip disabled={!rail}>
          <TooltipTrigger render={<div />}>{trigger}</TooltipTrigger>
          <TooltipContent>{currentLabel}</TooltipContent>
        </Tooltip>
      </div>

      <DropdownMenuContent
        onKeyDownCapture={handleEscapeCapture}
        align="start"
        // oxlint-disable-next-line shadcn/no-restyle -- Bound the search field and mailbox list together.
        className="max-h-[min(26rem,calc(100dvh-1rem))] w-67 max-w-[calc(100vw-2rem)]"
        scroll="viewport"
        side={side}
      >
        <ReorderProvider<SwitcherDragData>
          mode="menu"
          onDragEnd={() => {
            dragManagerRef.current = null;
            setIsDragging(false);
            setDraggingTeam(false);
            if (
              !draggingTeam ||
              groups.every((group) => collapsedGroupIds.has(group.id))
            ) {
              setDragPanelHeight(undefined);
            }
          }}
          onReorder={({ data, index, initialIndex }) => {
            const items = data.mailboxId
              ? groups.find((group) => group.id === data.groupId)?.mailboxes
              : groups;
            if (
              !items?.[index] ||
              items[initialIndex]?.id !== (data.mailboxId ?? data.groupId)
            ) {
              return;
            }
            reorder(
              data.mailboxId
                ? groups.map((group) =>
                    group.id === data.groupId
                      ? {
                          ...group,
                          mailboxes: moveItem(
                            group.mailboxes,
                            initialIndex,
                            index
                          ),
                        }
                      : group
                  )
                : moveItem(groups, initialIndex, index)
            );
            setOrderAnnouncement(
              `${data.name} moved to position ${index + 1}.`
            );
          }}
          onDragStart={(event, manager) => {
            dragManagerRef.current = manager;
            setIsDragging(true);
            setDragPanelHeight(listRef.current?.getBoundingClientRect().height);
            setDraggingTeam(event.operation.source?.type === "teams");
          }}
        >
          {mailGroups.length > 0 && (mailboxes.length >= 8 || isFiltering) && (
            <div className="shrink-0 px-1.5 pt-1.5 pb-1">
              <Input
                aria-label="Search mailboxes"
                onChange={(event) => {
                  setSearchQuery(event.currentTarget.value);
                }}
                onKeyDown={handleArrowNavigation}
                placeholder="Search mailboxes"
                ref={searchRef}
                value={searchQuery}
              />
            </div>
          )}
          <DropdownMenuViewport
            className="relative"
            data-mailbox-switcher-list
            onKeyDown={handleArrowNavigation}
            ref={listRef}
            // oxlint-disable-next-line shadcn/no-inline-styles -- Freeze measured panel height while dragging to keep the popover anchored.
            style={{ minHeight: dragPanelHeight }}
          >
            <div className="flex flex-col gap-2.5">
              {mailGroups.length > 0 ? (
                <>
                  {onSelectAllInboxes &&
                  mailboxes.some((mailbox) => mailbox.archived !== true) ? (
                    <DropdownMenuItem
                      aria-current={allInboxesActive ? "page" : undefined}
                      data-mailbox-switcher-navigation-item
                      onSelect={onSelectAllInboxes}
                      onFocus={() => void loadCombinedMailPanels()}
                      onMouseEnter={() => void loadCombinedMailPanels()}
                      onPointerDown={() => void loadCombinedMailPanels()}
                    >
                      <Icon
                        aria-hidden
                        icon={allInboxesActive ? Tick02Icon : Mail01Icon}
                      />
                      All inboxes
                    </DropdownMenuItem>
                  ) : null}
                  {groups.map((group, groupIndex) => {
                    const isCollapsed =
                      !isFiltering && collapsedGroupIds.has(group.id);
                    const canReorderMailboxes =
                      !isFiltering && group.mailboxes.length > 1;

                    return (
                      <MailboxTeam
                        collapsed={isCollapsed}
                        disabled={!canReorderGroups}
                        embedded={embedded}
                        group={group}
                        index={groupIndex}
                        key={group.id}
                        onRestored={() => {
                          setDragPanelHeight(undefined);
                        }}
                        onToggle={toggleGroup}
                        sortingTeams={draggingTeam}
                      >
                        {group.mailboxes.length > 0 ? (
                          group.mailboxes.map((mailbox, mailboxIndex) => {
                            const isActive =
                              !allInboxesActive &&
                              mailbox.id === selectedMailboxId;
                            const needsReconnect =
                              mailbox.connectionStatus === "needs_reconnect";
                            const isReconnecting =
                              reconnectingMailboxId === mailbox.id;

                            return (
                              <MailboxRow
                                disabled={
                                  !canReorderMailboxes ||
                                  isCollapsed ||
                                  draggingTeam
                                }
                                groupId={group.id}
                                index={mailboxIndex}
                                mailbox={mailbox}
                                key={mailbox.id}
                              >
                                {(handleRef) => (
                                  <MailboxMenuItem
                                    handleRef={handleRef}
                                    action={
                                      needsReconnect ? (
                                        <Button
                                          aria-label={`Reconnect ${mailbox.emailAddress} through Google`}
                                          data-mailbox-switcher-navigation-action
                                          disabled={isReconnecting}
                                          onClick={(event) => {
                                            event.stopPropagation();
                                            onReconnectMailbox(mailbox);
                                          }}
                                          size="xs"
                                          variant="destructive"
                                        >
                                          <Icon
                                            aria-hidden
                                            size={14}
                                            animation={
                                              isReconnecting
                                                ? "spin"
                                                : undefined
                                            }
                                            icon={
                                              isReconnecting
                                                ? Loading03Icon
                                                : Mail01Icon
                                            }
                                          />
                                          Reconnect
                                        </Button>
                                      ) : undefined
                                    }
                                    isActive={isActive}
                                    onSelect={() => {
                                      onSelectMailboxId(mailbox.id);
                                    }}
                                  >
                                    <MailboxSummary
                                      className="w-full"
                                      mailbox={mailbox}
                                    />
                                  </MailboxMenuItem>
                                )}
                              </MailboxRow>
                            );
                          })
                        ) : (
                          <p className="py-1 ps-8.5 text-caption text-muted-fg">
                            No Mailbox
                          </p>
                        )}
                      </MailboxTeam>
                    );
                  })}
                  <p className="sr-only" id="mailbox-order-help">
                    Alt + Up or Down to reorder the focused team or mailbox.
                  </p>
                  {hiddenArchives && (
                    <p className="px-2 py-3 text-body-sm text-muted-fg">
                      Search by address to find more archived inboxes.
                    </p>
                  )}
                  {isFiltering && groups.length === 0 && (
                    <p className="px-2 py-3 text-body-sm text-muted-fg">
                      No matching mailboxes
                    </p>
                  )}
                  <output aria-live="polite" className="sr-only">
                    {orderAnnouncement}
                  </output>
                </>
              ) : (
                <div className="rounded-md px-2.5 py-2 text-body text-muted-fg">
                  No Mailbox
                </div>
              )}
            </div>
          </DropdownMenuViewport>
          {!embedded && (
            <div
              className="shrink-0 px-1.5 pb-1.5"
              onKeyDown={handleArrowNavigation}
              ref={footerRef}
            >
              <DropdownMenuSeparator />
              <div
                className="grid grid-cols-2"
                data-mailbox-switcher-navigation-row
              >
                <DropdownMenuItem
                  nativeButton={false}
                  onFocus={warmMailboxSettings}
                  onMouseEnter={warmMailboxSettings}
                  onPointerDown={warmMailboxSettings}
                  render={
                    <Link
                      search={{
                        from: returnTo,
                        mailboxView: "add",
                        organizationId,
                        tab: "mailboxes",
                      }}
                      to="/settings"
                    />
                  }
                  data-mailbox-switcher-navigation-item
                >
                  <Icon aria-hidden icon={Add01Icon} />
                  Add mailbox
                </DropdownMenuItem>
                <DropdownMenuItem
                  data-mailbox-switcher-navigation-action
                  data-mailbox-switcher-navigation-item
                  nativeButton={false}
                  render={<Link search={{ organizationId }} to="/console" />}
                  variant="subtle-link"
                >
                  <span className="ml-auto">Open Console</span>
                  <Icon
                    aria-hidden
                    icon={ArrowRight01Icon}
                    size={12}
                    tone="muted"
                  />
                </DropdownMenuItem>
              </div>
            </div>
          )}
        </ReorderProvider>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
