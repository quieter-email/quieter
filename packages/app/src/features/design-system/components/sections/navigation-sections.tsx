"use client";

import {
  ArrowDown01Icon,
  Attachment01Icon,
  CheckmarkCircle02Icon,
  Delete01Icon,
  Edit01Icon,
  InboxIcon,
  MailReply02Icon,
  MailSend02Icon,
  MoreVerticalIcon,
  SlidersHorizontalIcon,
  TextBoldIcon,
  TextItalicIcon,
  UserSwitchIcon,
} from "@hugeicons/core-free-icons";
import { Button } from "@quieter/ui/button";
import { CommandMenu } from "@quieter/ui/command-menu";
import type { CommandMenuItem } from "@quieter/ui/command-menu";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@quieter/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSubmenu,
  DropdownMenuSubmenuContent,
  DropdownMenuSubmenuTrigger,
  DropdownMenuTrigger,
  DropdownMenuViewport,
} from "@quieter/ui/dropdown-menu";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import { Kbd } from "@quieter/ui/kbd";
import { Surface } from "@quieter/ui/surface";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@quieter/ui/tabs";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { Toolbar, ToolbarButton } from "@quieter/ui/toolbar";
import { WorkspaceSidebarButton } from "@quieter/ui/workspace-sidebar";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { ShowcaseRow } from "../showcase-layout";

export const TabsAndToolbarsShowcase = () => {
  const [bold, setBold] = useState(true);
  const [italic, setItalic] = useState(false);

  return (
    <>
      <ShowcaseRow label="Tabs">
        <Tabs className="w-full" defaultValue="reminders">
          <TabsList aria-label="Sample assistant view">
            <TabsTab value="chat" variant="compact">
              Chat
            </TabsTab>
            <TabsTab value="reminders" variant="compact">
              Reminders
              <span className="text-caption text-muted-fg">4</span>
            </TabsTab>
          </TabsList>
          <div className="grid min-h-24">
            <TabsPanel variant="crossfade" value="chat">
              <div className="pt-3">
                <Text size="sm" tone="muted">
                  Ask about your mail.
                </Text>
              </div>
            </TabsPanel>
            <TabsPanel variant="crossfade" value="reminders">
              <Tabs defaultValue="upcoming">
                <TabsList aria-label="Sample reminder view">
                  <TabsTab value="upcoming" variant="plain">
                    Upcoming
                  </TabsTab>
                  <TabsTab value="history" variant="plain">
                    History
                  </TabsTab>
                </TabsList>
                <div className="grid">
                  <TabsPanel value="upcoming" variant="crossfade">
                    <Text size="sm" tone="muted">
                      Four reminders are due today.
                    </Text>
                  </TabsPanel>
                  <TabsPanel value="history" variant="crossfade">
                    <Text size="sm" tone="muted">
                      No reminder history yet.
                    </Text>
                  </TabsPanel>
                </div>
              </Tabs>
            </TabsPanel>
          </div>
        </Tabs>
      </ShowcaseRow>
      <ShowcaseRow label="Workspace navigation">
        <div className="grid w-60 grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1">
          <WorkspaceSidebarButton mode="expanded" treatment="switcher">
            Studio
            <Icon icon={ArrowDown01Icon} />
          </WorkspaceSidebarButton>
          <IconButtonTooltip label="Studio">
            <WorkspaceSidebarButton
              aria-label="Studio"
              mode="rail"
              treatment="switcher"
            >
              <Icon icon={UserSwitchIcon} />
            </WorkspaceSidebarButton>
          </IconButtonTooltip>
          <WorkspaceSidebarButton mode="expanded" treatment="primary">
            <Icon icon={Edit01Icon} />
            Compose
          </WorkspaceSidebarButton>
          <IconButtonTooltip label="Compose">
            <WorkspaceSidebarButton
              aria-label="Compose"
              mode="rail"
              treatment="primary"
            >
              <Icon icon={Edit01Icon} />
            </WorkspaceSidebarButton>
          </IconButtonTooltip>
          <WorkspaceSidebarButton
            aria-current="page"
            mode="expanded"
            treatment="navigation"
          >
            <Icon icon={InboxIcon} />
            Inbox
          </WorkspaceSidebarButton>
          <IconButtonTooltip label="Inbox">
            <WorkspaceSidebarButton
              aria-current="page"
              aria-label="Inbox"
              mode="rail"
              treatment="navigation"
            >
              <Icon icon={InboxIcon} />
            </WorkspaceSidebarButton>
          </IconButtonTooltip>
        </div>
      </ShowcaseRow>
      <ShowcaseRow label="Toolbar">
        <Toolbar aria-label="Sample formatting">
          <ToolbarButton
            aria-label="Bold"
            aria-pressed={bold}
            onClick={() => {
              setBold((current) => !current);
            }}
            size="icon"
            variant={bold ? "selected" : "default"}
          >
            <Icon aria-hidden icon={TextBoldIcon} />
          </ToolbarButton>
          <ToolbarButton
            aria-label="Italic"
            aria-pressed={italic}
            onClick={() => {
              setItalic((current) => !current);
            }}
            size="icon"
            variant={italic ? "selected" : "default"}
          >
            <Icon aria-hidden icon={TextItalicIcon} />
          </ToolbarButton>
          <ToolbarButton>Save draft</ToolbarButton>
        </Toolbar>
      </ShowcaseRow>
      <ShowcaseRow label="Split action">
        <Toolbar aria-label="Sample message actions" chrome="plain">
          <ToolbarButton aria-label="Attach files" size="icon">
            <Icon aria-hidden icon={Attachment01Icon} />
          </ToolbarButton>
          <div className="ms-auto flex">
            <ToolbarButton segment="start" variant="primary">
              Send
            </ToolbarButton>
            <IconButtonTooltip label="Schedule send">
              <ToolbarButton
                aria-label="Schedule send"
                segment="end"
                size="icon"
                variant="primary"
              >
                <Icon aria-hidden icon={ArrowDown01Icon} />
              </ToolbarButton>
            </IconButtonTooltip>
          </div>
        </Toolbar>
      </ShowcaseRow>
      <ShowcaseRow label="Inset toolbar">
        <Surface className="flex w-full max-w-md flex-col" padding="none">
          <div className="px-4 pt-4 pb-10">
            <Text size="sm" tone="muted">
              Thanks for the notes. I will send the files today.
            </Text>
          </div>
          <Toolbar aria-label="Sample composer actions" chrome="inset">
            <ToolbarButton aria-label="Attach files" size="icon">
              <Icon aria-hidden icon={Attachment01Icon} />
            </ToolbarButton>
            <ToolbarButton className="ms-auto">Save draft</ToolbarButton>
            <ToolbarButton variant="primary">
              <Icon aria-hidden icon={MailSend02Icon} />
              Send
            </ToolbarButton>
          </Toolbar>
        </Surface>
      </ShowcaseRow>
    </>
  );
};

