"use client";

import { Alert02Icon, ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { CHAT_HISTORY_WINDOW_MESSAGES } from "@quieter/ai/chat-context";
import {
  ChatEntry,
  ChatMessage,
} from "@quieter/app/features/chat/components/chat-message";
import {
  getMessageText,
  hasAssistantContent,
} from "@quieter/app/features/chat/domain/chat-messages";
import type { ChatToolApproval } from "@quieter/app/features/chat/domain/chat-tools";
import type { ChatViewProps } from "@quieter/app/features/chat/types";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Text } from "@quieter/ui/text";
import type { UIMessage } from "ai";
import { useReducedMotion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ComponentProps } from "react";

type ChatTranscriptProps = {
  approvals: ChatToolApproval[];
  completedAssistantMessageId?: string | null;
  docked: boolean;
  edit?: ComponentProps<typeof ChatMessage>["edit"];
  errorMessage?: string;
  isStreaming: boolean;
  messages: UIMessage[];
  missingReveal?: boolean;
  newUserMessageId?: string | null;
  olderMessages?: {
    matching: boolean;
    onLoad: () => void;
    status: "error" | "loading" | "ready";
  };
  onQuote?: (text: string) => void;
  onRetry?: () => void;
  onSuggestion?: (text: string) => void;
  requestPending?: boolean;
  recoverConnectorWrite?: ComponentProps<
    typeof ChatMessage
  >["recoverConnectorWrite"];
  revealMessage?: ChatViewProps["revealMessage"];
};

const SCROLL_THRESHOLD = 120;

const getBubbleStack = (index: number, length: number) => {
  if (length === 1) {
    return "single";
  }
  if (index === 0) {
    return "first";
  }
  return index === length - 1 ? "last" : "middle";
};

