"use client";

import {
  Add01Icon,
  ArrowDown01Icon,
  Delete02Icon,
  Edit01Icon,
  LayoutRightIcon,
  Search01Icon,
  Tick01Icon,
} from "@hugeicons/core-free-icons";
import { CHAT_RENAME_MAX_LENGTH } from "@quieter/ai/chat-context";
import { reminderListOptions } from "@quieter/app/features/reminders/reminder-query";
import { RemindersPanel } from "@quieter/app/features/reminders/reminders-panel";
import type { ReminderOpenRequest } from "@quieter/app/features/reminders/reminders-panel";
import { chatQueryOptions } from "@quieter/app/lib/chat-query";
import type { ChatListHistory } from "@quieter/app/lib/chat-query";
import { toastError } from "@quieter/app/lib/error-toast";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@quieter/ui/alert-dialog";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@quieter/ui/dropdown-menu";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import { Tabs, TabsList, TabsTab } from "@quieter/ui/tabs";
import { Text } from "@quieter/ui/text";
import {
  WorkspaceHeader,
  workspaceSectionVariants,
  workspaceGutterClassName,
} from "@quieter/ui/workspace-section";
import { useQuery } from "@tanstack/react-query";
import { Activity, useEffect, useEffectEvent, useRef, useState } from "react";
import type { ReactNode, SubmitEvent } from "react";

import { SemanticHistorySearch } from "./semantic-history-search";

export type AssistantSidebarChat = { id: string; title: string | null };

type AssistantSidebarProps = {
  tab: "chat" | "reminders";
  onTabChange: (tab: "chat" | "reminders") => void;
  reminderRequest: ReminderOpenRequest | null;
  demo: boolean;
  activeChatId: string | null;
  children: ReactNode;
  focusRequest: number;
  id: string;
  history: ChatListHistory;
  mailboxId: string;
  onChatSelect: (chatId: string, messageId?: string) => void;
  onDeleteChat: (chatId: string) => Promise<void>;
  onFocusRequestHandled?: (request: number) => void;
  onMinimize: () => void;
  onNewChat: () => void;
  onRenameChat: (chatId: string, title: string) => Promise<void>;
  open: boolean;
};