const folders = [
  "Inbox",
  "Starred",
  "Snoozed",
  "Sent",
  "Drafts",
  "Scheduled",
  "Archive",
  "Spam",
  "Trash",
];

export const MenusShowcase = () => (
  <>
    <ShowcaseRow label="Menu and submenu">
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="secondary" />}>
          Open menu
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem>Mark as read</DropdownMenuItem>
          <DropdownMenuItem>Archive</DropdownMenuItem>
          <DropdownMenuCheckboxItem defaultChecked>
            Show previews
          </DropdownMenuCheckboxItem>
          <DropdownMenuSubmenu>
            <DropdownMenuSubmenuTrigger>Move to</DropdownMenuSubmenuTrigger>
            <DropdownMenuSubmenuContent>
              <DropdownMenuItem>Inbox</DropdownMenuItem>
              <DropdownMenuItem>Spam</DropdownMenuItem>
            </DropdownMenuSubmenuContent>
          </DropdownMenuSubmenu>
          <DropdownMenuItem tone="destructive">Delete forever</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="subtle-link">
            Open Console
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </ShowcaseRow>
    <ShowcaseRow label="Icon trigger">
      <DropdownMenu>
        <IconButtonTooltip label="Message actions">
          <DropdownMenuTrigger
            aria-label="Open message actions"
            render={<Button chrome="toolbar" size="icon-sm" variant="ghost" />}
          >
            <Icon aria-hidden icon={MoreVerticalIcon} size={14} />
          </DropdownMenuTrigger>
        </IconButtonTooltip>
        <DropdownMenuContent align="end" size="compact">
          <DropdownMenuItem>Reply</DropdownMenuItem>
          <DropdownMenuItem>Forward</DropdownMenuItem>
          <DropdownMenuItem tone="destructive">Move to Trash</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </ShowcaseRow>
    <ShowcaseRow label="Scrolling menu">
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="secondary" />}>
          Move to folder
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" scroll="viewport">
          <DropdownMenuViewport className="max-h-48">
            {folders.map((label) => (
              <DropdownMenuItem key={label}>{label}</DropdownMenuItem>
            ))}
          </DropdownMenuViewport>
        </DropdownMenuContent>
      </DropdownMenu>
    </ShowcaseRow>
    <ShowcaseRow label="Context menu">
      <ContextMenu>
        <ContextMenuTrigger render={<Button variant="secondary" />}>
          Right-click here
        </ContextMenuTrigger>
        <ContextMenuContent align="start">
          <ContextMenuCheckboxItem closeOnSelect defaultChecked>
            Show count
          </ContextMenuCheckboxItem>
          <ContextMenuSeparator />
          <ContextMenuItem>
            <Icon aria-hidden icon={SlidersHorizontalIcon} />
            Customize sidebar
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    </ShowcaseRow>
  </>
);