export const ChatTranscript = ({
  approvals,
  completedAssistantMessageId = null,
  docked,
  edit,
  errorMessage,
  isStreaming,
  messages,
  missingReveal = false,
  newUserMessageId = null,
  olderMessages,
  onQuote,
  onRetry,
  onSuggestion,
  requestPending = false,
  recoverConnectorWrite,
  revealMessage,
}: ChatTranscriptProps) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const previousViewport = useRef<{
    clientHeight: number;
    scrollHeight: number;
    scrollTop: number;
  } | null>(null);
  const revealedMessage =
    useRef<ChatTranscriptProps["revealMessage"]>(undefined);
  const reducedMotion = useReducedMotion();
  const [showLatest, setShowLatest] = useState(false);
  const lastMessage = messages.at(-1);
  const firstRecentMessage = Math.max(
    0,
    messages.length - CHAT_HISTORY_WINDOW_MESSAGES
  );
  const olderMessageIds = new Set(
    messages.slice(0, firstRecentMessage).map(({ id }) => id)
  );
  const hasError = errorMessage !== undefined && errorMessage !== "";
  let olderMessagesLabel = "Load older messages";
  if (olderMessages?.status === "loading") {
    olderMessagesLabel = olderMessages.matching
      ? "Finding matching message…"
      : "Loading older messages…";
  } else if (olderMessages?.status === "error") {
    olderMessagesLabel = "Try again";
  }
  const awaitingResponse =
    (requestPending || isStreaming) &&
    !hasError &&
    !(
      lastMessage?.role === "assistant" &&
      hasAssistantContent(lastMessage.parts)
    );

  const runs: UIMessage[][] = [];
  for (const message of messages) {
    if (
      message.role === "system" ||
      (message.role === "user" && getMessageText(message.parts) === "")
    ) {
      continue;
    }
    const run = runs.at(-1);
    if (message.role === "user" && run?.[0]?.role === "user") {
      run.push(message);
    } else {
      runs.push([message]);
    }
  }
  const renderMessage = (
    message: UIMessage,
    bubbleStack: ComponentProps<typeof ChatMessage>["bubbleStack"]
  ) => (
    <ChatMessage
      approvals={approvals}
      bubbleStack={bubbleStack}
      edit={edit}
      entering={message.id === newUserMessageId}
      isStreaming={isStreaming && message === lastMessage}
      key={message.id}
      message={message}
      onQuote={olderMessageIds.has(message.id) ? onQuote : undefined}
      recoverConnectorWrite={recoverConnectorWrite}
      onSuggestion={
        message === lastMessage &&
        message.id === completedAssistantMessageId &&
        !isStreaming
          ? onSuggestion
          : undefined
      }
    />
  );

  const scrollToLatest = (behavior: ScrollBehavior) => {
    const viewport = viewportRef.current;
    if (viewport === null) {
      return;
    }
    viewport.scrollTo({ behavior, top: viewport.scrollHeight });
    previousViewport.current = {
      clientHeight: viewport.clientHeight,
      scrollHeight: viewport.scrollHeight,
      scrollTop: viewport.scrollTop,
    };
    setShowLatest(false);
  };

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (
      revealMessage === undefined ||
      revealMessage === revealedMessage.current ||
      viewport === null ||
      messages.length === 0
    ) {
      return;
    }
    const message = viewport.querySelector(
      `[data-chat-message-id="${CSS.escape(revealMessage.messageId)}"]`
    );
    if (message === null) {
      return;
    }

    viewport.scrollTop +=
      message.getBoundingClientRect().top -
      viewport.getBoundingClientRect().top;
    previousViewport.current = {
      clientHeight: viewport.clientHeight,
      scrollHeight: viewport.scrollHeight,
      scrollTop: viewport.scrollTop,
    };
    revealedMessage.current = revealMessage;
  }, [messages, revealMessage]);

  useEffect(() => {
    const content = contentRef.current;
    const viewport = viewportRef.current;
    if (content === null || viewport === null) {
      return;
    }
    const observer = new ResizeObserver(() => {
      const previous = previousViewport.current;
      const wasFollowing =
        previous === null ||
        previous.scrollHeight - previous.scrollTop - previous.clientHeight <
          SCROLL_THRESHOLD;
      previousViewport.current = {
        clientHeight: viewport.clientHeight,
        scrollHeight: viewport.scrollHeight,
        scrollTop: viewport.scrollTop,
      };
      if (
        wasFollowing &&
        (previous?.clientHeight !== viewport.clientHeight ||
          previous.scrollHeight !== viewport.scrollHeight) &&
        viewport.querySelector("[data-chat-message-editor]:focus-within") ===
          null
      ) {
        scrollToLatest("auto");
      }
    });
    observer.observe(content);
    observer.observe(viewport);
    if (previousViewport.current === null) {
      scrollToLatest("auto");
    }
    return () => {
      observer.disconnect();
    };
  }, []);

  return (
    <div
      className={cn("relative flex min-h-0", {
        "flex-1": docked,
        "max-h-[min(28rem,calc(100dvh-15rem))]": !docked,
      })}
    >
      <div
        className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain"
        onScroll={() => {
          const viewport = viewportRef.current;
          if (viewport === null) {
            return;
          }
          const previous = previousViewport.current;
          if (
            previous !== null &&
            previous.clientHeight === viewport.clientHeight &&
            previous.scrollHeight === viewport.scrollHeight
          ) {
            previous.scrollTop = viewport.scrollTop;
          }
          setShowLatest(
            viewport.scrollHeight -
              viewport.scrollTop -
              viewport.clientHeight >=
              SCROLL_THRESHOLD
          );
        }}
        ref={viewportRef}
      >
        <div
          className="flex w-full flex-col gap-5 px-5.5 pt-7 pb-4"
          ref={contentRef}
        >
          {olderMessages === undefined ? null : (
            <div className="flex flex-col items-center gap-2">
              {olderMessages.status === "error" ? (
                <Text role="alert" size="sm" tone="muted">
                  Could not load older messages.
                </Text>
              ) : null}
              <Button
                onClick={() => {
                  olderMessages.onLoad();
                }}
                pending={olderMessages.status === "loading"}
                pendingLabel={olderMessagesLabel}
                size="sm"
                type="button"
                variant="secondary"
              >
                {olderMessagesLabel}
              </Button>
            </div>
          )}
          {missingReveal ? (
            <output className="text-body-sm text-muted-fg">
              Could not find the matching message.
            </output>
          ) : null}
          {runs.map((run) =>
            run[0]?.role === "user" ? (
              <div className="flex flex-col gap-1" key={run[0].id}>
                {run.map((message, index) =>
                  renderMessage(message, getBubbleStack(index, run.length))
                )}
              </div>
            ) : (
              run.map((message) => renderMessage(message, "single"))
            )
          )}
          {firstRecentMessage > 0 && (
            <Text size="caption" tone="muted">
              Replies use up to {CHAT_HISTORY_WINDOW_MESSAGES} recent messages.
              Quote an older message to add its text to your draft.
            </Text>
          )}
          {awaitingResponse ? (
            <ChatEntry animateOnMount>
              <output className="status-shimmer flex w-fit">
                <Text as="span" size="sm" tone="muted">
                  Getting a response…
                </Text>
              </output>
            </ChatEntry>
          ) : null}
          {hasError ? (
            <div className="flex items-start gap-2" role="alert">
              <Icon
                aria-hidden
                tone="destructive"
                className="mt-0.5"
                icon={Alert02Icon}
              />
              <p className="min-w-0 flex-1 text-body-sm text-destructive">
                {errorMessage}
              </p>
              {onRetry === undefined ? null : (
                <Button
                  onClick={onRetry}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Try again
                </Button>
              )}
            </div>
          ) : null}
        </div>
      </div>
      {showLatest ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
          <IconButtonTooltip label="Scroll to latest message">
            <Button
              aria-label="Scroll to latest message"
              // oxlint-disable-next-line shadcn/no-restyle -- Floating scroll button keeps its elevated treatment.
              className="pointer-events-auto rounded-full bg-bg-raised shadow-elevation"
              onClick={() => {
                scrollToLatest(reducedMotion === true ? "auto" : "smooth");
              }}
              size="icon-sm"
              type="button"
              variant="outline"
            >
              <Icon aria-hidden size={14} icon={ArrowDown01Icon} />
            </Button>
          </IconButtonTooltip>
        </div>
      ) : null}
    </div>
  );
};
