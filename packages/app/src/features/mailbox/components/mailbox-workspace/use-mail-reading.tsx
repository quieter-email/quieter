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
import { useRouter } from "@tanstack/react-router";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { buildFilesQuery } from "../../../../lib/mail/files-query";
import type { ReplyStatus } from "../../../agenda/agenda-replies";
import type { ProofAttachment } from "../../../message-thread/components/attachment-proof";
import {
  useMailboxMessageId,
  useMailboxSearchActions,
  useOpenMailboxMessage,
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
  isQueueCurrent?: () => boolean;
  onQueueHandled?: (threadId: string) => void;
  proofOpen: boolean;
};

export const useMailReading = ({
  mailboxId,
  mailboxName,
  replyStatus,
  listName,
  singlePanel,
  today,
  active,
  hideAssistant,
}: {
  mailboxId: string | null;
  mailboxName: string;
  replyStatus: ReplyStatus;
  listName: string;
  singlePanel: boolean;
  today: boolean;
  active: boolean;
  hideAssistant: () => void;
}) => {
  const router = useRouter();
  const messageId = useMailboxMessageId();
  const threadId = useMailboxThreadId();
  const navigate = useMailboxSearchActions();
  const openMailboxMessage = useOpenMailboxMessage();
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
    handled: ReadonlySet<string>;
  } | null>(null);
  const [agendaSelection, setAgendaSelection] = useState<{
    mailboxId: string;
    date: string;
  } | null>(null);
  if (agendaSelection && (!today || agendaSelection.mailboxId !== mailboxId)) {
    setAgendaSelection(null);
  }
  const [searchRequestedFor, setSearchRequestedFor] = useState<string | null>(
    null
  );
  if (
    searchRequestedFor &&
    (!active || searchRequestedFor !== mailboxId || today || messageId)
  ) {
    setSearchRequestedFor(null);
  }
  const focusSearch = useRef<(() => void) | null>(null);
  const agendaSearch = useRef<(() => void) | null>(null);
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
  const currentSession = useRef(replies?.entries);
  useLayoutEffect(() => {
    currentSession.current = replies?.entries;
    return () => {
      currentSession.current = undefined;
    };
  }, [replies?.entries]);
  const queue = useMemo(() => {
    const entries = replies?.entries.filter(
      (entry) => !replies.handled.has(entry.threadId)
    );
    return today &&
      replies?.mailboxId === mailboxId &&
      entries?.some((entry) => entry.threadId === threadId) === true
      ? entries
      : undefined;
  }, [today, replies, mailboxId, threadId]);
  const setHandled = (id: string, handled: boolean) => {
    setReplies((current) => {
      if (
        !current ||
        current.entries !== replies?.entries ||
        current.handled.has(id) === handled
      ) {
        return current;
      }
      const next = new Set(current.handled);
      if (handled) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return { ...current, handled: next };
    });
  };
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
      mailboxId,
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
      await navigate({ mailboxId, messageId: null, threadId: null });
    }
  };
  const searchMail = async (term = "") => {
    if (term.trim()) {
      await navigate(
        {
          mailbox: "inbox",
          messageId: null,
          query: term,
          searchFolder: null,
          threadId: null,
          view: "inbox",
          workspace: null,
        },
        { replace: false }
      );
      return;
    }
    await returnToList();
    const location = router.state.location.search;
    if (
      location.mailboxId === mailboxId &&
      !location.messageId &&
      location.view !== "today"
    ) {
      setSearchRequestedFor(mailboxId);
    }
  };
  const characterShortcuts = useCharacterShortcutsEnabled();
  const searchHidden =
    today || focused || !!proof || (!!messageId && (singlePanel || !desktop));
  const searchShortcut = (event: KeyboardEvent) => {
    if ((!searchHidden && !focusSearch.current) || !claimAppShortcut(event)) {
      return;
    }
    const openAgendaSearch = today ? agendaSearch.current : null;
    if (openAgendaSearch) {
      openAgendaSearch();
    } else if (searchHidden) {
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
              aria-label={queue ? "Back to Today" : `Back to ${listName}`}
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
              {queue ? "Today" : mailboxName}
            </Button>
            <Text as="span" tone="muted" size="caption">
              /
            </Text>
            <Text as="span" size="sm" truncate>
              {queue ? "Replies" : listName}
            </Text>
            {queue && (
              <Text as="span" size="caption" tone="muted" truncate>
                {queue.length} waiting on you
              </Text>
            )}
          </div>
        ),
        focused,
        isQueueCurrent: () => currentSession.current === replies?.entries,
        onQueueHandled: queue
          ? (id) => {
              setHandled(id, true);
            }
          : undefined,
        onQueueRestored: queue
          ? (id) => {
              setHandled(id, false);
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
        proofMessageId: proof?.messageId,
        proofOpen: !!proof,
        queue,
        queueMessageId: queue?.find((entry) => entry.threadId === threadId)
          ?.anchorMessage.id,
        replyQueue: !!queue && !proof,
        replyStatus: queue ? replyStatus : undefined,
      }
    : undefined;
  return {
    agendaDate: agendaSelection?.date ?? null,
    agendaSearch,
    consumeSearchRequest: searchRequestedFor
      ? () => {
          setSearchRequestedFor(null);
        }
      : null,
    focusSearch,
    handleCloseProof,
    handleOpenReplies: async (entries: ThreadListEntry[]) => {
      const first = entries[0]?.anchorMessage;
      if (!mailboxId || first === undefined) {
        return false;
      }
      setReplies({
        entries,
        handled: new Set(),
        mailboxId,
      });
      const opened = await openMailboxMessage(
        {
          mailboxId,
          messageId: first.id,
          threadId: first.threadId,
          view: desktop ? "today" : "inbox",
        },
        false
      );
      return opened && desktop ? ("queue" as const) : opened;
    },
    handleSearchMail: searchMail,
    handleSelectDate: (date: string | null) => {
      setAgendaSelection(mailboxId && date ? { date, mailboxId } : null);
    },
    openInFiles: (file: ProofAttachment) => {
      if (!mailboxId || file.mailboxId !== mailboxId) {
        return;
      }
      void navigate(
        {
          bulkJobId: null,
          compose: null,
          mailbox: "inbox",
          mailto: null,
          messageId: null,
          query: buildFilesQuery(file.fileName),
          searchFolder: null,
          threadId: null,
          view: "inbox",
          workspace: null,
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
    showAgenda: !messageId,
  };
};
