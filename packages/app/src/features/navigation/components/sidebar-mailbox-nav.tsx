"use client";

import {
  AlarmClockIcon,
  CheckmarkCircle02Icon,
  Delete01Icon,
  Delete02Icon,
  Edit01Icon,
  InboxIcon,
  Mail01Icon,
  MailSend02Icon,
  StarIcon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { ShortcutHint } from "@quieter/app/features/hotkeys/components/shortcut-hint";
import type { KeyboardShortcutId } from "@quieter/app/features/hotkeys/domain/keyboard-shortcuts";
import {
  SidebarMailboxNavItem,
  SidebarMode,
} from "@quieter/app/features/navigation/components/sidebar-nav-item";
import type { MailboxCategory } from "@quieter/app/lib/mail";
import { use } from "react";
import type { ReactElement } from "react";

import { useSidebarMailCounts } from "../domain/sidebar-mail-counts";
import type { SidebarItemLayout } from "../domain/sidebar-preferences";
import { SidebarContextMenu } from "./sidebar-context-menu";
import { SidebarSectionItems } from "./sidebar-section-items";

const SIDEBAR_MAILBOX_ITEMS: readonly {
  id: MailboxCategory;
  icon: IconSvgElement;
  label: string;
  shortcutId?: KeyboardShortcutId;
}[] = [
  {
    icon: StarIcon,
    id: "important",
    label: "Important",
    shortcutId: "go-important",
  },
  { icon: InboxIcon, id: "inbox", label: "Inbox", shortcutId: "go-inbox" },
  {
    icon: CheckmarkCircle02Icon,
    id: "done",
    label: "Done",
    shortcutId: "go-done",
  },
  { icon: Mail01Icon, id: "unread", label: "Unread", shortcutId: "go-unread" },
  { icon: MailSend02Icon, id: "sent", label: "Sent", shortcutId: "go-sent" },
  { icon: Edit01Icon, id: "drafts", label: "Drafts", shortcutId: "go-drafts" },
  { icon: Delete01Icon, id: "trash", label: "Trash", shortcutId: "go-trash" },
  { icon: Delete02Icon, id: "spam", label: "Spam", shortcutId: "go-spam" },
  {
    icon: AlarmClockIcon,
    id: "later",
    label: "Later",
    shortcutId: "go-later",
  },
];
export const getSidebarMailItems = (
  mailboxProvider: "api" | "gmail" | "managed" | null,
  importantMailEnabled: boolean
) =>
  (mailboxProvider === "api"
    ? SIDEBAR_MAILBOX_ITEMS.filter((item) => item.id === "sent")
    : SIDEBAR_MAILBOX_ITEMS.filter(
        (item) => importantMailEnabled || item.id !== "important"
      )
  ).map((item) => ({ ...item, countable: true as const }));

export type MailNavigationEntry =
  | ReturnType<typeof getSidebarMailItems>[number]
  | { id: string; label: string; icon: IconSvgElement; content: ReactElement };

type SidebarMailboxNavProps = {
  allInboxesActive: boolean;
  userId: string;
  mailboxes: Parameters<typeof useSidebarMailCounts>[0]["mailboxes"];
  countEntries: readonly string[];
  onSetCounts: (ids: readonly string[], enabled: boolean) => void;
  layout: SidebarItemLayout;

  embedded: boolean;
  mailboxId: string | null;
  mailboxItems: MailNavigationEntry[];
  onRequestClose?: () => void;
  selectedMailbox: MailboxCategory | null;
  onSelectMailbox: (mailbox: MailboxCategory) => void;
};

export const SidebarMailboxNav = ({
  allInboxesActive,
  userId,
  mailboxes,
  countEntries,
  onSetCounts,
  layout,

  embedded,
  mailboxId,
  mailboxItems,
  onRequestClose,
  onSelectMailbox,
  selectedMailbox,
}: SidebarMailboxNavProps) => {
  const countableIds =
    !embedded && (mailboxId !== null || allInboxesActive)
      ? mailboxItems.flatMap((item) => ("content" in item ? [] : [item.id]))
      : [];
  const enabledCounts = countableIds.filter((id) => countEntries.includes(id));

  const counts = useSidebarMailCounts({
    allInboxesActive,
    entries: enabledCounts,
    mailboxId,
    mailboxes,
    userId,
  });

  const mode = use(SidebarMode);
  const countActions = [
    ...(enabledCounts.length < countableIds.length
      ? [
          {
            label: "Show all counts",
            onSelect: () => {
              onSetCounts(countableIds, true);
            },
          },
        ]
      : []),
    ...(enabledCounts.length > 0
      ? [
          {
            label: "Hide all counts",
            onSelect: () => {
              onSetCounts(countableIds, false);
            },
          },
        ]
      : []),
  ];
  return (
    <nav aria-label="Mailboxes" className="flex flex-col">
      {mode === "standard" && (
        <SidebarContextMenu actions={countActions} className="mt-2 mb-1">
          <p className="px-3 text-caption font-medium text-muted-fg">Mail</p>
        </SidebarContextMenu>
      )}
      <SidebarSectionItems
        items={mailboxItems}
        layout={layout}
        sectionLabel="Mail"
        separateAfter={layout.order === undefined ? "calendar" : undefined}
        renderItem={(item) => {
          if ("content" in item) {
            return item.content;
          }
          const showCount = enabledCounts.includes(item.id);
          const count = counts.get(item.id);
          const isActive = selectedMailbox === item.id;

          return (
            <div className="w-full" key={item.id}>
              <SidebarContextMenu
                actions={
                  countableIds.includes(item.id)
                    ? [
                        {
                          checked: showCount,
                          label: "Show count",
                          onCheckedChange: (checked: boolean) => {
                            onSetCounts([item.id], checked);
                          },
                        },
                        ...countActions,
                      ]
                    : []
                }
              >
                <SidebarMailboxNavItem
                  active={isActive}
                  entry={item}
                  aria-current={isActive ? "page" : undefined}
                  mailboxSearch={
                    embedded
                      ? undefined
                      : {
                          mailbox: item.id,
                          mailboxId,
                          messageId: null,
                          query: null,
                          threadId: null,
                          view: allInboxesActive ? "all-inboxes" : "inbox",
                          workspace: null,
                        }
                  }
                  onClick={() => {
                    if (embedded) {
                      onSelectMailbox(item.id);
                    }
                    onRequestClose?.();
                  }}
                  type="button"
                  variant="ghost"
                >
                  <span className="truncate">{item.label}</span>
                  <span className="ml-auto flex shrink-0 items-center gap-2 empty:hidden">
                    {showCount && count !== undefined && (
                      <span
                        className="text-micro text-muted-fg tabular-nums"
                        title={`Total in ${item.label}`}
                      >
                        {count > 99 ? "99+" : count}
                      </span>
                    )}
                    {!embedded && mailboxId !== null && item.shortcutId && (
                      <ShortcutHint
                        className={
                          mode === "standard"
                            ? undefined
                            : "hidden group-focus-within:inline-flex group-hover:inline-flex"
                        }
                        shortcutId={item.shortcutId}
                      />
                    )}
                  </span>
                </SidebarMailboxNavItem>
              </SidebarContextMenu>
            </div>
          );
        }}
      />
    </nav>
  );
};
