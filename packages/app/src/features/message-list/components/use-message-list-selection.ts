"use client";

import {
  APP_SHORTCUT_EVENT_OPTIONS,
  claimAppShortcut,
} from "@quieter/app/features/hotkeys/domain/hotkey-guards";
import type { ThreadPressGesture } from "@quieter/app/features/message-list/components/message-list-types";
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
  mailboxId,
  onActivateMessage,
  onDeactivateActiveMessage,
  searchQuery,
  selectionScopeKey: selectionScopeKeyOverride,
  threadedMessages,
}: {
  activeMailbox: MailboxCategory;
  activeThreadId: string | null;
  isPending?: boolean;
  mailboxId: string;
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
  const loadedThreadIdSet = useMemo(
    () => new Set(threadedMessages.map((thread) => thread.threadId)),
    [threadedMessages]
  );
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
    (preserveSelectionWhileEmpty || loadedThreadIdSet.size > 0);
  const pickedThreadIds = useMemo(
    () =>
      preserveSelectionWhileEmpty
        ? scopedSelectionState.selectedThreadIds
        : new Set(
            [...scopedSelectionState.selectedThreadIds].filter((threadId) =>
              loadedThreadIdSet.has(threadId)
            )
          ),
    [
      loadedThreadIdSet,
      preserveSelectionWhileEmpty,
      scopedSelectionState.selectedThreadIds,
    ]
  );
  const selectedThreadIds =
    allMatching && !preserveSelectionWhileEmpty
      ? loadedThreadIdSet
      : pickedThreadIds;
  const selectionAnchorThreadId = (() => {
    const anchorId = scopedSelectionState.selectionAnchorThreadId;
    if (
      (anchorId ?? "") === "" ||
      (!preserveSelectionWhileEmpty && !loadedThreadIdSet.has(anchorId ?? ""))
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
        const thread = threadedMessages.find(
          (entry) => entry.threadId === threadId
        );
        return thread ? [thread] : [];
      }),
    [selectedThreadIds, threadedMessages]
  );
  const allSelected =
    threadedMessages.length > 0 &&
    selectedThreadIds.size === threadedMessages.length;
  const selectionIndeterminate =
    selectedThreadIds.size > 0 &&
    selectedThreadIds.size !== threadedMessages.length;
  const focusedThread = (() => {
    const focusedById =
      (focusedThreadId ?? "") === ""
        ? undefined
        : threadedMessages.find(
            (thread) => thread.threadId === focusedThreadId
          );
    const focusedByActive =
      (activeThreadId ?? "") === ""
        ? undefined
        : threadedMessages.find((thread) => thread.threadId === activeThreadId);
    return focusedById ?? focusedByActive ?? threadedMessages[0] ?? null;
  })();
  const resolvedFocusedThreadId = focusedThread?.threadId ?? null;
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
        (anchorId ?? "") !== "" && loadedThreadIdSet.has(anchorId ?? "")
          ? anchorId
          : null;

      return {
        // Editing one row of an all-matching selection narrows it to the
        // loaded rows, the ones the person can see and adjust.
        selectedThreadIds: new Set(
          current.allMatching ? loadedThreadIdSet : current.selectedThreadIds
        ),
        selectionAnchorThreadId: resolvedAnchor,
      };
    },
    [loadedThreadIdSet, selectionScopeKey]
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
      setSelectionState((current) => ({
        allMatching: false,
        revision: current.revision + 1,
        scopeKey: selectionScopeKey,
        selectedThreadIds: new Set([threadId]),
        selectionAnchorThreadId: threadId,
      }));
    },
    [selectionScopeKey]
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
        const currentThreadedMessages = threadedMessagesRef.current;
        const next = new Set<string>();

        if (
          (currentActiveThreadId ?? "") !== "" &&
          currentThreadedMessages.some(
            (thread) => thread.threadId === currentActiveThreadId
          )
        ) {
          next.add(currentActiveThreadId ?? "");
        }

        next.add(threadId);
        return {
          selectedThreadIds: next,
          selectionAnchorThreadId: threadId,
        };
      });
    },
    [setSelection]
  );

  const selectThreadRange = useCallback(
    (threadId: string, additive: boolean) => {
      const currentActiveThreadId = activeThreadIdRef.current;
      const currentSelectionAnchorThreadId = selectionAnchorThreadIdRef.current;
      const currentThreadedMessages = threadedMessagesRef.current;
      const targetIndex = currentThreadedMessages.findIndex(
        (thread) => thread.threadId === threadId
      );
      const activeThreadEntry =
        (currentActiveThreadId ?? "") === ""
          ? undefined
          : currentThreadedMessages.find(
              (thread) => thread.threadId === currentActiveThreadId
            );
      const fallbackAnchorThreadId =
        currentSelectionAnchorThreadId ?? activeThreadEntry?.threadId;
      const anchorIndex =
        (fallbackAnchorThreadId ?? "") === ""
          ? -1
          : currentThreadedMessages.findIndex(
              (thread) => thread.threadId === fallbackAnchorThreadId
            );

      if (targetIndex === -1) {
        return;
      }

      setSelection((current) => {
        if (anchorIndex < 0) {
          if (additive) {
            const next = new Set(current.selectedThreadIds);

            if (
              (currentActiveThreadId ?? "") !== "" &&
              currentThreadedMessages.some(
                (thread) => thread.threadId === currentActiveThreadId
              )
            ) {
              next.add(currentActiveThreadId ?? "");
            }

            next.add(threadId);
            return {
              selectedThreadIds: next,
              selectionAnchorThreadId: threadId,
            };
          }

          return {
            selectedThreadIds: new Set([threadId]),
            selectionAnchorThreadId: threadId,
          };
        }

        const next = additive
          ? new Set(current.selectedThreadIds)
          : new Set<string>();
        const startIndex = Math.min(anchorIndex, targetIndex);
        const endIndex = Math.max(anchorIndex, targetIndex);

        for (let index = startIndex; index <= endIndex; index += 1) {
          const rangeThreadId = currentThreadedMessages[index]?.threadId;
          if ((rangeThreadId ?? "") !== "") {
            next.add(rangeThreadId ?? "");
          }
        }

        return {
          selectedThreadIds: next,
          selectionAnchorThreadId: threadId,
        };
      });
    },
    [setSelection]
  );

  const toggleAllLoadedThreads = useCallback(
    (selected: boolean) => {
      setSelectionState((current) => ({
        allMatching: false,
        revision: current.revision + 1,
        scopeKey: selectionScopeKey,
        selectedThreadIds: selected ? new Set(loadedThreadIdSet) : new Set(),
        selectionAnchorThreadId: selected
          ? (threadedMessages[0]?.threadId ?? null)
          : null,
      }));
    },
    [loadedThreadIdSet, selectionScopeKey, threadedMessages]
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
            loadedThreadIdSet.has(threadId)
          );
        return {
          allMatching: matching,
          revision: current.revision + 1,
          scopeKey: selectionScopeKey,
          selectedThreadIds: hasLoadedPick
            ? current.selectedThreadIds
            : new Set(loadedThreadIdSet),
          selectionAnchorThreadId: hasLoadedPick
            ? current.selectionAnchorThreadId
            : (threadedMessages[0]?.threadId ?? null),
        };
      });
    },
    [loadedThreadIdSet, selectionScopeKey, threadedMessages]
  );
  const selectAllMatching = useCallback(() => {
    setAllMatching(true);
  }, [setAllMatching]);
  const selectPickedThreads = useCallback(() => {
    setAllMatching(false);
  }, [setAllMatching]);

  const handleThreadSelectionPress = useCallback(
    (thread: ThreadListEntry, gesture: ThreadPressGesture) => {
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
      setFocusedThreadId(thread.threadId);
      const currentActiveThreadId = activeThreadIdRef.current;
      const currentSelectedThreadIds = selectedThreadIdsRef.current;

      if (gesture.range) {
        selectThreadRange(thread.threadId, gesture.additive);
        return;
      }

      if (currentSelectedThreadIds.size === 0 && gesture.additive) {
        startAdditiveSelection(thread.threadId);
        return;
      }

      if (currentSelectedThreadIds.size > 0 && !gesture.additive) {
        toggleThreadSelection(thread.threadId);
        return;
      }

      if (gesture.additive) {
        toggleThreadSelection(thread.threadId);
        return;
      }

      setSelection((current) => ({
        selectedThreadIds: current.selectedThreadIds,
        selectionAnchorThreadId: thread.threadId,
      }));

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
      selectThreadRange,
      setSelection,
      startAdditiveSelection,
      toggleThreadSelection,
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

    if (thread === undefined) {
      return;
    }
    focusRingRequestedRef.current = true;
    setFocusedThreadId(thread.threadId);
    toggleThreadSelection(thread.threadId);
  }, [toggleThreadSelection]);

  useHotkey(
    "Mod+A",
    (event) => {
      if (!claimAppShortcut(event)) {
        return;
      }
      toggleAllLoadedThreads(true);
    },
    {
      enabled: threadedMessages.length > 0,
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
    selectedThreadIds,
    selectedThreads,
    selectionIdentity,
    selectionIndeterminate,
    toggleAllLoadedThreads,
    toggleFocusedThreadSelection,
  };
};