const sampleCommands: CommandMenuItem[] = [
  {
    group: "Conversation actions",
    icon: <Icon icon={MailReply02Icon} />,
    id: "reply",
    label: "Reply",
    shortcut: (
      <Kbd aria-hidden size="sm">
        R
      </Kbd>
    ),
  },
  {
    disabledReason: "Wait for the current action to finish.",
    group: "Conversation actions",
    icon: <Icon icon={CheckmarkCircle02Icon} />,
    id: "done",
    label: "Mark conversation Done",
    shortcut: (
      <Kbd aria-hidden size="sm">
        E
      </Kbd>
    ),
  },
  {
    group: "Conversation actions",
    icon: <Icon icon={Delete01Icon} />,
    id: "trash",
    label: "Move to Trash",
    shortcut: (
      <Kbd aria-hidden size="sm">
        #
      </Kbd>
    ),
    tone: "destructive",
  },
  {
    group: "Views",
    icon: <Icon icon={InboxIcon} />,
    id: "inbox",
    label: "Go to Inbox",
    shortcut: (
      <span aria-hidden className="flex items-center gap-1">
        <Kbd size="sm">G</Kbd>
        <span className="text-micro text-muted-fg">→</span>
        <Kbd size="sm">I</Kbd>
      </span>
    ),
  },
  {
    description: "alex@example.com",
    group: "Accounts",
    icon: <Icon icon={UserSwitchIcon} />,
    id: "switch",
    label: "Switch to Work",
  },
];

export const CommandMenuShowcase = () => {
  const [highlight, setHighlight] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(true);
  const container = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const reopen = useRef<HTMLButtonElement>(null);
  const items = sampleCommands.filter((item) =>
    item.label.toLowerCase().includes(query.trim().toLowerCase())
  );
  const activeIndex =
    highlight ?? items.findIndex((item) => !item.disabledReason);
  const select = (index: number) => {
    const item = items[index];
    if (item !== undefined && !item.disabledReason) {
      toast(item.label);
    }
  };

  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    const target = container.current;
    if (
      !open ||
      event.defaultPrevented ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      !target ||
      !(
        target.contains(document.activeElement) ||
        ((event.key === "ArrowUp" || event.key === "ArrowDown") &&
          (document.activeElement === document.body ||
            document.activeElement?.matches('a[href="#command-menu"]') ===
              true) &&
          target.matches(":hover"))
      )
    ) {
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      requestAnimationFrame(() => {
        reopen.current?.focus({ preventScroll: true });
      });
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      select(activeIndex);
      return;
    }
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") {
      return;
    }
    event.preventDefault();
    if (!target.contains(document.activeElement)) {
      input.current?.focus({ preventScroll: true });
    }
    const step = event.key === "ArrowDown" ? 1 : -1;
    for (let offset = 1; offset <= items.length; offset += 1) {
      const index = (activeIndex + step * offset + items.length) % items.length;
      if (!items[index]?.disabledReason) {
        setHighlight(index);
        document
          .querySelector(`#showcase-commands-${index}`)
          ?.scrollIntoView({ block: "nearest" });
        break;
      }
    }
  });
  useEffect(() => {
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("keydown", handleKey);
    };
  }, []);

  return (
    <div className="min-h-84 sm:min-h-96">
      {open ? (
        <div
          ref={container}
          className="overflow-hidden rounded-panel border border-fg/10 bg-panel"
        >
          <CommandMenu
            activeIndex={activeIndex}
            chrome="dialog"
            id="showcase-commands"
            items={items}
            label="Sample commands"
            onHighlight={(index) => {
              if (!items[index]?.disabledReason) {
                setHighlight(index);
              }
            }}
            onSelect={select}
            search={
              <Input
                aria-activedescendant={
                  activeIndex >= 0
                    ? `showcase-commands-${activeIndex}`
                    : undefined
                }
                aria-autocomplete="list"
                aria-controls="showcase-commands"
                aria-expanded
                aria-label="Search commands"
                chrome="command"
                onChange={(event) => {
                  setQuery(event.target.value);
                  setHighlight(null);
                }}
                placeholder="Search commands"
                ref={input}
                // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Input controls the external command listbox.
                role="combobox"
                value={query}
              />
            }
            selectionHint="select"
          />
        </div>
      ) : (
        <Button
          onClick={() => {
            setOpen(true);
            requestAnimationFrame(() => {
              input.current?.focus({ preventScroll: true });
            });
          }}
          ref={reopen}
          variant="secondary"
        >
          Open command menu
        </Button>
      )}
    </div>
  );
};
