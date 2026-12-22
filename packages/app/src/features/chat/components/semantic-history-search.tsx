"use client";

import { Cancel01Icon, Search01Icon } from "@hugeicons/core-free-icons";
import {
  SemanticSearchResults,
  SemanticSearchStatus,
} from "@quieter/app/features/semantic-search/semantic-search-results";
import { useSemanticSearch } from "@quieter/app/features/semantic-search/use-semantic-search";
import type { SubmittedSemanticSearch } from "@quieter/app/features/semantic-search/use-semantic-search";
import type { ChatListHistory } from "@quieter/app/lib/chat-query";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import { InputGroup } from "@quieter/ui/input-group";
import { PopupMenuButton, PopupMenuGroupLabel } from "@quieter/ui/popup-menu";
import { Separator } from "@quieter/ui/separator";
import { useState, useRef } from "react";
import type { ReactNode } from "react";

import type { AssistantSidebarChat } from "./assistant-sidebar";

const followResultsHeight = (content: HTMLDivElement) => {
  const observer = new ResizeObserver(([entry]) => {
    const height = entry?.borderBoxSize[0]?.blockSize;
    if (height !== undefined && content.parentElement) {
      content.parentElement.style.height = `${height}px`;
    }
  });
  observer.observe(content);
  return () => {
    observer.disconnect();
  };
};

export const SemanticHistorySearch = ({
  activeChatId,
  chats,
  children,
  history,
  mailboxId,
  onChatSelect,
}: {
  activeChatId: string | null;
  chats: AssistantSidebarChat[];
  children: ReactNode;
  history: ChatListHistory;
  mailboxId: string;
  onChatSelect: (chatId: string, messageId?: string) => void;
}) => {
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState<SubmittedSemanticSearch | null>(
    null
  );
  const term = query.trim();
  const state = useSemanticSearch({
    active: submitted !== null,
    kind: "chat",
    mailboxId,
    poll: true,
    submitted,
  });
  const filter = term.toLowerCase();
  const matches = chats.filter((chat) =>
    (chat.title?.trim() || "New chat").toLowerCase().includes(filter)
  );
  let loadMoreLabel = "Load more";
  if (history.isFetchingNextPage) {
    loadMoreLabel = "Loading more…";
  } else if (history.isFetchNextPageError) {
    loadMoreLabel = "Try loading more again";
  }

  const clear = () => {
    setQuery("");
    setSubmitted(null);
    input.current?.focus();
  };
  const submit = () => {
    if (term && !state.search.isFetching) {
      input.current?.focus();
      setSubmitted((previous) => ({
        query: term,
        request: (previous?.request ?? 0) + 1,
      }));
    }
  };
  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- Delegate navigation from the search input and result buttons without adding a tab stop.
    <search
      aria-label="Conversation search"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.defaultPrevented) {
          return;
        }
        if (event.key === "Escape" && query) {
          event.preventDefault();
          event.stopPropagation();
          clear();
          return;
        }
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
          return;
        }
        const rows = [
          ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
            "[data-history-rows] button:enabled"
          ),
        ];
        const current =
          event.target instanceof HTMLButtonElement
            ? rows.indexOf(event.target)
            : -1;
        if (current === -1 && event.target !== input.current) {
          return;
        }
        event.preventDefault();
        let next = current + 1;
        if (event.key === "ArrowUp") {
          next = current === -1 ? rows.length - 1 : current - 1;
        }
        (rows[next] ?? input.current)?.focus();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <InputGroup>
          <Icon
            aria-hidden
            icon={Search01Icon}
            size={14}
            tone="muted"
            className="ms-2.5"
          />
          <Input
            ref={input}
            aria-label="Search conversations"
            chrome="attached"
            enterKeyHint="search"
            maxLength={2000}
            value={query}
            placeholder="Search conversations"
            onChange={(event) => {
              setQuery(event.target.value);
              setSubmitted(null);
            }}
          />
          {query && (
            <IconButtonTooltip label="Clear search">
              <Button
                aria-label="Clear search"
                className="me-1"
                variant="ghost"
                size="icon-xs"
                type="button"
                onClick={clear}
              >
                <Icon aria-hidden icon={Cancel01Icon} />
              </Button>
            </IconButtonTooltip>
          )}
        </InputGroup>
      </form>
      {/* oxlint-disable-next-line shadcn/no-arbitrary-values -- Follow the measured list height without scaling the text. */}
      <div className="mt-1.5 overflow-clip transition-[height] duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) motion-reduce:transition-none">
        <div data-history-rows ref={followResultsHeight} className="flow-root">
          {submitted === null && (
            <PopupMenuGroupLabel>
              {term ? "Matching titles" : "Conversations"}
            </PopupMenuGroupLabel>
          )}
          <div
            className="max-h-56 overflow-y-auto overscroll-contain"
            key={submitted?.request ?? "history"}
          >
            {submitted === null ? (
              <>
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
                    <PopupMenuButton
                      onClick={() => {
                        void history.refetch();
                      }}
                    >
                      Try again
                    </PopupMenuButton>
                  </>
                ) : null}
                {matches.length === 0 &&
                (!history.isEnabled || history.isSuccess) ? (
                  <p className="px-2 py-3 text-caption text-muted-fg">
                    {term ? "No matching titles" : "No conversations yet"}
                  </p>
                ) : null}

                {matches.map((chat) => (
                  <PopupMenuButton
                    key={chat.id}
                    highlighted={chat.id === activeChatId}
                    aria-current={chat.id === activeChatId}
                    onClick={() => {
                      onChatSelect(chat.id);
                    }}
                  >
                    <span className="truncate">
                      {chat.title?.trim() || "New chat"}
                    </span>
                  </PopupMenuButton>
                ))}

                {!term && history.hasNextPage ? (
                  <PopupMenuButton
                    disabled={history.isFetching}
                    onClick={() => {
                      void history.fetchNextPage({
                        cancelRefetch: false,
                      });
                    }}
                  >
                    {loadMoreLabel}
                  </PopupMenuButton>
                ) : null}
              </>
            ) : (
              <>
                <SemanticSearchResults
                  idleHint="Preparing search…"
                  onOpen={(item) => {
                    if (item.kind === "chat") {
                      onChatSelect(item.chatId, item.messageId);
                    }
                  }}
                  onRetry={submit}
                  state={state}
                />
                <div className="mx-3">
                  <SemanticSearchStatus state={state} />
                </div>
              </>
            )}
          </div>
          {term && submitted === null ? (
            <>
              <Separator className="my-1.5" />
              <PopupMenuButton onClick={submit}>
                <Icon aria-hidden icon={Search01Icon} size={14} tone="muted" />
                Search all conversations
              </PopupMenuButton>
            </>
          ) : null}
          {!term && children}
        </div>
      </div>
    </search>
  );
};
