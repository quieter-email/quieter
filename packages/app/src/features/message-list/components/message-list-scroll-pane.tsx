"use client";

import type { MixedMailScope } from "@quieter/app/features/mailbox/domain/unified-inbox";
import type { MessageListProps } from "@quieter/app/features/message-list/components/message-list-types";
import {
  getMessageDayLabel,
  getMessageRowContextMenuTarget,
  MessageRow,
  messageRowArrival,
} from "@quieter/app/features/message-list/components/message-row";
import type { MessageRowEntrance } from "@quieter/app/features/message-list/components/message-row";
import type { useMessageListSelection } from "@quieter/app/features/message-list/components/use-message-list-selection";
import { MessageActionsListContextMenu } from "@quieter/app/features/message-thread/components/message-actions";
import { useMobileDoneActionForViewport } from "@quieter/app/features/settings/domain/mobile-done-action-setting";
import { useThreadVerificationCodes } from "@quieter/app/features/verification-codes/use-thread-verification-codes";
import type { ThreadListEntry } from "@quieter/app/lib/gmail/thread-list";
import { MAILBOX_LABELS } from "@quieter/app/lib/mail";
import type { MessageListItem } from "@quieter/app/lib/mail";
import {
  attachThreadPreloader,
  THREAD_PRELOAD_LIMIT,
} from "@quieter/app/lib/mail-cache-lifecycle";
import type { ThreadPreloadCandidate } from "@quieter/app/lib/mail-cache-lifecycle";
import { isSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import type { MailboxLabel } from "@quieter/mail/mailbox-organization";
import {
  getConversationPlacementCategory,
  isIncomingConversationMessage,
} from "@quieter/mail/messages";
import { getParsedMessageDate } from "@quieter/mail/thread-list";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { mailListRowParts } from "@quieter/ui/mail-list-row";
import { SpinnerIcon } from "@quieter/ui/spinner-icon";
import { useQueryClient } from "@tanstack/react-query";
import {
  measureElement as measureVirtualElement,
  useVirtualizer,
} from "@tanstack/react-virtual";
import type { ReactNode, RefObject } from "react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { InboxZeroState } from "./inbox-zero-state";
import { useInboxRowMotion } from "./use-inbox-row-motion";
import type { InboxRowLayout } from "./use-inbox-row-motion";
import {
  getEmptyMessageLabel,
  getMessageListScrollAnchor as getScrollAnchor,
  loadMoreMessagesIfNeeded as loadMoreIfNeeded,
  resolveThreadMailboxContext,
  useMessageListDeliveryStatuses,
} from "./use-message-list-delivery";
import type { MessageListScrollAnchor } from "./use-message-list-delivery";

const MESSAGE_ROW_HEIGHT_PX = 60;
const DAY_HEADING_HEIGHT_PX = 44;
const SELECTION_TRAY_CLEARANCE_PX = 72;
const MESSAGE_LIST_OVERSCAN = 12;
const NO_LABELS: MailboxLabel[] = [];

const groupByDay = (threads: readonly ThreadListEntry[]) => {
  const headings = new Map<number, { count: number; label: string }>();
  const today = new Date();
  let current: { count: number; label: string } | undefined;
  for (const [index, thread] of threads.entries()) {
    const date = getParsedMessageDate(thread.anchorMessage);
    const label = date
      ? (getMessageDayLabel(date, "long", today) ?? "Today")
      : "Undated";
    if (current?.label === label) {
      current.count += 1;
    } else {
      current = { count: 1, label };
      headings.set(index, current);
    }
  }
  return headings;
};

type MessageListScrollPaneProps = {
  activeThreadId: string | null;
  /** Offered beneath the empty-results message once loading has settled. */
  emptyAction?: ReactNode;
  gmailLabels: MailboxLabel[];
  gmailLabelsByMailboxId?: ReadonlyMap<string, MailboxLabel[]>;
  mixedScope: MixedMailScope | undefined;
  isPending: boolean;
  inboxLayoutRef?: RefObject<InboxRowLayout | null>;
  leadingRows?: ReactNode;
  list: MessageListProps;
  onKeyboardOpenMessage?: () => void;
  onDeleteDrafts: (threads: ThreadListEntry[]) => void;
  onThreadSnooze: (thread: ThreadListEntry) => void;
  selection: ReturnType<typeof useMessageListSelection>;
  showSelectionTray: boolean;
  threadedMessages: ThreadListEntry[];
};

export const MessageListScrollPane = ({
  activeThreadId,
  emptyAction,
  gmailLabels,
  gmailLabelsByMailboxId,
  mixedScope,
  isPending,
  inboxLayoutRef,
  leadingRows,
  list,
  onKeyboardOpenMessage,
  onDeleteDrafts,
  onThreadSnooze,
  selection,
  showSelectionTray,
  threadedMessages,
}: MessageListScrollPaneProps) => {
  const actionMailbox = ({
    anchorMessage,
    messages,
    threadLabelIds,
  }: ThreadListEntry) =>
    mixedScope === undefined
      ? list.activeMailbox
      : getConversationPlacementCategory(
          anchorMessage.threadHasIncoming ??
            messages.some(isIncomingConversationMessage),
          threadLabelIds
        );
  const queryClient = useQueryClient();
  const mobileDoneAction = useMobileDoneActionForViewport();
  const isLoadingEmptyMessages = threadedMessages.length === 0 && isPending;
  const preloaderRef = useRef<ReturnType<typeof attachThreadPreloader> | null>(
    null
  );
  useLayoutEffect(() => {
    const preloader = attachThreadPreloader(queryClient);
    preloaderRef.current = preloader;
    return () => {
      preloader?.dispose();
      preloaderRef.current = null;
    };
  }, [
    queryClient,
    list.selectionScopeKey,
    list.mailboxId,
    list.activeMailbox,
    list.searchQuery,
  ]);
  const {
    mailboxContextsByThreadId,
    mailboxId: listMailboxId,
    mailboxProvider: listMailboxProvider,
  } = list;
  const candidateForThread = useCallback(
    (thread: ThreadListEntry): ThreadPreloadCandidate | undefined => {
      const context = mailboxContextsByThreadId?.get(thread.threadId);
      if (mailboxContextsByThreadId && !context) {
        return undefined;
      }
      const mailboxId = context?.mailboxId ?? listMailboxId;
      const message = thread.anchorMessage;
      return {
        expectedMessage: {
          id: context?.originalMessageIds.get(message.id) ?? message.id,
          includeDrafts:
            ((context?.mailboxProvider ?? listMailboxProvider) !== "gmail" &&
              !isSandboxMailboxId(mailboxId)) ||
            (message.draftId?.trim() ?? "") !== "" ||
            message.labelIds?.includes(MAILBOX_LABELS.drafts) === true,
          threadMessageCount: message.threadMessageCount,
        },
        mailboxId,
        threadId: context?.originalThreadId ?? thread.threadId,
      };
    },
    [listMailboxId, listMailboxProvider, mailboxContextsByThreadId]
  );
  const handleThreadIntent = useCallback(
    (threadId: string | null) => {
      const thread = threadedMessages.find(
        (entry) => entry.threadId === threadId
      );
      preloaderRef.current?.intent(
        thread ? (candidateForThread(thread) ?? null) : null
      );
    },
    [candidateForThread, threadedMessages]
  );
  // Rows are memoized, so callbacks that come from the list's owner go
  // through a ref instead of changing identity on every list render.
  const latestPropsRef = useRef({ list, onKeyboardOpenMessage });
  useLayoutEffect(() => {
    latestPropsRef.current = { list, onKeyboardOpenMessage };
  }, [list, onKeyboardOpenMessage]);
  const handleOpenDraft = useCallback((message: MessageListItem) => {
    latestPropsRef.current.list.onOpenDraft(message);
  }, []);
  const handleFilterByLabel = useCallback(
    (label: MailboxLabel, mailboxId: string) => {
      latestPropsRef.current.list.onFilterByLabel?.(label, mailboxId);
    },
    []
  );
  const handleKeyboardOpen = useCallback(() => {
    latestPropsRef.current.onKeyboardOpenMessage?.();
  }, []);

  const deliveryStatusByMessageId = useMessageListDeliveryStatuses({
    mailboxContextsByThreadId,
    mailboxId: list.mailboxId,
    mailboxProvider: list.mailboxProvider,
    threadedMessages,
  });

  const leadingRowsRef = useRef<HTMLDivElement>(null);
  const [leadingRowsHeight, setLeadingRowsHeight] = useState(0);
  const hasLeadingRows = leadingRows !== undefined && leadingRows !== null;
  useLayoutEffect((): (() => void) | undefined => {
    const element = leadingRowsRef.current;
    if (!element) {
      setLeadingRowsHeight(0);
      return undefined;
    }
    const observer = new ResizeObserver(() => {
      setLeadingRowsHeight(element.offsetHeight);
    });
    observer.observe(element);
    setLeadingRowsHeight(element.offsetHeight);
    return () => {
      observer.disconnect();
    };
  }, [hasLeadingRows]);
  const rowHeightEstimateRef = useRef(MESSAGE_ROW_HEIGHT_PX);
  const dayHeadings = useMemo(
    () =>
      list.wideCompactRows === true ? groupByDay(threadedMessages) : undefined,
    [list.wideCompactRows, threadedMessages]
  );
  const paddingTopRef = useRef(0);
  const measuredWidthRef = useRef(0);
  const pendingLayoutRef = useRef<{ animation: Animation | null } | null>(null);
  const pendingAnchorRef = useRef<MessageListScrollAnchor | null>(null);
  const lastScrollAnchorRef = useRef<MessageListScrollAnchor | null>(null);
  const threadOrderKey = useMemo(
    () => threadedMessages.map((thread) => thread.threadId).join("\u0000"),
    [threadedMessages]
  );
  const getItemKey = useCallback(
    (index: number) => threadedMessages[index]?.threadId ?? index,
    [threadedMessages]
  );
  const rowLayoutRef = useRef<{
    hasRows: boolean;
    wideCompactRows: boolean | undefined;
  } | null>(null);
  const previousLayoutRef = useRef<{
    leadingRowsHeight: number;
    threadOrderKey: string;
  } | null>(null);
  const previousActiveMessageIdRef = useRef(list.activeMessageId);
  const returnFocusRef = useRef<{
    threadId: string;
    focusVisible: boolean;
  } | null>(null);
  const lastFocusedRowRef = useRef<{
    index: number;
    threadId: string;
  } | null>(null);
  useLayoutEffect(() => {
    lastFocusedRowRef.current = null;
  }, [
    list.selectionScopeKey,
    list.mailboxId,
    list.activeMailbox,
    list.searchQuery,
  ]);
  const pendingFocusRef = useRef<{
    threadId: string;
    focusVisible: boolean;
    scrollIntoView: boolean;
  } | null>(null);
  // react-doctor-disable-next-line react-hooks-js/incompatible-library
  const messageVirtualizer = useVirtualizer<HTMLDivElement, HTMLLIElement>({
    count: threadedMessages.length,
    estimateSize: (index) => {
      const height = rowHeightEstimateRef.current;
      // Only single-line rows show day headings. Keep one virtual index per thread.
      if (height < MESSAGE_ROW_HEIGHT_PX && dayHeadings?.has(index) === true) {
        return height + DAY_HEADING_HEIGHT_PX;
      }
      if (height > MESSAGE_ROW_HEIGHT_PX) {
        return threadedMessages[index]?.attachmentCount ? 128 : 88;
      }
      return height;
    },
    gap: 2,
    getItemKey,
    getScrollElement: () => selection.scrollRef.current,
    measureElement: (element, entry, instance) => {
      const index = instance.indexFromElement(element);
      const key = instance.options.getItemKey(index);
      const cachedHeight = instance.itemSizeCache.get(key);
      const previousHeight =
        cachedHeight ??
        instance.measurementsCache[index]?.size ??
        rowHeightEstimateRef.current;
      const height = measureVirtualElement(element, entry, instance);
      const viewport = selection.scrollRef.current;
      if (
        height > 0 &&
        height !== previousHeight &&
        !pendingAnchorRef.current &&
        viewport &&
        measuredWidthRef.current > 0
      ) {
        const width = viewport.clientWidth;
        if (width > 0 && width !== measuredWidthRef.current) {
          pendingAnchorRef.current = getScrollAnchor(
            viewport,
            instance,
            paddingTopRef.current
          );
        }
      }
      return height > 0
        ? height
        : (cachedHeight ?? rowHeightEstimateRef.current);
    },
    overscan: MESSAGE_LIST_OVERSCAN,
    scrollMargin: leadingRowsHeight,
    scrollPaddingEnd: showSelectionTray ? SELECTION_TRAY_CLEARANCE_PX : 0,
    useFlushSync: false,
  });
  useLayoutEffect(() => {
    const element = selection.scrollRef.current;
    const previousLayout = previousLayoutRef.current;
    previousLayoutRef.current = { leadingRowsHeight, threadOrderKey };
    if (
      !element ||
      previousLayout === null ||
      element.scrollTop <= 1 ||
      pendingAnchorRef.current
    ) {
      return;
    }
    const leadingRowsResized =
      previousLayout.leadingRowsHeight !== leadingRowsHeight;
    if (
      previousLayout.threadOrderKey === threadOrderKey &&
      !leadingRowsResized
    ) {
      return;
    }
    const anchor = lastScrollAnchorRef.current;
    if (!anchor) {
      return;
    }
    const nextIndex = threadedMessages.findIndex(
      (thread) => thread.threadId === anchor.key
    );
    if (nextIndex === -1) {
      lastScrollAnchorRef.current = getScrollAnchor(
        element,
        messageVirtualizer,
        paddingTopRef.current
      );
      return;
    }
    if (nextIndex === anchor.index && !leadingRowsResized) {
      return;
    }
    const offset = messageVirtualizer.getOffsetForIndex(nextIndex, "start");
    if (!offset) {
      return;
    }
    const nextTop =
      offset[0] +
      paddingTopRef.current +
      Math.min(
        anchor.offsetWithinRow,
        (messageVirtualizer.measurementsCache[nextIndex]?.size ??
          rowHeightEstimateRef.current) - 1
      );
    if (Math.abs(element.scrollTop - nextTop) > 1) {
      element.scrollTop = nextTop;
    }
    lastScrollAnchorRef.current = { ...anchor, index: nextIndex };
  }, [
    leadingRowsHeight,
    messageVirtualizer,
    selection.scrollRef,
    threadOrderKey,
    threadedMessages,
  ]);
  useLayoutEffect(() => {
    const element = selection.scrollRef.current;
    if (element && element.scrollTop > 1) {
      lastScrollAnchorRef.current = getScrollAnchor(
        element,
        messageVirtualizer,
        paddingTopRef.current
      );
    }
  }, [messageVirtualizer, selection.scrollRef]);
  const updateRowMeasurements = useCallback(
    function updateRowMeasurements(force = false): boolean {
      const element = selection.scrollRef.current;
      if (!element || element.clientWidth <= 0 || element.clientHeight <= 0) {
        return false;
      }
      // Width changes reach this through the ResizeObserver, so a render at
      // the measured width only needs to check the row height.
      if (
        !force &&
        pendingLayoutRef.current === null &&
        measuredWidthRef.current > 0 &&
        measuredWidthRef.current === element.clientWidth
      ) {
        const rowHeight =
          element.querySelector<HTMLElement>("[data-message-row-frame]")
            ?.offsetHeight ?? 0;
        if (rowHeight <= 0 || rowHeight === rowHeightEstimateRef.current) {
          return false;
        }
      }
      const layout = element.closest("[data-workspace-dock-main]");
      const rail = layout?.querySelector("[data-workspace-rail]");
      const animation = [layout, rail]
        .flatMap((node) => node?.getAnimations() ?? [])
        .find(
          (candidate) =>
            candidate instanceof CSSTransition &&
            candidate.transitionProperty === "width" &&
            candidate.playState !== "finished" &&
            candidate.playState !== "idle"
        );
      if (animation) {
        pendingAnchorRef.current ??= getScrollAnchor(
          element,
          messageVirtualizer,
          paddingTopRef.current
        );
        if (pendingLayoutRef.current?.animation !== animation) {
          pendingLayoutRef.current = { animation };
          const settled = async () => {
            await Promise.allSettled([animation.finished]);
            if (pendingLayoutRef.current?.animation === animation) {
              pendingLayoutRef.current.animation = null;
              updateRowMeasurements(true);
            }
          };
          void settled();
        }
        return true;
      }
      const layoutSettled = force || pendingLayoutRef.current !== null;
      pendingLayoutRef.current = null;
      const width = element.clientWidth;
      const rows = element.querySelectorAll<HTMLLIElement>("li[data-index]");
      const firstRow = element.querySelector<HTMLLIElement>("li[data-index]");
      const height =
        firstRow?.querySelector<HTMLElement>("[data-message-row-frame]")
          ?.offsetHeight ?? 0;
      if (
        !firstRow &&
        measuredWidthRef.current !== width &&
        !pendingAnchorRef.current
      ) {
        pendingAnchorRef.current = getScrollAnchor(
          element,
          messageVirtualizer,
          paddingTopRef.current
        );
      }
      if (
        height <= 0 ||
        (!layoutSettled &&
          measuredWidthRef.current === width &&
          rowHeightEstimateRef.current === height)
      ) {
        return false;
      }

      const viewportTop = element.getBoundingClientRect().top;
      let anchorRow = firstRow;
      for (const row of rows) {
        if (row.getBoundingClientRect().top > viewportTop) {
          break;
        }
        anchorRow = row;
      }
      if (anchorRow?.dataset.threadId && !pendingAnchorRef.current) {
        pendingAnchorRef.current = {
          index: Number(anchorRow.dataset.index),
          key: anchorRow.dataset.threadId,
          offsetWithinRow: viewportTop - anchorRow.getBoundingClientRect().top,
        };
      }
      measuredWidthRef.current = width;
      rowHeightEstimateRef.current = height;
      messageVirtualizer.measure();
      for (const row of rows) {
        messageVirtualizer.measureElement(row);
      }
      return true;
    },
    [messageVirtualizer, selection.scrollRef]
  );

  useLayoutEffect((): (() => void) | undefined => {
    const element = selection.scrollRef.current;
    if (!element) {
      return undefined;
    }
    paddingTopRef.current = Number(
      getComputedStyle(element).paddingTop.replace("px", "")
    );
    const observer = new ResizeObserver(() => {
      paddingTopRef.current = Number(
        getComputedStyle(element).paddingTop.replace("px", "")
      );
      updateRowMeasurements();
    });
    observer.observe(element);
    return () => {
      rowLayoutRef.current = null;
      pendingAnchorRef.current ??= getScrollAnchor(
        element,
        messageVirtualizer,
        paddingTopRef.current,
        messageVirtualizer.scrollOffset ?? element.scrollTop
      );
      observer.disconnect();
      if (pendingLayoutRef.current) {
        pendingLayoutRef.current.animation = null;
      }
    };
  }, [messageVirtualizer, selection.scrollRef, updateRowMeasurements]);

  const virtualItems = messageVirtualizer.getVirtualItems();
  const hasVirtualRows = virtualItems.length > 0;
  const { isScrolling, range } = messageVirtualizer;
  const rangeStart = range?.startIndex;
  const rangeEnd = range?.endIndex;

  // Each thread's entrance is decided once, the first time it is seen, so
  // rerenders and later batches never change or replay it. The initial load
  // and rows appended after every known row (pagination) stay still.
  // Arrivals cascade top to bottom; large batches compress the step so the
  // visible rows still start within the arrival cap.
  const entrancesRef = useRef<Map<string, MessageRowEntrance | null> | null>(
    null
  );
  const entranceOrderRef = useRef<{ order: string; scope: string } | null>(
    null
  );
  const hasLoadedRef = useRef(false);
  entrancesRef.current ??= new Map();
  const entrances = entrancesRef.current;
  const animationScopeKey = list.selectionScopeKey ?? list.mailboxId;
  useInboxRowMotion(
    inboxLayoutRef,
    selection.scrollRef,
    virtualItems,
    animationScopeKey,
    threadOrderKey,
    list.hasPendingSources === true
  );
  const isFirstLoad = !hasLoadedRef.current;
  hasLoadedRef.current ||= !isPending || threadedMessages.length > 0;
  if (
    entranceOrderRef.current?.order !== threadOrderKey ||
    entranceOrderRef.current.scope !== animationScopeKey
  ) {
    entranceOrderRef.current = {
      order: threadOrderKey,
      scope: animationScopeKey,
    };
    const lastKnownIndex = threadedMessages.findLastIndex((thread) =>
      entrances.has(`${animationScopeKey}-${thread.threadId}`)
    );
    const arrivalKeys: string[] = [];
    for (const [index, thread] of threadedMessages.entries()) {
      const compositeKey = `${animationScopeKey}-${thread.threadId}`;
      if (!thread.threadId || entrances.has(compositeKey)) {
        continue;
      }
      if (isFirstLoad || (lastKnownIndex !== -1 && index > lastKnownIndex)) {
        entrances.set(compositeKey, null);
      } else {
        arrivalKeys.push(compositeKey);
      }
    }
    if (arrivalKeys.length > 0) {
      const startedAt = Date.now();
      const visibleRows =
        rangeStart === undefined || rangeEnd === undefined
          ? arrivalKeys.length
          : rangeEnd - rangeStart + 1;
      const spreadRows = Math.min(arrivalKeys.length, Math.max(visibleRows, 1));
      const step =
        spreadRows > 1
          ? Math.min(
              messageRowArrival.step,
              messageRowArrival.maxDelay / (spreadRows - 1)
            )
          : 0;
      for (const [order, compositeKey] of arrivalKeys.entries()) {
        entrances.set(compositeKey, {
          delay: Math.min(order * step, messageRowArrival.maxDelay),
          startedAt,
        });
      }
    }
  }
  useEffect(() => {
    const element = selection.scrollRef.current;
    const candidates: ThreadPreloadCandidate[] = [];
    if (
      !isScrolling &&
      element &&
      rangeStart !== undefined &&
      rangeEnd !== undefined &&
      element.clientWidth > 0 &&
      element.clientHeight > 0
    ) {
      const threads = threadedMessages
        .slice(rangeStart, rangeEnd + 1)
        .toSorted(
          (left, right) =>
            Number(right.unreadCount > 0) - Number(left.unreadCount > 0) ||
            Number(right.isImportant) - Number(left.isImportant)
        );
      for (const thread of threads) {
        const candidate = candidateForThread(thread);
        if (candidate) {
          candidates.push(candidate);
          if (candidates.length === THREAD_PRELOAD_LIMIT) {
            break;
          }
        }
      }
    }
    preloaderRef.current?.update(candidates);
  }, [
    candidateForThread,
    isScrolling,
    rangeEnd,
    rangeStart,
    selection.scrollRef,
    threadedMessages,
  ]);

  const latestCodeByThreadId = useThreadVerificationCodes(
    threadedMessages,
    list
  );
  useLayoutEffect((): (() => void) | undefined => {
    if (
      !list.hasNextPage ||
      list.isError ||
      list.isFetchingNextPage ||
      isPending
    ) {
      return undefined;
    }

    loadMoreIfNeeded({
      element: selection.scrollRef.current,
      hasNextPage: list.hasNextPage,
      isError: list.isError,
      isFetchingNextPage: list.isFetchingNextPage,
      isPending,
      onLoadMore: list.onLoadMore,
    });
    return undefined;
  }, [
    list.hasNextPage,
    list.isError,
    list.isFetchingNextPage,
    isPending,
    list.onLoadMore,
    selection.scrollRef,
    threadedMessages.length,
  ]);

  const {
    consumeFocusRingRequest,
    focusThread: handleThreadFocus,
    keyboardFocusedThreadId,
    scrollRef,
  } = selection;
  useLayoutEffect(() => {
    const previousActiveMessageId = previousActiveMessageIdRef.current;
    previousActiveMessageIdRef.current = list.activeMessageId;
    const isViewingMessage = (list.activeMessageId?.trim() ?? "") !== "";
    const threadId = keyboardFocusedThreadId;
    const focusVisible = consumeFocusRingRequest();
    const isReturningToList = (previousActiveMessageId?.trim() ?? "") !== "";
    if (isViewingMessage) {
      const returnThreadId = activeThreadId ?? threadId;
      if (returnThreadId) {
        returnFocusRef.current = {
          focusVisible:
            focusVisible ||
            (returnFocusRef.current?.threadId === returnThreadId &&
              returnFocusRef.current.focusVisible),
          threadId: returnThreadId,
        };
      }
      if (previousActiveMessageId !== list.activeMessageId) {
        pendingFocusRef.current = null;
      }
    } else if (isReturningToList) {
      const returnTarget = returnFocusRef.current;
      returnFocusRef.current = null;
      const returnThreadId = returnTarget?.threadId ?? threadId;
      if (returnThreadId) {
        pendingFocusRef.current = {
          focusVisible: focusVisible || returnTarget?.focusVisible === true,
          scrollIntoView: false,
          threadId: returnThreadId,
        };
      }
    } else if (focusVisible && threadId) {
      pendingFocusRef.current = {
        focusVisible,
        scrollIntoView: true,
        threadId,
      };
    }

    const previousRowLayout = rowLayoutRef.current;
    if (
      previousRowLayout?.hasRows !== hasVirtualRows ||
      previousRowLayout.wideCompactRows !== list.wideCompactRows
    ) {
      rowLayoutRef.current = {
        hasRows: hasVirtualRows,
        wideCompactRows: list.wideCompactRows,
      };
      if (hasVirtualRows && updateRowMeasurements()) {
        return;
      }
    }
    if (pendingLayoutRef.current?.animation) {
      return;
    }

    const element = scrollRef.current;
    if (!element) {
      return;
    }
    const anchor = pendingAnchorRef.current;
    if (anchor && hasVirtualRows) {
      const width = element.clientWidth;
      if (
        width <= 0 ||
        element.clientHeight <= 0 ||
        (width !== measuredWidthRef.current && updateRowMeasurements())
      ) {
        return;
      }
      pendingAnchorRef.current = null;
      if (threadedMessages[anchor.index]?.threadId === anchor.key) {
        const offset = messageVirtualizer.getOffsetForIndex(
          anchor.index,
          "start"
        );
        if (offset) {
          messageVirtualizer.scrollToOffset(
            offset[0] +
              paddingTopRef.current +
              Math.min(
                anchor.offsetWithinRow,
                (messageVirtualizer.measurementsCache[anchor.index]?.size ??
                  rowHeightEstimateRef.current) - 1
              )
          );
        }
      }
    }

    const lastFocusedRow = lastFocusedRowRef.current;
    if (
      lastFocusedRow !== null &&
      !threadedMessages.some(
        (thread) => thread.threadId === lastFocusedRow.threadId
      )
    ) {
      const { activeElement } = document;
      const focusLostToUnmount =
        activeElement === null ||
        activeElement === document.body ||
        element.contains(activeElement);
      if (focusLostToUnmount) {
        if (element.clientWidth <= 0 || element.clientHeight <= 0) {
          return;
        }
        const nextThread =
          threadedMessages[
            Math.min(lastFocusedRow.index, threadedMessages.length - 1)
          ];
        if (nextThread === undefined) {
          lastFocusedRowRef.current = null;
          element.focus({ preventScroll: true });
        } else {
          lastFocusedRowRef.current = {
            index: Math.min(lastFocusedRow.index, threadedMessages.length - 1),
            threadId: nextThread.threadId,
          };
          handleThreadFocus(nextThread.threadId);
          if (pendingFocusRef.current?.threadId !== nextThread.threadId) {
            pendingFocusRef.current = {
              focusVisible: true,
              scrollIntoView: false,
              threadId: nextThread.threadId,
            };
          }
        }
      } else {
        lastFocusedRowRef.current = null;
      }
    } else {
      const focusedRow =
        document.activeElement?.closest<HTMLElement>("li[data-thread-id]");
      const focusedThreadId = focusedRow?.dataset.threadId;
      const currentIndex = element.contains(focusedRow ?? null)
        ? threadedMessages.findIndex(
            (thread) => thread.threadId === focusedThreadId
          )
        : -1;
      lastFocusedRowRef.current =
        focusedThreadId !== undefined && currentIndex !== -1
          ? { index: currentIndex, threadId: focusedThreadId }
          : null;
    }

    const focus = pendingFocusRef.current;
    if (
      focus &&
      !focus.scrollIntoView &&
      document.activeElement?.matches(
        "input,textarea,[contenteditable=true]"
      ) === true
    ) {
      pendingFocusRef.current = null;
      return;
    }
    if (
      !focus ||
      !hasVirtualRows ||
      element.clientWidth <= 0 ||
      element.clientHeight <= 0
    ) {
      return;
    }
    const focusedIndex = threadedMessages.findIndex(
      (thread) => thread.threadId === focus.threadId
    );
    if (focusedIndex === -1) {
      pendingFocusRef.current = null;
      return;
    }

    const trigger = element.querySelector<HTMLButtonElement>(
      `li[data-thread-id="${CSS.escape(focus.threadId)}"] [data-message-row-trigger]`
    );
    if (focus.scrollIntoView || !trigger) {
      focus.scrollIntoView = false;
      messageVirtualizer.scrollToIndex(focusedIndex, { align: "auto" });
    }
    if (trigger) {
      pendingFocusRef.current = null;
      trigger.focus({ focusVisible: focus.focusVisible, preventScroll: true });
    }
  }, [
    activeThreadId,
    list.activeMessageId,
    list.wideCompactRows,
    consumeFocusRingRequest,
    handleThreadFocus,
    hasVirtualRows,
    keyboardFocusedThreadId,
    messageVirtualizer,
    scrollRef,
    threadedMessages,
    updateRowMeasurements,
    virtualItems,
  ]);

  const handleRefresh = list.onRefresh;

  const emptyMessageLabel = getEmptyMessageLabel(
    list.activeMailbox,
    list.searchQuery
  );
  const showEmptyState =
    !isLoadingEmptyMessages &&
    !list.isError &&
    !list.hasNextPage &&
    list.suppressEmptyState !== true &&
    leadingRowsHeight === 0 &&
    threadedMessages.length === 0;
  const showInboxZero =
    showEmptyState &&
    list.activeMailbox === "inbox" &&
    list.searchQuery.trim() === "" &&
    list.hasPendingSources !== true &&
    list.suppressInboxZero !== true;
  let emptyState: ReactNode = null;
  if (showInboxZero) {
    emptyState = <InboxZeroState />;
  } else if (showEmptyState) {
    if (emptyAction === undefined || emptyAction === null) {
      emptyState = (
        <p className="px-2 py-8 text-center text-body text-muted-fg">
          {emptyMessageLabel}
        </p>
      );
    } else {
      emptyState = (
        <div className="flex flex-col items-center gap-3 px-4 py-8 text-center">
          <p className="text-body text-muted-fg">{emptyMessageLabel}</p>
          {emptyAction}
        </div>
      );
    }
  }

  return (
    <div
      className={cn(mailListRowParts.viewport, {
        "pb-18": showSelectionTray,
      })}
      data-message-list-viewport
      onScrollCapture={(event) => {
        if (
          pendingLayoutRef.current &&
          Math.abs(
            event.currentTarget.scrollTop -
              (messageVirtualizer.scrollOffset ?? event.currentTarget.scrollTop)
          ) > 1
        ) {
          pendingAnchorRef.current = getScrollAnchor(
            event.currentTarget,
            messageVirtualizer,
            paddingTopRef.current
          );
        }
      }}
      onScroll={() => {
        const element = selection.scrollRef.current;
        if (element) {
          lastScrollAnchorRef.current =
            element.scrollTop <= 1
              ? null
              : getScrollAnchor(
                  element,
                  messageVirtualizer,
                  paddingTopRef.current
                );
        }
        if (selection.isProgrammaticScrollToTopRef.current) {
          return;
        }
        loadMoreIfNeeded({
          element: selection.scrollRef.current,
          hasNextPage: list.hasNextPage,
          isError: list.isError,
          isFetchingNextPage: list.isFetchingNextPage,
          isPending,
          onLoadMore: list.onLoadMore,
        });
      }}
      ref={selection.scrollRef}
      tabIndex={-1}
    >
      {hasLeadingRows && <div ref={leadingRowsRef}>{leadingRows}</div>}

      {isLoadingEmptyMessages && (
        <p
          aria-live="polite"
          className="px-2 py-8 text-center text-body text-muted-fg"
        >
          Loading messages…
        </p>
      )}

      {threadedMessages.length > 0 && (
        <MessageActionsListContextMenu
          getTarget={(threadId) => {
            const thread = threadedMessages.find(
              (entry) => entry.threadId === threadId
            );
            const { context, visible } = resolveThreadMailboxContext(
              thread,
              mailboxContextsByThreadId
            );
            return !visible || thread === undefined
              ? undefined
              : getMessageRowContextMenuTarget({
                  activeMailbox: actionMailbox(thread),
                  keepOpenOnPlacement: mixedScope === "all",
                  mailboxActions:
                    context?.mailboxActions ?? list.mailboxActions,
                  mailboxContext: context,
                  mailboxContextsByThreadId,
                  mailboxId: context?.mailboxId ?? list.mailboxId,
                  mailboxProvider:
                    context?.mailboxProvider ?? list.mailboxProvider,
                  onCloseExcluded:
                    thread.threadId === activeThreadId
                      ? list.onDeactivateActiveMessage
                      : undefined,
                  onDeleteDrafts,
                  onOpenDraft: handleOpenDraft,
                  onThreadSnooze,
                  pendingActions:
                    context?.pendingActions ?? list.pendingActions,
                  thread,
                });
          }}
        >
          <ul
            className="relative"
            style={{
              // oxlint-disable-next-line shadcn/no-inline-styles -- Height is measured from the virtualizer.
              height: `${messageVirtualizer.getTotalSize()}px`,
            }}
          >
            {virtualItems.map((virtualItem) => {
              const thread = threadedMessages[virtualItem.index];
              const { context, visible } = resolveThreadMailboxContext(
                thread,
                mailboxContextsByThreadId
              );
              if (!visible || thread === undefined) {
                return null;
              }
              const selectable = selection.selectableThreadIds.has(
                thread.threadId
              );
              return (
                <MessageRow
                  activeMailbox={actionMailbox(thread)}
                  keepOpenOnPlacement={mixedScope === "all"}
                  className="absolute top-0 left-0 w-full"
                  dataIndex={virtualItem.index}
                  dayHeading={dayHeadings?.get(virtualItem.index)}
                  searchQuery={list.searchQuery.trim()}
                  rowRef={messageVirtualizer.measureElement}
                  wideCompactRows={list.wideCompactRows}
                  deliveryStatus={
                    thread.anchorMessage.id === undefined
                      ? undefined
                      : deliveryStatusByMessageId.get(thread.anchorMessage.id)
                  }
                  gmailLabels={
                    context
                      ? (gmailLabelsByMailboxId?.get(context.mailboxId) ??
                        NO_LABELS)
                      : gmailLabels
                  }
                  entrance={entrances.get(
                    `${animationScopeKey}-${thread.threadId}`
                  )}
                  isActive={activeThreadId === thread.threadId}
                  isSelected={selection.selectedThreadIds.has(thread.threadId)}
                  isSelectionMode={
                    selectable && selection.selectedThreadIds.size > 0
                  }
                  isThreadActionPending={(
                    context?.pendingActions ?? list.pendingActions
                  ).isThreadActionPending(thread.threadId)}
                  key={thread.threadId}
                  mailboxActions={
                    context?.mailboxActions ?? list.mailboxActions
                  }
                  mailboxContext={context}
                  mailboxEmailAddress={context?.emailAddress}
                  mailboxDisplayName={context?.displayName}
                  mailboxId={context?.mailboxId ?? list.mailboxId}
                  mailboxProvider={
                    context?.mailboxProvider ?? list.mailboxProvider
                  }
                  mobileDoneAction={mobileDoneAction}
                  offsetY={virtualItem.start - leadingRowsHeight}
                  onCloseExcluded={
                    thread.threadId === activeThreadId
                      ? list.onDeactivateActiveMessage
                      : undefined
                  }
                  onThreadFocus={handleThreadFocus}
                  onThreadIntent={handleThreadIntent}
                  onFilterByLabel={
                    list.onFilterByLabel === undefined
                      ? undefined
                      : handleFilterByLabel
                  }
                  onOpenDraft={handleOpenDraft}
                  onKeyboardOpen={
                    onKeyboardOpenMessage === undefined
                      ? undefined
                      : handleKeyboardOpen
                  }
                  onThreadPress={selection.handleThreadPress}
                  onThreadSelectionPress={
                    selectable ? selection.handleThreadSelectionPress : null
                  }
                  thread={thread}
                  verificationCode={latestCodeByThreadId.get(thread.threadId)}
                />
              );
            })}
          </ul>
        </MessageActionsListContextMenu>
      )}

      {list.isError && threadedMessages.length === 0 && (
        <div
          className="flex flex-col items-center gap-3 px-4 py-8 text-center"
          role="alert"
        >
          <p className="text-body text-destructive">
            {list.error instanceof Error
              ? list.error.message
              : "Could not load messages."}
          </p>
          <Button
            onClick={handleRefresh}
            size="sm"
            type="button"
            variant="secondary"
          >
            Try again
          </Button>
        </div>
      )}

      {list.isError && threadedMessages.length > 0 && (
        <div
          className="flex flex-wrap items-center justify-center gap-3 px-4 py-4 text-caption"
          role="alert"
        >
          <span className="text-destructive">
            {list.error instanceof Error
              ? list.error.message
              : "Could not load more messages."}
          </span>
          <Button
            onClick={handleRefresh}
            size="xs"
            type="button"
            variant="secondary"
          >
            Try again
          </Button>
        </div>
      )}

      {emptyState}
      <output className="sr-only">
        {showInboxZero ? "Inbox Zero. Everything is handled." : ""}
      </output>

      {!list.isError &&
        list.hasNextPage &&
        threadedMessages.length === 0 &&
        !isLoadingEmptyMessages && (
          <p
            aria-live="polite"
            className="px-2 py-8 text-center text-body text-muted-fg"
          >
            Checking more messages…
          </p>
        )}
      {!list.isError && threadedMessages.length > 0 && list.hasNextPage && (
        <output className="flex h-10 items-center justify-center text-muted-fg">
          <span
            className={cn(
              "flex transition duration-(--app-motion-duration-enter) ease-(--app-motion-ease-out)",
              {
                "delay-150": list.isFetchingNextPage,
                "scale-80 opacity-0": !list.isFetchingNextPage,
              }
            )}
          >
            <SpinnerIcon paused={!list.isFetchingNextPage} size="sm" />
          </span>
          <span className="sr-only">
            {list.isFetchingNextPage ? "Loading more messages…" : ""}
          </span>
        </output>
      )}
    </div>
  );
};
