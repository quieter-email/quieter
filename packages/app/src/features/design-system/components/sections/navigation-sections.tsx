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
import { Kbd } from "@quieter/ui/kbd";
import { Surface } from "@quieter/ui/surface";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@quieter/ui/tabs";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { Toolbar, ToolbarButton } from "@quieter/ui/toolbar";
import { WorkspaceSidebarButton } from "@quieter/ui/workspace-sidebar";
import { useState } from "react";

import { ShowcaseRow } from "../showcase-layout";

export const TabsAndToolbarsShowcase = () => {
  const [bold, setBold] = useState(true);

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
          <TabsPanel value="chat">
            <div className="pt-3">
              <Text size="sm" tone="muted">
                Ask about your mail.
              </Text>
            </div>
          </TabsPanel>
          <TabsPanel value="reminders">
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
        </Tabs>
      </ShowcaseRow>
      <ShowcaseRow label="Workspace navigation">
        <div className="flex items-start gap-4">
          <div className="flex w-48 flex-col gap-1">
            <WorkspaceSidebarButton mode="expanded" treatment="switcher">
              Studio
              <Icon icon={ArrowDown01Icon} />
            </WorkspaceSidebarButton>
            <WorkspaceSidebarButton mode="expanded" treatment="primary">
              <Icon icon={Edit01Icon} />
              Compose
            </WorkspaceSidebarButton>
            <WorkspaceSidebarButton mode="expanded" treatment="navigation">
              <Icon icon={InboxIcon} />
              Inbox
            </WorkspaceSidebarButton>
          </div>
          <div className="flex flex-col gap-1">
            <IconButtonTooltip label="Compose">
              <WorkspaceSidebarButton
                aria-label="Compose"
                mode="rail"
                treatment="primary"
              >
                <Icon icon={Edit01Icon} />
              </WorkspaceSidebarButton>
            </IconButtonTooltip>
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
          <ToolbarButton aria-label="Italic" size="icon">
            <Icon aria-hidden icon={TextItalicIcon} />
          </ToolbarButton>
          <ToolbarButton>Save draft</ToolbarButton>
        </Toolbar>
      </ShowcaseRow>
      <ShowcaseRow label="Plain toolbar with split action">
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
        <Surface className="w-full max-w-md" padding="none">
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

export const CommandMenuShowcase = () => {
  const [activeIndex, setActiveIndex] = useState(0);

  return (
    <div className="overflow-hidden rounded-panel border border-fg/10 bg-panel">
      <CommandMenu
        activeIndex={activeIndex}
        chrome="dialog"
        id="showcase-commands"
        items={[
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
        ]}
        onHighlight={setActiveIndex}
        onSelect={() => {
          toast("Sample command selected");
        }}
        selectionHint="select"
      />
    </div>
  );
};