export const AssistantSidebar = ({
  tab,
  onTabChange,
  reminderRequest,
  demo,
  activeChatId,
  children,
  focusRequest,
  id,
  history,
  mailboxId,
  onChatSelect,
  onDeleteChat,
  onFocusRequestHandled,
  onMinimize,
  onNewChat,
  onRenameChat,
  open,
}: AssistantSidebarProps) => {
  const reminders = useQuery(reminderListOptions(mailboxId, "active", demo));
  const reminderCount =
    reminders.data?.items.filter((reminder) => reminder.status === "active")
      .length ?? 0;
  const panelRef = useRef<HTMLDialogElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const deleteCancelRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRequestRef = useRef(0);
  const { data: savedChat } = useQuery({
    ...chatQueryOptions(mailboxId, activeChatId),
    enabled: false,
  });
  const chats = new Map(
    history.data?.pages.flatMap((page) =>
      page.items.map((chat) => [chat.id, chat])
    )
  );
  const activeChat = chats.get(activeChatId ?? "") ?? savedChat;
  let loadMoreLabel = "Load more";
  if (history.isFetchingNextPage) {
    loadMoreLabel = "Loading more…";
  } else if (history.isFetchNextPageError) {
    loadMoreLabel = "Try loading more again";
  }
  const [renamingChat, setRenamingChat] = useState<AssistantSidebarChat | null>(
    null
  );
  const [renameTitle, setRenameTitle] = useState("");
  const [deletingChat, setDeletingChat] = useState<{
    chat: AssistantSidebarChat;
    mailboxId: string;
  } | null>(null);
  const [pendingAction, setPendingAction] = useState<
    "delete" | "rename" | null
  >(null);
  const [historySearchOpen, setHistorySearchOpen] = useState(false);
  const renameLength = renameTitle.trim().length;
  const canRename = renameLength > 0 && renameLength <= CHAT_RENAME_MAX_LENGTH;

  const closeHistorySearch = () => {
    setHistorySearchOpen(false);
    window.requestAnimationFrame(() => {
      const panel = panelRef.current;
      (
        panel?.querySelector<HTMLElement>(
          '[data-assistant-composer] [contenteditable="true"]'
        ) ?? panel
      )?.focus({ preventScroll: true });
    });
  };

  const startRename = () => {
    if (activeChat === undefined) {
      return;
    }
    setRenamingChat(activeChat);
    setRenameTitle(activeChat.title?.trim() || "New chat");
    window.requestAnimationFrame(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    });
  };
  const submitRename = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const title = renameTitle.trim();
    if (renamingChat === null || pendingAction !== null || !canRename) {
      return;
    }

    setPendingAction("rename");
    try {
      await onRenameChat(renamingChat.id, title);
      setRenamingChat(null);
    } catch (error) {
      toastError(error, { boundary: "assistant-rename" });
    } finally {
      setPendingAction(null);
    }
  };
  const deleteConfirmedChat = async () => {
    if (
      deletingChat?.mailboxId !== mailboxId ||
      deletingChat.chat.id !== activeChatId ||
      pendingAction !== null
    ) {
      return;
    }

    setPendingAction("delete");
    try {
      await onDeleteChat(deletingChat.chat.id);
      setDeletingChat(null);
    } catch (error) {
      toastError(error, { boundary: "assistant-delete" });
    } finally {
      setPendingAction(null);
    }
  };

  const notifyFocusRequestHandled = useEffectEvent((request: number) => {
    onFocusRequestHandled?.(request);
  });

  useEffect((): (() => void) | undefined => {
    if (focusRequest <= 0) {
      previousFocusRequestRef.current = 0;
      return undefined;
    }
    const requested = focusRequest !== previousFocusRequestRef.current;
    if (!open || !requested) {
      return undefined;
    }
    const acknowledgeFocus = () => {
      previousFocusRequestRef.current = focusRequest;
      notifyFocusRequestHandled(focusRequest);
    };
    const panel = panelRef.current;
    if (tab === "reminders" || historySearchOpen) {
      const frame = window.requestAnimationFrame(() => {
        (
          (tab === "chat"
            ? panel?.querySelector<HTMLElement>("[data-history-search] input")
            : null) ?? panel
        )?.focus({ preventScroll: true });
        acknowledgeFocus();
      });
      return () => {
        window.cancelAnimationFrame(frame);
      };
    }
    const observer = new MutationObserver(() => {
      const composer = panel?.querySelector<HTMLElement>(
        '[data-assistant-composer] [contenteditable="true"]'
      );
      if (composer) {
        if (document.activeElement === panel) {
          composer.focus({ preventScroll: true });
        }
        observer.disconnect();
        acknowledgeFocus();
      }
    });
    const frame = window.requestAnimationFrame(() => {
      const composer = panel?.querySelector<HTMLElement>(
        '[data-assistant-composer] [contenteditable="true"]'
      );
      (composer ?? panel)?.focus({ preventScroll: true });
      if (composer || !panel) {
        acknowledgeFocus();
        return;
      }
      observer.observe(panel, {
        attributeFilter: ["contenteditable"],
        childList: true,
        subtree: true,
      });
    });
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [focusRequest, historySearchOpen, open, tab]);

  return (
    <aside
      aria-hidden={!open}
      aria-label="quieter assistant"
      className={cn(workspaceGutterClassName, "relative h-full w-full")}
      data-assistant-sidebar
      id={id}
      inert={!open}
    >
      <div
        className="absolute inset-0 p-(--workspace-gutter) xl:pl-0"
        data-assistant-surface
      >
        <dialog
          aria-label="quieter assistant"
          className={cn(
            workspaceSectionVariants({ layout: "surface" }),
            "relative m-0 h-full w-full p-0 text-fg outline-hidden"
          )}
          data-assistant-panel
          open
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.defaultPrevented) {
              event.preventDefault();
              if (tab === "chat" && historySearchOpen) {
                closeHistorySearch();
              } else {
                onMinimize();
              }
            }
          }}
          ref={panelRef}
          tabIndex={-1}
        >
          <WorkspaceHeader>
            <div className="-ms-1 flex items-center justify-between gap-2">
              <Tabs
                value={tab}
                onValueChange={(value: unknown) => {
                  if (value === "chat" || value === "reminders") {
                    onTabChange(value);
                  }
                }}
              >
                <TabsList aria-label="Assistant view">
                  <TabsTab value="chat" variant="compact">
                    Chat
                  </TabsTab>
                  <TabsTab value="reminders" variant="compact">
                    Reminders
                    {reminderCount > 0 ? (
                      <span className="text-micro text-muted-fg">
                        {reminderCount}
                      </span>
                    ) : null}
                  </TabsTab>
                </TabsList>
              </Tabs>
              <IconButtonTooltip label="Collapse assistant sidebar">
                <Button
                  chrome="toolbar"
                  aria-controls={id}
                  aria-expanded={open}
                  aria-label="Collapse assistant sidebar"
                  className="-me-1"
                  onClick={onMinimize}
                  size="icon-sm"
                  type="button"
                  variant="ghost"
                >
                  <Icon aria-hidden icon={LayoutRightIcon} />
                </Button>
              </IconButtonTooltip>
            </div>
          </WorkspaceHeader>
          <div hidden={tab !== "chat" || historySearchOpen}>
            <div className="flex min-h-8 items-center gap-2 px-3">
              <div className="min-w-0 flex-1">
                <DropdownMenu key={open ? "visible" : "hidden"}>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        chrome="toolbar"
                        size="sm"
                        variant="ghost"
                        className="max-w-full"
                      />
                    }
                    type="button"
                  >
                    <span className="sr-only">Open conversation history, </span>
                    <Text as="span" size="caption" truncate>
                      {activeChat
                        ? activeChat.title?.trim() || "New chat"
                        : "New chat"}
                    </Text>
                    <Icon
                      aria-hidden
                      size={14}
                      tone="muted"
                      icon={ArrowDown01Icon}
                    />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="start"
                    className="w-72"
                    data-assistant-panel
                  >
                    <DropdownMenuItem
                      onSelect={() => {
                        setHistorySearchOpen(true);
                      }}
                    >
                      Search conversations
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <p className="px-2 py-1.5 text-caption text-muted-fg">
                      Conversations
                    </p>
                    <div className="max-h-56 overflow-y-auto">
                      {history.isEnabled && history.isPending ? (
                        <output className="block px-2 py-3 text-caption text-muted-fg">
                          Loading conversations…
                        </output>
                      ) : null}
                      {history.isError && history.data === undefined ? (
                        <>
                          <p
                            className="px-2 py-1.5 text-caption text-muted-fg"
                            role="alert"
                          >
                            Could not load conversations.
                          </p>
                          <DropdownMenuItem
                            closeOnSelect={false}
                            onSelect={() => {
                              void history.refetch();
                            }}
                          >
                            Try again
                          </DropdownMenuItem>
                        </>
                      ) : null}
                      {chats.size === 0 &&
                      (!history.isEnabled || history.isSuccess) ? (
                        <p className="px-2 py-3 text-caption text-muted-fg">
                          No conversations yet
                        </p>
                      ) : null}
                      {[...chats.values()].map((chat) => (
                        <DropdownMenuItem
                          // oxlint-disable-next-line shadcn/no-restyle -- Active conversation keeps its highlight.
                          className={cn("w-full", {
                            // oxlint-disable-next-line shadcn/no-restyle -- Active conversation keeps its highlight.
                            "bg-muted": chat.id === activeChatId,
                          })}
                          key={chat.id}
                          onSelect={() => {
                            onChatSelect(chat.id);
                          }}
                        >
                          <span className="truncate">
                            {chat.title?.trim() || "New chat"}
                          </span>
                        </DropdownMenuItem>
                      ))}
                      {history.hasNextPage ? (
                        <DropdownMenuItem
                          closeOnSelect={false}
                          disabled={history.isFetching}
                          onSelect={() => {
                            void history.fetchNextPage({
                              cancelRefetch: false,
                            });
                          }}
                        >
                          {loadMoreLabel}
                        </DropdownMenuItem>
                      ) : null}
                    </div>
                    {activeChat === undefined ? null : (
                      <>
                        <DropdownMenuSeparator />
                        {renamingChat?.id === activeChat.id ? (
                          <form
                            className="flex items-center gap-1 px-1 py-1"
                            onSubmit={(event) => {
                              void submitRename(event);
                            }}
                          >
                            <Input
                              aria-label="Conversation title"
                              maxLength={CHAT_RENAME_MAX_LENGTH}
                              onChange={(event) => {
                                setRenameTitle(event.target.value);
                              }}
                              onKeyDown={(event) => {
                                if (event.key === "Escape") {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  if (pendingAction === null) {
                                    setRenamingChat(null);
                                  }
                                }
                              }}
                              readOnly={pendingAction === "rename"}
                              ref={renameInputRef}
                              value={renameTitle}
                            />
                            <IconButtonTooltip label="Confirm rename">
                              <Button
                                aria-label="Confirm rename"
                                disabled={!canRename}
                                pending={pendingAction === "rename"}
                                size="icon-sm"
                                type="submit"
                                variant="ghost"
                              >
                                <Icon aria-hidden size={14} icon={Tick01Icon} />
                              </Button>
                            </IconButtonTooltip>
                          </form>
                        ) : (
                          <DropdownMenuItem
                            closeOnSelect={false}
                            disabled={pendingAction !== null}
                            onSelect={startRename}
                          >
                            <Icon aria-hidden size={14} icon={Edit01Icon} />
                            Rename conversation
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem
                          disabled={pendingAction !== null}
                          onSelect={() => {
                            setDeletingChat({ chat: activeChat, mailboxId });
                          }}
                          tone="destructive"
                        >
                          <Icon aria-hidden size={14} icon={Delete02Icon} />
                          Delete conversation
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              <IconButtonTooltip label="Search conversations">
                <Button
                  chrome="toolbar"
                  aria-label="Search conversations"
                  onClick={() => {
                    setHistorySearchOpen(true);
                  }}
                  size="icon-sm"
                  variant="ghost"
                >
                  <Icon aria-hidden icon={Search01Icon} />
                </Button>
              </IconButtonTooltip>
              <IconButtonTooltip label="New conversation">
                <Button
                  chrome="toolbar"
                  aria-label="New conversation"
                  onClick={onNewChat}
                  size="icon-sm"
                  type="button"
                  variant="ghost"
                >
                  <Icon aria-hidden icon={Add01Icon} />
                </Button>
              </IconButtonTooltip>
            </div>
          </div>
          {historySearchOpen ? (
            <div
              className={cn("min-h-0 flex-1 flex-col", {
                flex: tab === "chat",
                hidden: tab !== "chat",
              })}
              inert={tab !== "chat"}
            >
              <SemanticHistorySearch
                active={open && tab === "chat"}
                key={mailboxId}
                mailboxId={mailboxId}
                onBack={closeHistorySearch}
                onChatSelect={(chatId, messageId) => {
                  onChatSelect(chatId, messageId);
                  closeHistorySearch();
                }}
              />
            </div>
          ) : null}
          <div
            className={cn("min-h-0 flex-1 flex-col", {
              flex: tab === "chat" && !historySearchOpen,
              hidden: tab !== "chat" || historySearchOpen,
            })}
            inert={tab !== "chat" || historySearchOpen}
          >
            {children}
          </div>
          <Activity mode={tab === "reminders" ? "visible" : "hidden"}>
            <div className="flex min-h-0 flex-1 flex-col">
              <RemindersPanel
                key={`${mailboxId}:${reminderRequest?.id ?? "list"}`}
                mailboxId={mailboxId}
                demo={demo}
                request={reminderRequest}
              />
            </div>
          </Activity>
        </dialog>
        <AlertDialog
          open={
            open &&
            deletingChat?.mailboxId === mailboxId &&
            deletingChat.chat.id === activeChatId
          }
          onOpenChange={(nextOpen) => {
            if (!nextOpen && pendingAction !== "delete") {
              setDeletingChat(null);
            }
          }}
        >
          <AlertDialogContent initialFocus={deleteCancelRef}>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete conversation?</AlertDialogTitle>
              <AlertDialogDescription>
                This permanently deletes{" "}
                <span className="wrap-anywhere">
                  “{deletingChat?.chat.title?.trim() || "New chat"}”
                </span>{" "}
                and all of its messages.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <Button
                disabled={pendingAction === "delete"}
                onClick={() => {
                  setDeletingChat(null);
                }}
                ref={deleteCancelRef}
                type="button"
                variant="secondary"
              >
                Cancel
              </Button>
              <Button
                onClick={() => {
                  void deleteConfirmedChat();
                }}
                pending={pendingAction === "delete"}
                type="button"
                variant="destructive"
              >
                Delete conversation
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </aside>
  );
};
