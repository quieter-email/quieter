"use client";

import {
  Copy01Icon,
  Edit02Icon,
  QuoteDownIcon,
} from "@hugeicons/core-free-icons";
import { CHAT_PROMPT_MAX_LENGTH } from "@quieter/ai/chat-context";
import { ToolActivity } from "@quieter/app/features/chat/components/tool-activity";
import {
  getAssistantProgress,
  getMessageSuggestions,
  getMessageText,
} from "@quieter/app/features/chat/domain/chat-messages";
import type { ChatToolApproval } from "@quieter/app/features/chat/domain/chat-tools";
import { getChatActivitySegments } from "@quieter/app/features/chat/domain/tool-activity";
import { toastError } from "@quieter/app/lib/error-toast";
import { formatChatConnectorSelections } from "@quieter/orpc/connectors/contracts";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { entranceMotionVariants } from "@quieter/ui/motion";
import { Surface } from "@quieter/ui/surface";
import { Text } from "@quieter/ui/text";
import { Textarea } from "@quieter/ui/textarea";
import { toast } from "@quieter/ui/toast";
import { TokenField, TokenText } from "@quieter/ui/token-field";
import type { TokenFieldHandle } from "@quieter/ui/token-field";
import type { UIMessage } from "ai";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { ComponentProps, KeyboardEvent, ReactNode } from "react";

import { chatConnectorTokens } from "../domain/chat-connector-tokens";

export const preloadChatMarkdown = async () => {
  const { MarkdownContent } = await import("./markdown-content");
  return { default: MarkdownContent };
};

const MarkdownContent = lazy(preloadChatMarkdown);

const copyMessage = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("Copied to clipboard.");
  } catch (error) {
    toastError(error, {
      boundary: "assistant-copy",
      fallback: "Could not copy to clipboard.",
    });
  }
};

export const ChatEntry = ({
  animateOnMount,
  children,
  messageId,
}: {
  animateOnMount: boolean;
  children: ReactNode;
  messageId?: string;
}) => {
  // oxlint-disable-next-line react/hook-use-state -- Intentionally frozen at mount; there is no setter.
  const [entering] = useState(animateOnMount);
  return (
    <div
      className={cn({
        "animate-in duration-(--app-motion-duration-enter) ease-(--app-motion-ease-out) fade-in slide-in-from-bottom-1 motion-reduce:animate-none":
          entering,
      })}
      data-chat-message-id={messageId}
    >
      {children}
    </div>
  );
};

type MessageEdit = {
  disabled: boolean;
  onSubmit: (messageId: string, text: string) => void;
};

const QuoteMessage = ({
  onQuote,
  text,
}: {
  onQuote: (text: string) => void;
  text: string;
}) => (
  <IconButtonTooltip label="Quote in message">
    <Button
      aria-label="Quote in message"
      onClick={() => {
        onQuote(text);
      }}
      size="icon-sm"
      type="button"
      variant="ghost"
    >
      <Icon aria-hidden icon={QuoteDownIcon} size={14} />
    </Button>
  </IconButtonTooltip>
);

type BubbleStack = ComponentProps<typeof Surface>["bubbleStack"];

