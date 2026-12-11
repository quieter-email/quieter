"use client";

import {
  APP_SHORTCUT_EVENT_OPTIONS,
  claimAppShortcut,
} from "@quieter/app/features/hotkeys/domain/hotkey-guards";
import type {
  MessageListProps,
  ThreadPressGesture,
} from "@quieter/app/features/message-list/components/message-list-types";
import { toastError } from "@quieter/app/lib/error-toast";
import type { ThreadListEntry } from "@quieter/app/lib/gmail/thread-list";
import type { MailboxCategory } from "@quieter/app/lib/mail";
import { useHotkey } from "@tanstack/react-hotkeys";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

const SCROLL_TOP_EPSILON_PX = 2;
const SCROLL_WAIT_TIMEOUT_MS = 600;
const FRAME_DELAY_MS = 32;

export type MessageListSelectionIdentity = {
  revision: number;
  scopeKey: string;
};

/**
 * `selectedThreadIds` keeps every picked ID, loaded or not, so refetches and
 * new pages never drop a pick. `allMatching` is a separate scope over it, so
 * returning to the loaded scope restores the same picks.
 */
type SelectionState = {
  allMatching: boolean;
  revision: number;
  scopeKey: string;
  selectedThreadIds: ReadonlySet<string>;
  selectionAnchorThreadId: string | null;
};

