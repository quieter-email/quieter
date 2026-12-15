"use client";

import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import {
  claimAppShortcut,
  APP_SHORTCUT_EVENT_OPTIONS,
  hasOpenBlockingOverlay,
} from "@quieter/app/features/hotkeys/domain/hotkey-guards";
import type { MessageViewProps } from "@quieter/app/features/message-thread/components/message-view-types";
import { changeReaderLayout } from "@quieter/app/features/motion/app-motion";
import { useCharacterShortcutsEnabled } from "@quieter/app/features/settings/domain/shortcut-hints-setting";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { Text } from "@quieter/ui/text";
import { useHotkey } from "@tanstack/react-hotkeys";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { buildFilesQuery } from "../../../../lib/mail/files-query";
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
  proofOpen: boolean;
};

export const useMailReading = ({
  mailboxId,
  mailboxName,
  listName,
  singlePanel,
  active,
  hideAssistant,
}: {
  mailboxId: string | null;
  mailboxName: string;
  listName: string;
  singlePanel: boolean;
  active: boolean;
  hideAssistant: () => void;
}) => {
  const router = useRouter();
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
  const [searchRequestedFor, setSearchRequestedFor] = useState<string | null>(
    null
  );
  if (
    searchRequestedFor &&
    (!active || searchRequestedFor !== mailboxId || messageId)
  ) {
    setSearchRequestedFor(null);
  }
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
      changeReaderLayout(() => {
        if (proof) {
          setProofState(null);
        } else {
          setFocusMailbox(null);
        }
      });
    };
    window.addEventListener("keydown", exit);
    return () => {
      window.removeEventListener("keydown", exit);
    };
  }, [proof, focused]);

  const searchMail = async () => {
    await navigate({ mailboxId, messageId: null, threadId: null });

    const location = router.state.location.search;
    if (location.mailboxId === mailboxId && !location.messageId) {
      setSearchRequestedFor(mailboxId);
    }
  };
  const characterShortcuts = useCharacterShortcutsEnabled();
  const searchHidden =
    focused || !!proof || (!!messageId && (singlePanel || !desktop));
  const searchShortcut = (event: KeyboardEvent) => {
    if ((!searchHidden && !focusSearch.current) || !claimAppShortcut(event)) {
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
              aria-label={`Back to ${listName}`}
              size="sm"
              variant="subtle-link"
              onClick={() => {
                void navigate({ mailboxId, messageId: null, threadId: null });
              }}
            >
              <Icon icon={ArrowLeft01Icon} size={14} />
              {mailboxName}
            </Button>
            <Text as="span" tone="muted" size="caption">
              /
            </Text>
            <Text as="span" size="sm" truncate>
              {listName}
            </Text>
          </div>
        ),
        focused,
        onSearch: () => {
          void searchMail();
        },
        onToggleFocus: () => {
          if (proof) {
            changeReaderLayout(handleCloseProof);
            return;
          }
          changeReaderLayout(() => {
            if (!focused) {
              hideAssistant();
            }
            setFocusMailbox(focused ? null : mailboxId);
          });
        },
        proofMessageId: proof?.messageId,
        proofOpen: !!proof,
      }
    : undefined;
  return {
    consumeSearchRequest: searchRequestedFor
      ? () => {
          setSearchRequestedFor(null);
        }
      : null,
    focusSearch,
    handleCloseProof,
    openProof:
      reading && thread
        ? (file: ProofAttachment) => {
            if (file.mailboxId === mailboxId) {
              if (proof) {
                setProofState({ file, thread });
                return;
              }
              changeReaderLayout(() => {
                hideAssistant();
                setProofState({ file, thread });
              });
            }
          }
        : null,
    proof,
    reader,
    searchByAttachment: (file: ProofAttachment) => {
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
  };
};
