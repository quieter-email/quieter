"use client";

import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import {
  claimAppShortcut,
  APP_SHORTCUT_EVENT_OPTIONS,
  hasOpenBlockingOverlay,
} from "@quieter/app/features/hotkeys/domain/hotkey-guards";
import type { MessageViewProps } from "@quieter/app/features/message-thread/components/message-view-types";
import { useCharacterShortcutsEnabled } from "@quieter/app/features/settings/domain/shortcut-hints-setting";
import type { ThreadListEntry } from "@quieter/app/lib/gmail/thread-list";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { Text } from "@quieter/ui/text";
import { useHotkey } from "@tanstack/react-hotkeys";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import type { ProofAttachment } from "../../../message-thread/components/attachment-proof";
import {
  useMailboxMessageId,
  useMailboxSearchActions,
  useMailboxThreadId,
} from "./use-mailbox-route-search";

const desktopQuery = "(min-width: 64rem)";
const subscribeDesktop = (notify: () => void) => {
  const media = window.matchMedia(desktopQuery);
  media.addEventListener("change", notify);
  return () => {
    media.removeEventListener("change", notify);
  };
};

export type MailReader = NonNullable<MessageViewProps["reader"]> & {
  queue?: ThreadListEntry[];
  onQueueHandled?: (threadId: string) => void;
  proofOpen: boolean;
};

export const useMailReading = ({
  mailboxId,
  mailboxName,
  listName,
  singlePanel,
  today,
  active,
  hideAssistant,
}: {
  mailboxId: string | null;
  mailboxName: string;
  listName: string;
  singlePanel: boolean;
  today: boolean;
  active: boolean;
  hideAssistant: () => void;
}) => {
  const messageId = useMailboxMessageId();
  const threadId = useMailboxThreadId();
  const navigate = useMailboxSearchActions();
  const desktop = useSyncExternalStore(
    subscribeDesktop,
    () => window.matchMedia(desktopQuery).matches,
    () => false
  );
  const [focusMailbox, setFocusMailbox] = useState<string | null>(null);
  const [proofState, setProofState] = useState<{
    file: ProofAttachment;
    thread: string;
  } | null>(null);
  const [replies, setReplies] = useState<{
    mailboxId: string;
    entries: ThreadListEntry[];
  } | null>(null);
  const focusSearch = useRef<(() => void) | null>(null);
  const thread = threadId ?? messageId;
  const reading = desktop && active && !!mailboxId && !!messageId;
  const proof =
    reading &&
    proofState?.file.mailboxId === mailboxId &&
    proofState.thread === thread
      ? proofState.file
      : null;
  if (proofState && !proof) {
    setProofState(null);
  }
  if (focusMailbox && (!reading || focusMailbox !== mailboxId)) {
    setFocusMailbox(null);
  }
  if (replies && (replies.mailboxId !== mailboxId || !today)) {
    setReplies(null);
  }
  const queue =
    today &&
    replies &&
    replies.mailboxId === mailboxId &&
    replies.entries.some(
      (entry) =>
        entry.anchorMessage.id === messageId && entry.threadId === threadId
    )
      ? replies.entries
      : undefined;
  useEffect(() => {
    if (active && today && messageId && (!queue || !desktop)) {
      void navigate({ view: "inbox" });
    }
  }, [active, today, messageId, queue, desktop, navigate]);
  const focused = reading && !proof && focusMailbox === mailboxId;
  const handleCloseProof = () => {
    setProofState(null);
  };
  useEffect((): (() => void) | undefined => {
    if (!proof && !focused) {
      return undefined;
    }
    const exit = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        hasOpenBlockingOverlay() ||
        (event.target instanceof Element &&
          event.target.closest(
            "input,textarea,select,[contenteditable=true],[role=dialog],[data-compose-surface]"
          ))
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (proof) {
        setProofState(null);
      } else {
        setFocusMailbox(null);
      }
    };
    window.addEventListener("keydown", exit);
    return () => {
      window.removeEventListener("keydown", exit);
    };
  }, [proof, focused]);

  const openToday = () => {
    void navigate(
      {
        bulkJobId: null,
        compose: null,
        mailbox: "inbox",
        mailto: null,
        messageId: null,
        query: null,
        threadId: null,
        view: "today",
        workspace: null,
      },
      { replace: false }
    );
  };
  const openInbox = async () => {
    await navigate({
      mailbox: "inbox",
      messageId: null,
      query: null,
      threadId: null,
      view: "inbox",
      workspace: null,
    });
  };
  const returnToList = async () => {
    if (today) {
      await openInbox();
    } else {
      await navigate({ messageId: null, threadId: null });
    }
  };
  const searchMail = async () => {
    await returnToList();
    requestAnimationFrame(() => {
      focusSearch.current?.();
    });
  };
  const characterShortcuts = useCharacterShortcutsEnabled();
  const searchHidden =
    today || focused || !!proof || (!!messageId && (singlePanel || !desktop));
  const searchShortcut = (event: KeyboardEvent) => {
    if ((!today && !focusSearch.current) || !claimAppShortcut(event)) {
      return;
    }
    if (searchHidden) {
      void searchMail();
    } else {
      focusSearch.current?.();
    }
  };
  useHotkey("Mod+K", searchShortcut, {
    ...APP_SHORTCUT_EVENT_OPTIONS,
    enabled: active,
    ignoreInputs: true,
  });
  useHotkey({ key: "/" }, searchShortcut, {
    ...APP_SHORTCUT_EVENT_OPTIONS,
    enabled: active && characterShortcuts,
    ignoreInputs: true,
  });
  const reader: MailReader | undefined = reading
    ? {
        breadcrumb: (
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={
                queue
                  ? openToday
                  : () => {
                      void returnToList();
                    }
              }
            >
              <Icon icon={ArrowLeft01Icon} size={14} />
              {queue ? "Today" : listName}
            </Button>
            <Text as="span" tone="muted" size="caption">
              /
            </Text>
            <Text as="span" size="sm" truncate>
              {queue ? "Replies" : mailboxName}
            </Text>
          </div>
        ),
        focused,
        onQueueHandled: queue
          ? (threadToRemove) => {
              setReplies((current) =>
                current && current.mailboxId === mailboxId
                  ? {
                      ...current,
                      entries: current.entries.filter(
                        (item) => item.threadId !== threadToRemove
                      ),
                    }
                  : current
              );
            }
          : undefined,
        onSearch: () => {
          void searchMail();
        },
        onToggleFocus: () => {
          if (proof) {
            handleCloseProof();
            return;
          }
          if (queue) {
            void navigate({ view: "inbox" });
            return;
          }
          if (!focused) {
            hideAssistant();
          }
          setFocusMailbox(focused ? null : mailboxId);
        },
        proofOpen: !!proof,
        queue,
        replyQueue: !!queue && !proof,
      }
    : undefined;
  return {
    focusSearch,
    handleCloseProof,
    handleOpenReplies: (entries: ThreadListEntry[]) => {
      const first = entries[0]?.anchorMessage;
      if (!mailboxId || first === undefined) {
        return;
      }
      setReplies({
        entries,
        mailboxId,
      });
      void navigate(
        {
          messageId: first.id,
          threadId: first.threadId,
          view: desktop ? "today" : "inbox",
        },
        { replace: false }
      );
    },
    openInbox,
    openProof:
      reading && thread
        ? (file: ProofAttachment) => {
            if (file.mailboxId === mailboxId) {
              hideAssistant();
              setProofState({ file, thread });
            }
          }
        : null,
    openToday,
    proof,
    reader,
    searchMail,
    showAgenda: !messageId,
  };
};