export const useMessageListSelection = ({
  activeMailbox,
  activeThreadId,
  isPending = false,
  mailboxContextsByThreadId,
  mailboxId,
  mailboxProvider,
  onActivateMessage,
  onDeactivateActiveMessage,
  searchQuery,
  selectionScopeKey: selectionScopeKeyOverride,
  threadedMessages,
}: {
  activeMailbox: MailboxCategory;
  activeThreadId: string | null;
  isPending?: boolean;
  mailboxContextsByThreadId?: MessageListProps["mailboxContextsByThreadId"];
  mailboxId: string;
  mailboxProvider: MessageListProps["mailboxProvider"];
  onActivateMessage: (messageId: string, threadId: string) => void;
  onDeactivateActiveMessage: () => void;
  searchQuery: string;
  selectionScopeKey?: string;
  threadedMessages: ThreadListEntry[];
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const isProgrammaticScrollToTopRef = useRef(false);
  const focusRingRequestedRef = useRef(false);
  const selectionScopeKey =
    selectionScopeKeyOverride ?? `${mailboxId}:${activeMailbox}:${searchQuery}`;
  const preserveSelectionWhileEmpty =
    isPending && threadedMessages.length === 0;
  const loadedThreads = useMemo(
    () => new Map(threadedMessages.map((thread) => [thread.threadId, thread])),
    [threadedMessages]
  );
  const selectableThreadIds = useMemo(() => {
    const ids = new Set<string>();
    for (const id of loadedThreads.keys()) {
      const provider = mailboxContextsByThreadId
        ? mailboxContextsByThreadId.get(id)?.mailboxProvider
        : mailboxProvider;
      if (provider !== undefined && provider !== "api") {
        ids.add(id);
      }
    }
    return ids;
  }, [loadedThreads, mailboxContextsByThreadId, mailboxProvider]);
  const [selectionState, setSelectionState] = useState<SelectionState>(() => ({
    allMatching: false,
    revision: 0,
    scopeKey: selectionScopeKey,
    selectedThreadIds: new Set(),
    selectionAnchorThreadId: null,
  }));
  const [focusedThreadId, setFocusedThreadId] = useState<string | null>(null);
  const scopeChanged = selectionState.scopeKey !== selectionScopeKey;
  const scopedSelectionState = useMemo(
    () =>
      scopeChanged
        ? {
            allMatching: false,
            revision: selectionState.revision + 1,
            scopeKey: selectionScopeKey,
            selectedThreadIds: new Set<string>(),
            selectionAnchorThreadId: null,
          }
        : selectionState,
    [scopeChanged, selectionScopeKey, selectionState]
  );
  const allMatching =
    scopedSelectionState.allMatching &&
    (preserveSelectionWhileEmpty || selectableThreadIds.size > 0);
  const pickedThreadIds = useMemo(
    () =>
      preserveSelectionWhileEmpty
        ? scopedSelectionState.selectedThreadIds
        : new Set(
            [...scopedSelectionState.selectedThreadIds].filter((threadId) =>
              selectableThreadIds.has(threadId)
            )
          ),
    [
      selectableThreadIds,
      preserveSelectionWhileEmpty,
      scopedSelectionState.selectedThreadIds,
    ]
  );
  const selectedThreadIds =
    allMatching && !preserveSelectionWhileEmpty
      ? selectableThreadIds
      : pickedThreadIds;
  const selectionAnchorThreadId = (() => {
    const anchorId = scopedSelectionState.selectionAnchorThreadId;
    if (
      (anchorId ?? "") === "" ||
      (!preserveSelectionWhileEmpty && !selectableThreadIds.has(anchorId ?? ""))
    ) {
      return null;
    }
    return anchorId;
  })();
  const selectionRevision = scopedSelectionState.revision;
  if (scopeChanged) {
    setSelectionState(scopedSelectionState);
  }
  const selectedThreads = useMemo(
    () =>
      [...selectedThreadIds].flatMap((threadId) => {
        const thread = loadedThreads.get(threadId);
        return thread ? [thread] : [];
      }),
    [loadedThreads, selectedThreadIds]
  );
  const allSelected =
    selectableThreadIds.size > 0 &&
    selectedThreadIds.size === selectableThreadIds.size;
  const selectionIndeterminate = selectedThreadIds.size > 0 && !allSelected;
  const focusedThread =
    (focusedThreadId ? loadedThreads.get(focusedThreadId) : undefined) ??
    (activeThreadId ? loadedThreads.get(activeThreadId) : undefined) ??
    threadedMessages[0] ??
    null;
  const resolvedFocusedThreadId = focusedThread?.threadId ?? null;
  const canSelectFocusedThread =
    focusedThread !== null && selectableThreadIds.has(focusedThread.threadId);
  const activeThreadIdRef = useRef(activeThreadId);
  const focusedThreadIdRef = useRef(focusedThreadId);
  const onActivateMessageRef = useRef(onActivateMessage);
  const onDeactivateActiveMessageRef = useRef(onDeactivateActiveMessage);
  const selectedThreadIdsRef = useRef(selectedThreadIds);
  const selectionAnchorThreadIdRef = useRef(selectionAnchorThreadId);
  const selectionScopeKeyRef = useRef(selectionScopeKey);
  const threadedMessagesRef = useRef(threadedMessages);

  useLayoutEffect(() => {
    activeThreadIdRef.current = activeThreadId;
    focusedThreadIdRef.current = focusedThreadId;
    onActivateMessageRef.current = onActivateMessage;
    onDeactivateActiveMessageRef.current = onDeactivateActiveMessage;
    selectedThreadIdsRef.current = selectedThreadIds;
    selectionAnchorThreadIdRef.current = selectionAnchorThreadId;
    selectionScopeKeyRef.current = selectionScopeKey;
    threadedMessagesRef.current = threadedMessages;
  }, [
    activeThreadId,
    focusedThreadId,
    onActivateMessage,
    onDeactivateActiveMessage,
    selectedThreadIds,
    selectionAnchorThreadId,
    selectionScopeKey,
    threadedMessages,
  ]);

  const scrollListToTop = useCallback(() => {
    if (
      !scrollRef.current ||
      scrollRef.current.scrollTop <= SCROLL_TOP_EPSILON_PX
    ) {
      return false;
    }

    isProgrammaticScrollToTopRef.current = true;

    const scrollElement = scrollRef.current;
    scrollElement.scrollTo({ behavior: "smooth", top: 0 });

    const finishScroll = async () => {
      try {
        const deadline = Date.now() + SCROLL_WAIT_TIMEOUT_MS;
        while (
          scrollElement.scrollTop > SCROLL_TOP_EPSILON_PX &&
          Date.now() < deadline
        ) {
          // oxlint-disable-next-line promise/avoid-new -- Poll the browser animation with a real timer.
          await new Promise<void>((resolve) => {
            setTimeout(resolve, FRAME_DELAY_MS);
          });
        }
        // oxlint-disable-next-line promise/avoid-new -- Let the final scroll position paint before enabling focus scrolling.
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              resolve();
            });
          });
        });
      } catch (error) {
        toastError(error, { boundary: "message-list-scroll" });
      } finally {
        isProgrammaticScrollToTopRef.current = false;
      }
    };
    void finishScroll();

    return true;
  }, []);

  const getCurrentSelectionState = useCallback(
    (current: SelectionState) => {
      if (current.scopeKey !== selectionScopeKey) {
        return {
          selectedThreadIds: new Set<string>(),
          selectionAnchorThreadId: null,
        };
      }

      const anchorId = current.selectionAnchorThreadId;
      const resolvedAnchor =
        (anchorId ?? "") !== "" && selectableThreadIds.has(anchorId ?? "")
          ? anchorId
          : null;

      return {
        // Editing one row of an all-matching selection narrows it to the
        // loaded rows, the ones the person can see and adjust.
        selectedThreadIds: new Set(
          current.allMatching ? selectableThreadIds : current.selectedThreadIds
        ),
        selectionAnchorThreadId: resolvedAnchor,
      };
    },
    [selectableThreadIds, selectionScopeKey]
  );

  const setSelection = useCallback(
    (
      updater: (current: {
        selectedThreadIds: Set<string>;
        selectionAnchorThreadId: string | null;
      }) => {
        selectedThreadIds: Set<string>;
        selectionAnchorThreadId: string | null;
      }
    ) => {
      setSelectionState((current) => ({
        allMatching: false,
        revision: current.revision + 1,
        scopeKey: selectionScopeKey,
        ...updater(getCurrentSelectionState(current)),
      }));
    },
    [getCurrentSelectionState, selectionScopeKey]
  );

  const clearSelection = useCallback(() => {
    setSelectionState((current) => ({
      allMatching: false,
      revision: current.revision + 1,
      scopeKey: selectionScopeKey,
      selectedThreadIds: new Set(),
      selectionAnchorThreadId: null,
    }));
  }, [selectionScopeKey]);

  const clearSelectionIfUnchanged = useCallback(
    (expected: MessageListSelectionIdentity) => {
      setSelectionState((current) => {
        if (
          current.revision !== expected.revision ||
          current.scopeKey !== expected.scopeKey ||
          selectionScopeKeyRef.current !== expected.scopeKey
        ) {
          return current;
        }
        return {
          allMatching: false,
          revision: current.revision + 1,
          scopeKey: current.scopeKey,
          selectedThreadIds: new Set(),
          selectionAnchorThreadId: null,
        };
      });
    },
    []
  );

  const selectSingleThread = useCallback(
    (threadId: string) => {
      if (!selectableThreadIds.has(threadId)) {
        return;
      }
      setSelectionState((current) => ({
        allMatching: false,
        revision: current.revision + 1,
        scopeKey: selectionScopeKey,
        selectedThreadIds: new Set([threadId]),
        selectionAnchorThreadId: threadId,
      }));
    },
    [selectableThreadIds, selectionScopeKey]
  );

  const toggleThreadSelection = useCallback(
    (threadId: string) => {
      setSelection((current) => {
        const next = new Set(current.selectedThreadIds);
        if (next.has(threadId)) {
          next.delete(threadId);
        } else {
          next.add(threadId);
        }

        return {
          selectedThreadIds: next,
          selectionAnchorThreadId: threadId,
        };
      });
    },
    [setSelection]
  );

  const startAdditiveSelection = useCallback(
    (threadId: string) => {
      setSelection(() => {
        const currentActiveThreadId = activeThreadIdRef.current;
        const next = new Set<string>();
        if (
          currentActiveThreadId &&
          selectableThreadIds.has(currentActiveThreadId)
        ) {
          next.add(currentActiveThreadId);
        }

        next.add(threadId);
        return {
          selectedThreadIds: next,
          selectionAnchorThreadId: threadId,
        };
      });
    },
    [selectableThreadIds, setSelection]
  );

  const selectThreadRange = useCallback(
    (threadId: string, additive: boolean) => {
      const currentActiveThreadId = activeThreadIdRef.current;
      const currentSelectionAnchorThreadId = selectionAnchorThreadIdRef.current;
      const currentThreadedMessages = threadedMessagesRef.current;
      const targetIndex = currentThreadedMessages.findIndex(
        (thread) => thread.threadId === threadId
      );
      const anchorId = currentSelectionAnchorThreadId ?? currentActiveThreadId;
      const anchorIndex =
        anchorId && selectableThreadIds.has(anchorId)
          ? currentThreadedMessages.findIndex(
              (thread) => thread.threadId === anchorId
            )
          : -1;

      if (targetIndex === -1) {
        return;
      }

      setSelection((current) => {
        const next = additive
          ? new Set(current.selectedThreadIds)
          : new Set<string>();
        const startIndex =
          anchorIndex < 0 ? targetIndex : Math.min(anchorIndex, targetIndex);
        const endIndex = Math.max(anchorIndex, targetIndex);

        for (let index = startIndex; index <= endIndex; index += 1) {
          const rangeThreadId = currentThreadedMessages[index]?.threadId;
          if (rangeThreadId && selectableThreadIds.has(rangeThreadId)) {
            next.add(rangeThreadId);
          }
        }

        return {
          selectedThreadIds: next,
          selectionAnchorThreadId: threadId,
        };
      });
    },
    [selectableThreadIds, setSelection]
  );

  const toggleAllLoadedThreads = useCallback(
    (selected: boolean) => {
      setSelectionState((current) => ({
        allMatching: false,
        revision: current.revision + 1,
        scopeKey: selectionScopeKey,
        selectedThreadIds: selected ? new Set(selectableThreadIds) : new Set(),
        selectionAnchorThreadId: selected
          ? (selectableThreadIds.values().next().value ?? null)
          : null,
      }));
    },
    [selectableThreadIds, selectionScopeKey]
  );
  // Switching scope keeps the picks, so the person can move between the
  // loaded picks and all matching messages without rebuilding either.
  const setAllMatching = useCallback(
    (matching: boolean) => {
      setSelectionState((current) => {
        const inScope = current.scopeKey === selectionScopeKey;
        const hasLoadedPick =
          inScope &&
          [...current.selectedThreadIds].some((threadId) =>
            selectableThreadIds.has(threadId)
          );
        return {
          allMatching: matching,
          revision: current.revision + 1,
          scopeKey: selectionScopeKey,
          selectedThreadIds: hasLoadedPick
            ? current.selectedThreadIds
            : new Set(selectableThreadIds),
          selectionAnchorThreadId: hasLoadedPick
            ? current.selectionAnchorThreadId
            : (selectableThreadIds.values().next().value ?? null),
        };
      });
    },
    [selectableThreadIds, selectionScopeKey]
  );
  const selectAllMatching = useCallback(() => {
    setAllMatching(true);
  }, [setAllMatching]);
  const selectPickedThreads = useCallback(() => {
    setAllMatching(false);
  }, [setAllMatching]);

  const handleThreadSelectionPress = useCallback(
    (thread: ThreadListEntry, gesture: ThreadPressGesture) => {
      if (!selectableThreadIds.has(thread.threadId)) {
        return;
      }
      setFocusedThreadId(thread.threadId);
      const currentSelectedThreadIds = selectedThreadIdsRef.current;

      if (gesture.range) {
        selectThreadRange(thread.threadId, gesture.additive);
        return;
      }

      if (currentSelectedThreadIds.size === 0 && gesture.additive) {
        startAdditiveSelection(thread.threadId);
        return;
      }

      if (currentSelectedThreadIds.size === 0 && !gesture.additive) {
        selectSingleThread(thread.threadId);
        return;
      }

      toggleThreadSelection(thread.threadId);
    },
    [
      selectableThreadIds,
      selectSingleThread,
      selectThreadRange,
      startAdditiveSelection,
      toggleThreadSelection,
    ]
  );

  const consumeFocusRingRequest = useCallback(() => {
    const requested = focusRingRequestedRef.current;
    focusRingRequestedRef.current = false;
    return requested;
  }, []);

  const requestFocusRing = useCallback(() => {
    focusRingRequestedRef.current = true;
  }, []);

  const handleThreadPress = useCallback(
    (thread: ThreadListEntry, gesture: ThreadPressGesture) => {
      focusRingRequestedRef.current = false;
      const selectable = selectableThreadIds.has(thread.threadId);
      if (
        gesture.additive ||
        gesture.range ||
        (selectable && selectedThreadIdsRef.current.size > 0)
      ) {
        handleThreadSelectionPress(thread, gesture);
        return;
      }
      setFocusedThreadId(thread.threadId);
      const currentActiveThreadId = activeThreadIdRef.current;
      if (selectable) {
        setSelection((current) => ({
          selectedThreadIds: current.selectedThreadIds,
          selectionAnchorThreadId: thread.threadId,
        }));
      } else if (selectedThreadIdsRef.current.size > 0) {
        clearSelection();
      }

      if (
        (currentActiveThreadId ?? "") !== "" &&
        currentActiveThreadId === thread.threadId
      ) {
        onDeactivateActiveMessageRef.current();
        return;
      }

      onActivateMessageRef.current(thread.anchorMessage.id, thread.threadId);
    },
    [
      clearSelection,
      handleThreadSelectionPress,
      selectableThreadIds,
      setSelection,
    ]
  );

  const focusThreadByOffset = useCallback((offset: number) => {
    const currentThreadedMessages = threadedMessagesRef.current;
    if (currentThreadedMessages.length === 0) {
      return;
    }

    const currentFocusedThreadId =
      focusedThreadIdRef.current ?? activeThreadIdRef.current;
    const currentIndex =
      (currentFocusedThreadId ?? "") === ""
        ? -1
        : currentThreadedMessages.findIndex(
            (thread) => thread.threadId === currentFocusedThreadId
          );

    let nextIndex: number;
    if (currentIndex === -1) {
      if (offset > 0) {
        nextIndex = 0;
      } else {
        nextIndex = currentThreadedMessages.length - 1;
      }
    } else {
      nextIndex = Math.max(
        0,
        Math.min(currentThreadedMessages.length - 1, currentIndex + offset)
      );
    }

    const nextThreadId = currentThreadedMessages[nextIndex]?.threadId;
    if ((nextThreadId ?? "") !== "") {
      focusRingRequestedRef.current = true;
      setFocusedThreadId(nextThreadId ?? null);
    }
  }, []);
  const focusThread = useCallback((threadId: string | null) => {
    setFocusedThreadId((current) =>
      current === threadId ? current : threadId
    );
  }, []);

  const openThread = useCallback((thread: ThreadListEntry) => {
    focusRingRequestedRef.current = true;
    setFocusedThreadId(thread.threadId);
    onActivateMessageRef.current(thread.anchorMessage.id, thread.threadId);
  }, []);

  const openFocusedThread = useCallback(() => {
    const currentThreadedMessages = threadedMessagesRef.current;
    const currentFocusedThreadId =
      focusedThreadIdRef.current ?? activeThreadIdRef.current;
    const threadByFocus =
      (currentFocusedThreadId ?? "") === ""
        ? undefined
        : currentThreadedMessages.find(
            (entry) => entry.threadId === currentFocusedThreadId
          );
    const thread = threadByFocus ?? currentThreadedMessages[0];

    if (thread === undefined) {
      return;
    }
    openThread(thread);
  }, [openThread]);

  const toggleFocusedThreadSelection = useCallback(() => {
    const currentThreadedMessages = threadedMessagesRef.current;
    const currentFocusedThreadId =
      focusedThreadIdRef.current ?? activeThreadIdRef.current;
    const threadByFocus =
      (currentFocusedThreadId ?? "") === ""
        ? undefined
        : currentThreadedMessages.find(
            (entry) => entry.threadId === currentFocusedThreadId
          );
    const thread = threadByFocus ?? currentThreadedMessages[0];

    if (thread === undefined || !selectableThreadIds.has(thread.threadId)) {
      return;
    }
    focusRingRequestedRef.current = true;
    setFocusedThreadId(thread.threadId);
    toggleThreadSelection(thread.threadId);
  }, [selectableThreadIds, toggleThreadSelection]);

  useHotkey(
    "Mod+A",
    (event) => {
      if (!claimAppShortcut(event)) {
        return;
      }
      toggleAllLoadedThreads(true);
    },
    {
      enabled: selectableThreadIds.size > 0,
      ignoreInputs: true,
      ...APP_SHORTCUT_EVENT_OPTIONS,
    }
  );

  useHotkey(
    "Escape",
    (event) => {
      if (!claimAppShortcut(event)) {
        return;
      }
      clearSelection();
    },
    {
      enabled: selectedThreadIds.size > 0,
      ignoreInputs: true,
      ...APP_SHORTCUT_EVENT_OPTIONS,
    }
  );

  const selectionIdentity = useMemo<MessageListSelectionIdentity>(
    () => ({
      revision: selectionRevision,
      scopeKey: selectionScopeKey,
    }),
    [selectionRevision, selectionScopeKey]
  );

  return {
    allMatching,
    allSelected,
    canSelectFocusedThread,
    clearSelection,
    clearSelectionIfUnchanged,
    consumeFocusRingRequest,
    focusThread,
    focusThreadByOffset,
    focusedThread,
    focusedThreadId: resolvedFocusedThreadId,
    handleThreadPress,
    handleThreadSelectionPress,
    isProgrammaticScrollToTopRef,
    keyboardFocusedThreadId: focusedThreadId,
    openFocusedThread,
    openThread,
    pickedCount: pickedThreadIds.size,
    requestFocusRing,
    scrollListToTop,
    scrollRef,
    selectAllMatching,
    selectPickedThreads,
    selectSingleThread,
    selectableThreadIds,
    selectedThreadIds,
    selectedThreads,
    selectionIdentity,
    selectionIndeterminate,
    toggleAllLoadedThreads,
    toggleFocusedThreadSelection,
  };
};