const UserMessage = ({
  bubbleStack,
  edit,
  messageId,
  onQuote,
  text,
}: {
  bubbleStack: BubbleStack;
  edit?: MessageEdit;
  messageId: string;
  onQuote?: (text: string) => void;
  text: string;
}) => {
  const [draft, setDraft] = useState<string | null>(null);
  const restoreEditFocus = useRef(false);
  const focusEditor = useCallback((textarea: HTMLTextAreaElement | null) => {
    textarea?.focus();
  }, []);
  const focusTokenEditor = useCallback((editor: TokenFieldHandle | null) => {
    editor?.focus();
  }, []);
  const cancelEdit = () => {
    restoreEditFocus.current = true;
    setDraft(null);
  };
  const handleEditKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      cancelEdit();
    }
  };
  const editing = edit !== undefined && draft !== null;
  const revisedText = draft?.trim() ?? "";
  const displayText = formatChatConnectorSelections(text);
  const overLimit = revisedText.length > CHAT_PROMPT_MAX_LENGTH;
  const canSend =
    editing &&
    !edit.disabled &&
    !overLimit &&
    revisedText !== "" &&
    revisedText !== text.trim();

  return (
    <div className="group/message flex items-center justify-end gap-1">
      {!editing && (onQuote || edit) ? (
        <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover/message:opacity-100 focus-within:opacity-100 [@media(pointer:coarse)]:opacity-100">
          {onQuote ? (
            <QuoteMessage onQuote={onQuote} text={displayText} />
          ) : null}
          {edit ? (
            <IconButtonTooltip label="Edit message">
              <Button
                aria-label="Edit message"
                disabled={edit.disabled}
                onClick={() => {
                  setDraft(text);
                }}
                ref={(button: HTMLButtonElement | null) => {
                  if (button !== null && restoreEditFocus.current) {
                    restoreEditFocus.current = false;
                    button.focus({ preventScroll: true });
                  }
                }}
                size="icon-sm"
                type="button"
                variant="ghost"
              >
                <Icon aria-hidden icon={Edit02Icon} size={14} />
              </Button>
            </IconButtonTooltip>
          ) : null}
        </div>
      ) : null}
      <Surface
        bubbleStack={bubbleStack}
        chrome="bubble"
        className={cn({
          "max-w-4/5 min-w-0": !editing,
          "w-full max-w-sm": editing,
        })}
        data-conversation-item={messageId}
        padding="snug"
        variant="detail"
      >
        {editing ? (
          <form
            data-chat-message-editor=""
            onSubmit={(event) => {
              event.preventDefault();
              if (canSend) {
                setDraft(null);
                edit.onSubmit(messageId, revisedText);
              }
            }}
          >
            {displayText === text ? (
              <Textarea
                aria-label="Edited message"
                maxLength={CHAT_PROMPT_MAX_LENGTH}
                onChange={(event) => {
                  setDraft(event.target.value);
                }}
                onKeyDown={handleEditKeyDown}
                ref={focusEditor}
                value={draft}
                variant="composer"
              />
            ) : (
              <TokenField
                aria-label="Edited message"
                onChange={setDraft}
                onKeyDown={handleEditKeyDown}
                ref={focusTokenEditor}
                size="composer"
                tokens={chatConnectorTokens}
                trigger={null}
                value={draft}
              />
            )}
            {overLimit ? (
              <Text aria-live="polite" size="sm" tone="destructive">
                Shorten your message to{" "}
                {CHAT_PROMPT_MAX_LENGTH.toLocaleString()} characters to send it.
              </Text>
            ) : null}
            <div
              // oxlint-disable-next-line shadcn/no-arbitrary-values -- Expanding the footer's grid track moves the messages below in normal flow.
              className="grid grid-rows-[1fr] duration-(--app-motion-duration-enter) ease-(--app-motion-ease-out) motion-safe:transition-[grid-template-rows] motion-safe:starting:grid-rows-[0fr]"
            >
              <div
                className={cn(
                  "min-h-0 overflow-clip",
                  entranceMotionVariants({ effect: "pop" })
                )}
              >
                <ActionFooter className="mt-2">
                  <Button
                    focusRing="inset"
                    onClick={cancelEdit}
                    onKeyDown={handleEditKeyDown}
                    type="button"
                    variant="secondary"
                  >
                    Cancel
                  </Button>
                  <Button
                    disabled={!canSend}
                    focusRing="inset"
                    onKeyDown={handleEditKeyDown}
                    type="submit"
                  >
                    Submit
                  </Button>
                </ActionFooter>
              </div>
            </div>
          </form>
        ) : (
          <Text className="wrap-anywhere whitespace-pre-wrap" size="sm">
            <TokenText tokens={chatConnectorTokens} value={text} />
          </Text>
        )}
      </Surface>
    </div>
  );
};

type ConnectorRecoveryHandler = {
  pendingToolCallId: string | undefined;
  run: (
    messageId: string,
    toolCallId: string,
    action: "check" | "retry"
  ) => void;
};

const ConnectorRecoveryActions = ({
  handler,
  messageId,
  retryUntil,
  toolCallId,
}: {
  handler: ConnectorRecoveryHandler;
  messageId: string;
  retryUntil: number | null;
  toolCallId: string;
}) => {
  const [expired, setExpired] = useState(
    () => retryUntil !== null && retryUntil <= Date.now()
  );
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    const timer =
      retryUntil === null || expired
        ? null
        : window.setTimeout(
            () => {
              setExpired(true);
            },
            Math.max(0, retryUntil - Date.now())
          );
    return () => {
      if (timer !== null) {
        window.clearTimeout(timer);
      }
    };
  }, [expired, retryUntil]);
  const disabled = handler.pendingToolCallId !== undefined;
  const pending = handler.pendingToolCallId === toolCallId;
  const canRetry = retryUntil !== null && !expired;
  if (confirming) {
    return (
      <Surface className="mt-2" padding="snug" variant="detail">
        <div className="space-y-3">
          <div className="space-y-1">
            <Text size="sm" weight="medium">
              Mark this change checked?
            </Text>
            <Text size="sm" tone="muted">
              Check the affected item in the connected account first. Marking it
              checked allows you to request the same change again. The original
              outcome stays unconfirmed.
            </Text>
          </div>
          <ActionFooter>
            <Button
              disabled={pending}
              onClick={() => {
                setConfirming(false);
              }}
              size="xs"
              type="button"
              variant="secondary"
            >
              Cancel
            </Button>
            <Button
              disabled={disabled}
              onClick={() => {
                handler.run(messageId, toolCallId, "check");
              }}
              pending={pending}
              pendingLabel="Saving…"
              size="xs"
              type="button"
            >
              I checked the account
            </Button>
          </ActionFooter>
        </div>
      </Surface>
    );
  }
  return (
    <ActionFooter className="mt-2">
      <Button
        disabled={disabled}
        onClick={() => {
          setConfirming(true);
        }}
        size="xs"
        type="button"
        variant={canRetry ? "secondary" : "default"}
      >
        Mark checked
      </Button>
      {canRetry && (
        <Button
          disabled={disabled}
          onClick={() => {
            handler.run(messageId, toolCallId, "retry");
          }}
          pending={pending}
          pendingLabel="Retrying…"
          size="xs"
          type="button"
        >
          Retry original change
        </Button>
      )}
    </ActionFooter>
  );
};

export const ChatMessage = ({
  approvals,
  bubbleStack = "single",
  edit,
  entering = false,
  isStreaming,
  message,
  onQuote,
  recoverConnectorWrite,
  onSuggestion,
}: {
  approvals: ChatToolApproval[];
  bubbleStack?: BubbleStack;
  edit?: MessageEdit;
  entering?: boolean;
  isStreaming: boolean;
  message: UIMessage;
  onQuote?: (text: string) => void;
  recoverConnectorWrite?: ConnectorRecoveryHandler;
  onSuggestion?: (text: string) => void;
}) => {
  const text = getMessageText(message.parts);

  if (message.role === "system" || (message.role === "user" && text === "")) {
    return null;
  }

  if (message.role === "user") {
    return (
      <ChatEntry animateOnMount={entering} messageId={message.id}>
        <UserMessage
          bubbleStack={bubbleStack}
          edit={edit}
          messageId={message.id}
          onQuote={onQuote}
          text={text}
        />
      </ChatEntry>
    );
  }

  const segments = getChatActivitySegments({ approvals, parts: message.parts });
  const activeWork = segments.some(
    (segment) =>
      segment.kind === "approval" ||
      (segment.kind === "activity" &&
        segment.steps.some((step) => step.phase === "running"))
  );
  const progress = activeWork
    ? null
    : getAssistantProgress(message.parts, isStreaming);
  const interruption = message.parts.findLast(
    (part) => part.type === "data-chat-interruption"
  );
  const interruptionText =
    interruption?.type === "data-chat-interruption" &&
    typeof interruption.data === "string"
      ? interruption.data
      : undefined;
  if (
    segments.length === 0 &&
    progress === null &&
    interruptionText === undefined &&
    text === ""
  ) {
    return null;
  }
  const suggestions = getMessageSuggestions(message.parts);

  return (
    <article
      className="group/message w-full min-w-0 space-y-3 text-body-sm text-fg"
      data-chat-message-id={message.id}
    >
      {segments.map((segment) => (
        <ChatEntry
          animateOnMount={isStreaming}
          key={
            segment.kind === "text" ? `${message.id}:${segment.id}` : segment.id
          }
        >
          {segment.kind === "text" ? (
            <Suspense
              fallback={
                <Text className="wrap-anywhere whitespace-pre-wrap" size="sm">
                  {segment.text}
                </Text>
              }
            >
              <MarkdownContent markdown={segment.text} />
            </Suspense>
          ) : (
            <>
              <ToolActivity activity={segment} isStreaming={isStreaming} />
              {segment.kind === "failure" &&
                segment.connectorRecovery !== undefined &&
                recoverConnectorWrite !== undefined && (
                  <ConnectorRecoveryActions
                    handler={recoverConnectorWrite}
                    messageId={message.id}
                    retryUntil={segment.connectorRecovery.retryUntil}
                    toolCallId={segment.id}
                  />
                )}
            </>
          )}
        </ChatEntry>
      ))}
      {interruptionText === undefined ? null : (
        <Text aria-live="polite" size="sm" tone="muted">
          {interruptionText}
        </Text>
      )}
      {progress === null ? null : (
        <output className="status-shimmer flex w-fit">
          <Text as="span" size="sm" tone="muted">
            {progress}
          </Text>
        </output>
      )}
      {onSuggestion !== undefined &&
      !isStreaming &&
      !activeWork &&
      text !== "" &&
      suggestions.length > 0 ? (
        <div
          aria-label="Suggested replies"
          className="flex animate-in flex-wrap gap-2 duration-(--app-motion-duration-feedback) fade-in motion-reduce:animate-none"
        >
          {suggestions.map((suggestion) => (
            <Button
              className="max-w-full"
              key={suggestion.text}
              onClick={() => {
                onSuggestion(suggestion.text);
              }}
              size="sm"
              title={suggestion.text}
              type="button"
              variant="secondary"
            >
              <span className="truncate">{suggestion.label}</span>
            </Button>
          ))}
        </div>
      ) : null}
      {!isStreaming && text !== "" ? (
        <div className="flex items-center opacity-0 transition-opacity group-hover/message:opacity-100 focus-within:opacity-100 [@media(pointer:coarse)]:opacity-100">
          {onQuote ? <QuoteMessage onQuote={onQuote} text={text} /> : null}
          <IconButtonTooltip label="Copy response">
            <Button
              aria-label="Copy response"
              onClick={() => {
                void copyMessage(text);
              }}
              size="icon-sm"
              type="button"
              variant="ghost"
            >
              <Icon aria-hidden size={14} icon={Copy01Icon} />
            </Button>
          </IconButtonTooltip>
        </div>
      ) : null}
    </article>
  );
};
