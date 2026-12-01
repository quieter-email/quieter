"use client";

import {
  APP_SHORTCUT_EVENT_OPTIONS,
  claimAppShortcut,
} from "@quieter/app/features/hotkeys/domain/hotkey-guards";
import {
  getConflictingSearchScope,
  searchFilterOptions,
} from "@quieter/app/features/message-search/components/message-list-search-filter-options";
import type {
  DropdownDirection,
  MessageListSearchProps,
  PendingFocusTarget,
  SearchOverlayState,
} from "@quieter/app/features/message-search/components/message-list-search/message-list-search-types";
import {
  cycleSearchFilter,
  findLabelFilterIndex,
  formatDateFilterValue,
  getDropdownDirection,
  isCaretAtEnd,
  isCaretAtStart,
  isDateFilter,
  isFixedValueFilter,
  mergeInterpretedFilters,
  serializeStructuredSearchState,
  shouldFocusFilterValueEnd,
  upsertFilter,
} from "@quieter/app/features/message-search/components/message-list-search/message-list-search-utils";
import {
  getUserLabels,
  isPlainTextMailSearch,
  normalizeSearchText,
  normalizeLabelSelectionKey,
  parseStructuredSearchFilterToken,
  parseStructuredSearchQuery,
} from "@quieter/app/features/message-search/state/message-list-search-state";
import type {
  SearchFilterChip,
  StructuredSearchState,
} from "@quieter/app/features/message-search/state/message-list-search-state";
import { USER_BILLING_QUERY_KEY } from "@quieter/app/features/settings/domain/billing";
import { toastError } from "@quieter/app/lib/error-toast";
import { labelsQueryOptions } from "@quieter/app/lib/mail/labels-query";
import { orpc } from "@quieter/app/lib/orpc";
import { useElementVisible } from "@quieter/app/lib/use-element-visible";
import { mailCategorySchema } from "@quieter/mail/data-plane";
import { parseNaturalLanguageMailSearch } from "@quieter/mail/natural-language-search";
import {
  hasGroupedMailSearch,
  isMailSearchFilterSupported,
} from "@quieter/mail/search";
import {
  getMailSearchExpressionFilters,
  parseMailSearchExpression,
} from "@quieter/mail/search-expression";
import { toast } from "@quieter/ui/toast";
import { useHotkey } from "@tanstack/react-hotkeys";
import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useId,
  useRef,
  useState,
} from "react";
import type {
  FocusEvent as ReactFocusEvent,
  KeyboardEvent as ReactKeyboardEvent,
  SetStateAction,
} from "react";

const initialSearchOverlayState: SearchOverlayState = {
  activeDateFilterIndex: null,
  activeDropdownIndex: null,
  datePopoverLeft: 0,
  isDropdownOpen: false,
};

const getActiveDraftState = (
  draftState: DraftSearchState | null,
  committedSearchQuery: string,
  serializedDraftState: string | null
) => {
  if (draftState === null) {
    return null;
  }
  if (
    draftState.baseQuery === committedSearchQuery ||
    serializedDraftState === committedSearchQuery
  ) {
    return draftState.state;
  }
  return null;
};

type DraftSearchState = {
  baseQuery: string;
  state: StructuredSearchState;
};

const isStateUpdater = <T>(
  action: SetStateAction<T>
): action is (current: T) => T => typeof action === "function";

const resolveStateAction = <T>(action: SetStateAction<T>, current: T) => {
  if (isStateUpdater(action)) {
    return action(current);
  }
  return action;
};

export const useMessageListSearchController = ({
  activeMailbox,
  focusSearchRef,
  isRefreshing,
  mailboxId,
  mailboxProvider,
  onFindRelated,
  onRefresh,
  onScrollToTop,
  onSearch,
  onSearchScopeChange,
  searchQuery,
  searchMailboxes,
}: MessageListSearchProps) => {
  const fieldRef = useRef<HTMLDivElement>(null);
  const isSearchVisible = useElementVisible(fieldRef);
  const textInputRef = useRef<HTMLInputElement>(null);
  const segmentRefs = useRef<(HTMLElement | null)[]>([]);
  const dateTokenRefs = useRef(new Map<number, HTMLDivElement>());
  const pendingFocusRef = useRef<PendingFocusTarget | null>(null);
  const draftRevision = useRef(0);
  const dropdownId = useId();
  const [textInputIndex, setTextInputIndex] = useState<number | null>(null);
  const committedSearchQuery = searchQuery.trim();
  const [draftState, setDraftState] = useState<DraftSearchState | null>(null);
  const [calendarFallbackMonth, setCalendarFallbackMonth] =
    useState<Date | null>(null);
  const [searchOverlay, setSearchOverlay] = useState<SearchOverlayState>(
    initialSearchOverlayState
  );
  const {
    activeDateFilterIndex,
    activeDropdownIndex,
    datePopoverLeft,
    isDropdownOpen,
  } = searchOverlay;

  const setActiveDateFilterIndex = (action: SetStateAction<number | null>) => {
    setSearchOverlay((current) => ({
      ...current,
      activeDateFilterIndex: resolveStateAction(
        action,
        current.activeDateFilterIndex
      ),
    }));
  };

  const setActiveDropdownIndex = (action: SetStateAction<number | null>) => {
    setSearchOverlay((current) => ({
      ...current,
      activeDropdownIndex: resolveStateAction(
        action,
        current.activeDropdownIndex
      ),
    }));
  };

  const setDatePopoverLeft = (left: number) => {
    setSearchOverlay((current) =>
      current.datePopoverLeft === left
        ? current
        : { ...current, datePopoverLeft: left }
    );
  };

  const setIsDropdownOpen = (action: SetStateAction<boolean>) => {
    setSearchOverlay((current) => ({
      ...current,
      isDropdownOpen: resolveStateAction(action, current.isDropdownOpen),
    }));
  };

  const committedState =
    mailboxProvider === "api" && searchMailboxes === undefined
      ? { filters: [], text: committedSearchQuery }
      : parseStructuredSearchQuery(committedSearchQuery);
  const serializedDraftState = draftState
    ? serializeStructuredSearchState(draftState.state)
    : null;
  const activeDraftState = getActiveDraftState(
    draftState,
    committedSearchQuery,
    serializedDraftState
  );
  const currentState = activeDraftState ?? committedState;
  const currentTextInputIndex = Math.min(
    textInputIndex ?? currentState.filters.length,
    currentState.filters.length
  );
  const labelSources = new Map<
    string,
    MessageListSearchProps["mailboxProvider"]
  >();
  if (searchMailboxes === undefined) {
    labelSources.set(mailboxId, mailboxProvider);
  } else {
    for (const source of searchMailboxes) {
      labelSources.set(source.mailboxId, source.mailboxProvider);
    }
  }
  const labelSourceIds = [...labelSources]
    .filter(
      ([sourceMailboxId, provider]) =>
        sourceMailboxId.trim() !== "" && provider !== "api"
    )
    .map(([sourceMailboxId]) => sourceMailboxId)
    .toSorted();
  const labelQueries = useQueries({
    queries: labelSourceIds.map((sourceMailboxId) =>
      labelsQueryOptions(sourceMailboxId, isDropdownOpen)
    ),
  });
  const labelsError = labelQueries.find((query) => query.isError)?.error;
  const isLabelsPending = labelQueries.some((query) => query.isPending);
  const labelsByName = new Map<
    string,
    ReturnType<typeof getUserLabels>[number]
  >();
  for (const query of labelQueries) {
    for (const label of getUserLabels(query.data ?? []).toSorted(
      (left, right) => left.name.localeCompare(right.name)
    )) {
      const key = normalizeLabelSelectionKey(label.name);
      if (key !== "" && !labelsByName.has(key)) {
        labelsByName.set(
          key,
          searchMailboxes === undefined ? label : { ...label, id: label.name }
        );
      }
    }
  }
  const userLabels = (
    mailboxProvider === "api" ? [] : [...labelsByName.values()]
  ).toSorted((left, right) => left.name.localeCompare(right.name));
  const activeDateFilter =
    activeDateFilterIndex === null
      ? null
      : (currentState.filters[activeDateFilterIndex] ?? null);
  const searchProviders = [
    ...new Set(
      searchMailboxes && searchMailboxes.length > 0
        ? searchMailboxes.map((source) => source.mailboxProvider)
        : [mailboxProvider]
    ),
  ];
  const availableFilterOptions = searchFilterOptions.filter(
    (option) =>
      searchProviders.every((provider) =>
        isMailSearchFilterSupported(provider, option.filter, activeMailbox)
      ) && getConflictingSearchScope(activeMailbox, option.filter) === null
  );

  const openDropdown = (preserveHighlight = false) => {
    if (!preserveHighlight) {
      setActiveDropdownIndex(null);
    }
    setIsDropdownOpen(true);
  };

  const closeDropdown = () => {
    setActiveDropdownIndex(null);
    setIsDropdownOpen(false);
  };

  const closeSearchOverlays = () => {
    closeDropdown();
    setActiveDateFilterIndex(null);
  };

  const dismissSearch = () => {
    draftRevision.current += 1;
    setDraftState(null);
    closeSearchOverlays();
    if (
      isSearchSurfaceTarget(document.activeElement) &&
      document.activeElement instanceof HTMLElement
    ) {
      document.activeElement.blur();
    }
  };

  const openSearchDropdown = () => {
    setActiveDateFilterIndex(null);
    openDropdown();
  };

  const openDateFilter = (index: number) => {
    setCalendarFallbackMonth(new Date());
    setActiveDateFilterIndex(index);
    closeDropdown();
  };

  const isSearchSurfaceTarget = (target: EventTarget | null) =>
    target instanceof Node &&
    ((fieldRef.current?.contains(target) ?? false) ||
      (target instanceof Element &&
        !!target.closest("[data-search-dropdown-content]")));

  const handleSearchFieldBlur = (event: ReactFocusEvent<HTMLElement>) => {
    if (isSearchSurfaceTarget(event.relatedTarget)) {
      return;
    }

    requestAnimationFrame(() => {
      if (!isSearchSurfaceTarget(document.activeElement)) {
        draftRevision.current += 1;
        closeSearchOverlays();
      }
    });
  };

  const publishSearchQuery = (
    nextQuery: string,
    { refreshIfUnchanged = false }: { refreshIfUnchanged?: boolean } = {}
  ) => {
    if (nextQuery === committedSearchQuery && !refreshIfUnchanged) {
      return;
    }

    void onScrollToTop();
    onSearch(nextQuery);
  };

  const stageState = (nextState: StructuredSearchState) => {
    draftRevision.current += 1;
    setDraftState({
      baseQuery: committedSearchQuery,
      state: nextState,
    });
  };

  const updateFilterValue = (index: number, value: string) => {
    stageState({
      ...currentState,
      filters: currentState.filters.map((filter, filterIndex) =>
        filterIndex === index ? { ...filter, value } : filter
      ),
    });
  };

  const updateSearchText = (value: string) => {
    setActiveDropdownIndex(null);
    stageState({
      ...currentState,
      text: value,
    });
    if (value.length > 0) {
      closeDropdown();
    } else if (currentState.text.length > 0) {
      openDropdown(true);
    }
  };

  const setSegmentRef = (index: number, node: HTMLElement | null) => {
    segmentRefs.current[index] = node;
  };

  const setDateTokenRef = (index: number, node: HTMLDivElement | null) => {
    if (node) {
      dateTokenRefs.current.set(index, node);
    } else {
      dateTokenRefs.current.delete(index);
    }
  };

  const focusTextInput = ({
    index = currentState.filters.length,
    toEnd = false,
  }: { index?: number; toEnd?: boolean } = {}) => {
    setTextInputIndex(Math.max(0, index));
    requestAnimationFrame(() => {
      const input = textInputRef.current;
      if (!input) {
        return;
      }

      input.focus();
      if (toEnd) {
        const position = input.value.length;
        input.setSelectionRange(position, position);
      }
      input.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  };
  const focusPendingTextInput = useEffectEvent(focusTextInput);

  const blurSearchField = () => {
    const { activeElement } = document;
    if (
      activeElement instanceof HTMLElement &&
      fieldRef.current !== null &&
      fieldRef.current.contains(activeElement)
    ) {
      activeElement.blur();
    }
  };

  const focusSegment = (
    index: number,
    {
      selectAll = false,
      toEnd = false,
    }: { selectAll?: boolean; toEnd?: boolean } = {}
  ) => {
    requestAnimationFrame(() => {
      const segment = segmentRefs.current[index];
      if (!segment) {
        return;
      }

      segment.focus();
      segment.scrollIntoView({ block: "nearest", inline: "nearest" });
      if (segment instanceof HTMLInputElement) {
        if (selectAll) {
          segment.select();
        } else if (toEnd) {
          const position = segment.value.length;
          segment.setSelectionRange(position, position);
        }
      }
    });
  };

  const focusPreviousSegment = (index: number) => {
    if (index <= 0) {
      return;
    }

    const previousFilter = currentState.filters[index - 1];
    focusSegment(index - 1, {
      toEnd: shouldFocusFilterValueEnd(previousFilter),
    });
  };

  const focusNextSegment = (index: number) => {
    const nextFilter = currentState.filters[index + 1];
    if (nextFilter === undefined) {
      focusTextInput({ toEnd: true });
      return;
    }

    focusSegment(index + 1);
  };

  const insertFilterAtTextInput = (filter: SearchFilterChip) => {
    const { filters, index } = upsertFilter(currentState.filters, filter);
    if (index !== currentState.filters.length) {
      return { filters, index };
    }

    const appendedFilter = filters.at(-1);
    if (!appendedFilter) {
      return { filters, index };
    }

    return {
      filters: [
        ...filters.slice(0, currentTextInputIndex),
        appendedFilter,
        ...filters.slice(currentTextInputIndex, -1),
      ],
      index: currentTextInputIndex,
    };
  };

  const rebaseActiveDateFilter = (removedIndex: number) => {
    setActiveDateFilterIndex((currentIndex) => {
      if (currentIndex === null || currentIndex === removedIndex) {
        return null;
      }

      return currentIndex > removedIndex ? currentIndex - 1 : currentIndex;
    });
  };

  const removeFilterAtIndex = (
    index: number,
    nextFocus?: PendingFocusTarget
  ) => {
    stageState({
      ...currentState,
      filters: currentState.filters.filter(
        (_, filterIndex) => filterIndex !== index
      ),
    });
    rebaseActiveDateFilter(index);
    pendingFocusRef.current = nextFocus ?? { kind: "text", toEnd: true };
  };

  const commitState = (
    nextState: StructuredSearchState,
    closeAfterCommit = false,
    { refreshIfUnchanged = false }: { refreshIfUnchanged?: boolean } = {}
  ) => {
    const normalizedQuery = serializeStructuredSearchState(nextState);
    const normalizedState =
      mailboxProvider === "api" && searchMailboxes === undefined
        ? { filters: [], text: normalizedQuery }
        : parseStructuredSearchQuery(normalizedQuery);
    if (mailboxProvider !== "api" || searchMailboxes !== undefined) {
      let { filters } = normalizedState;
      if (hasGroupedMailSearch(normalizedQuery)) {
        try {
          filters = getMailSearchExpressionFilters(
            parseMailSearchExpression(normalizedQuery)
          );
        } catch (error) {
          if (
            searchProviders.includes("managed") ||
            activeMailbox === "important"
          ) {
            toast.message(
              error instanceof SyntaxError
                ? error.message
                : "Invalid search expression."
            );
            return;
          }
        }
      }
      if (
        filters.some((filter) =>
          searchProviders.some(
            (provider) =>
              !isMailSearchFilterSupported(provider, filter, activeMailbox)
          )
        )
      ) {
        toast.message(
          searchMailboxes === undefined
            ? "Some filters are unavailable in this folder."
            : "Some filters are unavailable for the selected inboxes."
        );
        return;
      }
    }
    draftRevision.current += 1;
    setDraftState(
      normalizedQuery === searchQuery
        ? null
        : {
            baseQuery: normalizedQuery,
            state: normalizedState,
          }
    );
    publishSearchQuery(normalizedQuery, { refreshIfUnchanged });
    if (closeAfterCommit) {
      closeSearchOverlays();
    }
  };

  const cycleFilterFromPointer = (index: number, keyboard: boolean) => {
    const filters = cycleSearchFilter(currentState.filters, index);
    const removed = filters.length < currentState.filters.length;
    const nextState = { ...currentState, filters };
    pendingFocusRef.current = null;

    if (keyboard && removed) {
      textInputRef.current?.focus();
    }
    if (filters.some((filter) => filter.value.trim().length === 0)) {
      if (removed) {
        rebaseActiveDateFilter(index);
      }
      stageState(nextState);
      return;
    }

    if (!keyboard) {
      blurSearchField();
    }
    commitState(nextState, true);
  };

  const removeFilterFromPointer = (index: number, keyboard = false) => {
    pendingFocusRef.current = null;
    if (keyboard) {
      textInputRef.current?.focus();
    } else {
      blurSearchField();
    }
    commitState(
      {
        ...currentState,
        filters: currentState.filters.filter(
          (_, filterIndex) => filterIndex !== index
        ),
      },
      true
    );
  };

  const handleFilterSelection = (filter: SearchFilterChip) => {
    const existingIndex = currentState.filters.findIndex(
      (existingFilter) =>
        existingFilter.type === filter.type &&
        existingFilter.value === filter.value
    );
    if (isFixedValueFilter(filter) && existingIndex !== -1) {
      stageState({
        ...currentState,
        filters: cycleSearchFilter(currentState.filters, existingIndex),
      });
      openDropdown(true);
      pendingFocusRef.current = { kind: "text", toEnd: true };
      return;
    }

    const { filters, index } = insertFilterAtTextInput(filter);
    stageState({
      ...currentState,
      filters,
    });

    if (isFixedValueFilter(filter)) {
      openDropdown(true);
      pendingFocusRef.current = { index: index + 1, kind: "text", toEnd: true };
      return;
    }

    closeDropdown();
    setActiveDateFilterIndex(isDateFilter(filter) ? index : null);
    pendingFocusRef.current = { index, kind: "segment", selectAll: true };
  };

  const toggleLabelToken = (labelName: string) => {
    const label = userLabels.find(
      (candidate) =>
        normalizeLabelSelectionKey(candidate.name) ===
        normalizeLabelSelectionKey(labelName)
    );
    const nameIndex = findLabelFilterIndex(currentState.filters, labelName);
    const existingIndex =
      nameIndex === -1 && label !== undefined
        ? findLabelFilterIndex(currentState.filters, label.id)
        : nameIndex;
    if (existingIndex === -1) {
      const { filters, index } = insertFilterAtTextInput({
        type: "label",
        value: labelName,
      });
      stageState({
        ...currentState,
        filters,
      });
      openDropdown(true);
      pendingFocusRef.current = { index: index + 1, kind: "text", toEnd: true };
      return;
    }

    stageState({
      ...currentState,
      filters: cycleSearchFilter(currentState.filters, existingIndex),
    });
    pendingFocusRef.current = { kind: "text", toEnd: true };
    openDropdown(true);
  };

  const folderOptions =
    mailboxProvider === "api" ? [] : mailCategorySchema.options;
  const selectSearchFolder = (folder: typeof activeMailbox) => {
    closeSearchOverlays();
    if (folder !== activeMailbox) {
      draftRevision.current += 1;
      onSearchScopeChange(folder, serializeStructuredSearchState(currentState));
    }
  };
  const findRelated = () => {
    if (onFindRelated === undefined) {
      return;
    }
    const text = normalizeSearchText(currentState.text);
    if (text.length === 0) {
      closeSearchOverlays();
      onFindRelated("");
      return;
    }
    if (currentState.filters.length > 0 || !isPlainTextMailSearch(text)) {
      toast.message("Remove filters to find related emails.");
      return;
    }
    // Committing the same words keeps the field from re-submitting on blur and
    // leaves the ordinary results behind the related ones.
    commitState({ filters: [], text }, true);
    blurSearchField();
    onFindRelated(text);
  };
  const hasSearchText = normalizeSearchText(currentState.text).length > 0;
  // The related row has no onSelect: activating it runs findRelated from the
  // keyboard handler, which keeps its ref reads out of render.
  const dropdownItems: { key: string; label: string; onSelect?: () => void }[] =
    [
      ...availableFilterOptions.map((option) => ({
        key: `filter:${option.filter.type}:${option.filter.value}`,
        label: option.label,
        onSelect: () => {
          handleFilterSelection(option.filter);
        },
      })),
      ...(userLabels.length === 0 && (isLabelsPending || labelsError)
        ? []
        : userLabels.map((label) => ({
            key: `label:${normalizeLabelSelectionKey(label.name)}`,
            label: label.name,
            onSelect: () => {
              toggleLabelToken(label.name);
            },
          }))),
      ...(onFindRelated === undefined
        ? []
        : [
            {
              key: "related",
              label: hasSearchText
                ? "Find related emails"
                : "Manage related email search",
            },
          ]),
      ...folderOptions.map((folder) => ({
        key: `folder:${folder}`,
        label: `Search ${folder}`,
        onSelect: () => {
          selectSearchFolder(folder);
        },
      })),
    ];
  const highlightedDropdownItemKey =
    !isDropdownOpen ||
    activeDateFilterIndex !== null ||
    activeDropdownIndex === null
      ? null
      : (dropdownItems[
          activeDropdownIndex >= dropdownItems.length
            ? dropdownItems.length - 1
            : activeDropdownIndex
        ]?.key ?? null);

  const navigateDropdown = (direction: "next" | "previous") => {
    if (dropdownItems.length === 0) {
      return;
    }

    setActiveDropdownIndex((currentIndex) => {
      if (currentIndex === null) {
        return direction === "next" ? 0 : dropdownItems.length - 1;
      }

      return direction === "next"
        ? (currentIndex + 1) % dropdownItems.length
        : (currentIndex - 1 + dropdownItems.length) % dropdownItems.length;
    });
  };

  const handleDropdownNavigation = (direction: DropdownDirection) => {
    if (!isDropdownOpen) {
      openDropdown(true);
    }
    navigateDropdown(direction);
  };

  const activateHighlightedDropdownItem = () => {
    if (activeDropdownIndex === null) {
      return false;
    }

    const item =
      dropdownItems[
        activeDropdownIndex >= dropdownItems.length
          ? dropdownItems.length - 1
          : activeDropdownIndex
      ];
    if (item === undefined) {
      return false;
    }

    if (item.onSelect === undefined) {
      findRelated();
    } else {
      item.onSelect();
    }
    return true;
  };

  const moveOutOfSegment = (index: number, direction: "next" | "previous") => {
    if (direction === "previous" && index === 0) {
      return;
    }

    openSearchDropdown();
    if (direction === "previous") {
      focusPreviousSegment(index);
      return;
    }

    focusNextSegment(index);
  };

  const exitSegmentToTextInput = () => {
    openSearchDropdown();
    focusTextInput({ toEnd: true });
  };

  const commitOrActivateHighlightedDropdownItem = () => {
    if (!activateHighlightedDropdownItem()) {
      commitState(currentState, true, { refreshIfUnchanged: true });
    }
  };

  const handleDropdownKey = <T extends HTMLElement>(
    event: ReactKeyboardEvent<T>
  ) => {
    const direction = getDropdownDirection(event.key);
    if (!direction) {
      return false;
    }

    event.preventDefault();
    handleDropdownNavigation(direction);
    return true;
  };

  const focusAfterRemovingFilter = (index: number): PendingFocusTarget =>
    index === 0
      ? { kind: "text", toEnd: true }
      : {
          index: index - 1,
          kind: "segment",
          toEnd: shouldFocusFilterValueEnd(currentState.filters[index - 1]),
        };

  const handleTokenKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    index: number
  ) => {
    if (handleDropdownKey(event)) {
      return;
    }

    if (event.key === "ArrowLeft") {
      event.preventDefault();
      focusPreviousSegment(index);
      return;
    }

    if (event.key === "ArrowRight") {
      event.preventDefault();
      moveOutOfSegment(index, "next");
      return;
    }

    if (event.key === "Backspace" || event.key === "Delete") {
      event.preventDefault();
      removeFilterAtIndex(index, focusAfterRemovingFilter(index));
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      dismissSearch();
    }
  };

  const handleSegmentInputKeyDown = (
    event: ReactKeyboardEvent<HTMLInputElement>,
    index: number
  ) => {
    if (event.nativeEvent.isComposing || event.key === "Process") {
      return;
    }
    if (getDropdownDirection(event.key)) {
      if (activeDateFilterIndex === null) {
        handleDropdownKey(event);
      }
      return;
    }

    if (event.key === "ArrowLeft" && isCaretAtStart(event.currentTarget)) {
      event.preventDefault();
      moveOutOfSegment(index, "previous");
      return;
    }

    if (event.key === "ArrowRight" && isCaretAtEnd(event.currentTarget)) {
      event.preventDefault();
      moveOutOfSegment(index, "next");
      return;
    }

    if (event.key === " ") {
      event.preventDefault();
      exitSegmentToTextInput();
      return;
    }

    if (event.key === "Backspace" && event.currentTarget.value.length === 0) {
      event.preventDefault();
      removeFilterAtIndex(index, focusAfterRemovingFilter(index));
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      commitOrActivateHighlightedDropdownItem();
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      dismissSearch();
    }
  };

  const handleTextInputKeyDown = (
    event: ReactKeyboardEvent<HTMLInputElement>
  ) => {
    if (event.nativeEvent.isComposing || event.key === "Process") {
      return;
    }
    if (event.key === " " && handleTextInputSpace()) {
      event.preventDefault();
      return;
    }

    if (handleDropdownKey(event)) {
      return;
    }

    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      interpretNaturalLanguage();
      return;
    }

    if (event.key === "Enter" && event.shiftKey && onFindRelated) {
      event.preventDefault();
      findRelated();
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      commitOrActivateHighlightedDropdownItem();
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      dismissSearch();
      return;
    }

    if (
      event.key === "Backspace" &&
      currentState.text.length === 0 &&
      currentTextInputIndex > 0
    ) {
      event.preventDefault();
      removeFilterAtIndex(currentTextInputIndex - 1, {
        index: currentTextInputIndex - 1,
        kind: "text",
        toEnd: true,
      });
      return;
    }

    if (event.key === "ArrowLeft" && isCaretAtStart(event.currentTarget)) {
      const previousIndex = currentTextInputIndex - 1;
      const previousFilter = currentState.filters[previousIndex];
      if (previousFilter === undefined) {
        return;
      }

      event.preventDefault();
      if (shouldFocusFilterValueEnd(previousFilter)) {
        focusSegment(previousIndex, { toEnd: true });
      } else {
        focusTextInput({ index: previousIndex });
      }
      return;
    }

    if (event.key === "ArrowRight" && isCaretAtEnd(event.currentTarget)) {
      const nextFilter = currentState.filters[currentTextInputIndex];
      if (nextFilter === undefined) {
        return;
      }

      event.preventDefault();
      if (shouldFocusFilterValueEnd(nextFilter)) {
        focusSegment(currentTextInputIndex);
      } else {
        focusTextInput({ index: currentTextInputIndex + 1 });
      }
    }
  };

  const handleTextInputSpace = () => {
    const input = textInputRef.current;
    if (!input) {
      return false;
    }

    const selectionStart = input.selectionStart ?? currentState.text.length;
    const selectionEnd = input.selectionEnd ?? selectionStart;
    if (selectionStart !== selectionEnd) {
      return false;
    }

    const tokenStart =
      currentState.text.lastIndexOf(" ", selectionStart - 1) + 1;
    const candidate = currentState.text.slice(tokenStart, selectionStart);
    const parsedToken = parseStructuredSearchFilterToken(candidate);
    if (
      !parsedToken ||
      parsedToken.value !== "" ||
      hasGroupedMailSearch(currentState.text) ||
      !searchProviders.every((provider) =>
        isMailSearchFilterSupported(provider, parsedToken, activeMailbox)
      )
    ) {
      return false;
    }

    const { filters, index } = insertFilterAtTextInput(parsedToken);
    stageState({
      filters,
      text: normalizeSearchText(
        `${currentState.text.slice(0, tokenStart)} ${currentState.text.slice(selectionStart)}`
      ),
    });

    if (isDateFilter(parsedToken)) {
      openDateFilter(index);
      pendingFocusRef.current = { index, kind: "segment", selectAll: true };
      return true;
    }

    openSearchDropdown();
    pendingFocusRef.current =
      parsedToken.type === "label" || isFixedValueFilter(parsedToken)
        ? { index: index + 1, kind: "text", toEnd: true }
        : { index, kind: "segment", selectAll: true };
    return true;
  };

  const clearSearch = () => {
    textInputRef.current?.focus();
    commitState({ filters: [], text: "" }, true);
  };

  const runSearch = () => {
    commitState(currentState, true, { refreshIfUnchanged: true });
  };

  const queryClient = useQueryClient();
  const interpretMutation = useMutation(
    orpc.ai.interpretSearchQuery.mutationOptions()
  );

  const conversionScope = JSON.stringify([
    mailboxId,
    activeMailbox,
    committedSearchQuery,
  ]);
  const conversionScopeRef = useRef(conversionScope);
  useLayoutEffect(() => {
    conversionScopeRef.current = conversionScope;
    return () => {
      draftRevision.current += 1;
    };
  }, [conversionScope]);

  const applyInterpretedState = (search: StructuredSearchState) => {
    if (
      search.filters.some((filter) =>
        searchProviders.some(
          (provider) =>
            !isMailSearchFilterSupported(provider, filter, activeMailbox)
        )
      )
    ) {
      toast.message(
        "That filter is unavailable in this search. Your words are still in the search field."
      );
      return;
    }
    const filters = mergeInterpretedFilters(
      currentState.filters,
      search.filters
    );
    commitState({ filters, text: search.text }, true);
  };

  const interpretNaturalLanguage = () => {
    const query = currentState.text.trim();
    if (
      !query ||
      mailboxProvider === "api" ||
      interpretMutation.isPending ||
      hasGroupedMailSearch(query)
    ) {
      return;
    }
    if (searchMailboxes !== undefined && (isLabelsPending || labelsError)) {
      toast.message(
        "Wait for the selected inboxes’ labels to load before converting this search."
      );
      return;
    }
    const labelNames = userLabels.map((label) => label.name);
    const localResult = parseNaturalLanguageMailSearch({
      labels: labelNames,
      text: query,
    });
    if (localResult.filters.length > 0) {
      applyInterpretedState(localResult);
      return;
    }
    if (searchMailboxes !== undefined) {
      toast.message("No filters were recognized for the selected inboxes.");
      return;
    }
    const revision = draftRevision.current;
    interpretMutation.mutate(
      { availableLabels: labelNames, mailboxId, query },
      {
        onError: (error) => {
          if (
            draftRevision.current === revision &&
            conversionScopeRef.current === conversionScope
          ) {
            toastError(error, {
              boundary: "search-interpretation",
              fallback: "Could not read that search.",
            });
          }
        },
        onSuccess: (result) => {
          void queryClient.invalidateQueries({
            queryKey: USER_BILLING_QUERY_KEY,
          });
          if (
            draftRevision.current !== revision ||
            conversionScopeRef.current !== conversionScope
          ) {
            return;
          }
          if (result.filters.length === 0) {
            toast.message("Could not turn that into filters.");
            return;
          }
          applyInterpretedState(result);
        },
      }
    );
  };

  const selectDateFilterValue = (date: Date) => {
    if (activeDateFilterIndex === null) {
      return;
    }

    updateFilterValue(activeDateFilterIndex, formatDateFilterValue(date));
    openSearchDropdown();
    pendingFocusRef.current = {
      index: activeDateFilterIndex + 1,
      kind: "text",
      toEnd: true,
    };
  };

  const selectDatePreset = (filter: SearchFilterChip) => {
    if (activeDateFilterIndex === null) {
      return;
    }
    stageState({
      ...currentState,
      filters: currentState.filters.map((current, index) =>
        index === activeDateFilterIndex ? filter : current
      ),
    });
    setActiveDateFilterIndex(null);
    openDropdown(true);
    pendingFocusRef.current = {
      index: activeDateFilterIndex + 1,
      kind: "text",
      toEnd: true,
    };
  };

  const focusSearch = () => {
    openSearchDropdown();
    focusTextInput({ toEnd: true });
  };
  const latestFocusSearchRef = useRef(focusSearch);

  useLayoutEffect(() => {
    latestFocusSearchRef.current = focusSearch;
  });

  useLayoutEffect((): (() => void) | undefined => {
    if (focusSearchRef === undefined) {
      return undefined;
    }
    const handle = () => {
      latestFocusSearchRef.current();
    };
    focusSearchRef.current = handle;
    return () => {
      if (focusSearchRef.current === handle) {
        focusSearchRef.current = null;
      }
    };
  }, [focusSearchRef]);

  useHotkey(
    "Mod+K",
    (event) => {
      if (
        fieldRef.current === null ||
        getComputedStyle(fieldRef.current).pointerEvents === "none" ||
        !claimAppShortcut(event)
      ) {
        return;
      }
      focusSearch();
    },
    {
      ...APP_SHORTCUT_EVENT_OPTIONS,
      enabled: isSearchVisible,
      ignoreInputs: true,
    }
  );

  useEffect((): (() => void) | undefined => {
    if (!isDropdownOpen && activeDateFilterIndex === null) {
      return undefined;
    }

    const handleOutsideSearchEvent = (event: PointerEvent | FocusEvent) => {
      if (
        event.target instanceof Node &&
        !isSearchSurfaceTarget(event.target)
      ) {
        closeSearchOverlays();
      }
    };

    document.addEventListener("pointerdown", handleOutsideSearchEvent, true);
    document.addEventListener("focusin", handleOutsideSearchEvent, true);

    return () => {
      document.removeEventListener(
        "pointerdown",
        handleOutsideSearchEvent,
        true
      );
      document.removeEventListener("focusin", handleOutsideSearchEvent, true);
    };
  }, [activeDateFilterIndex, isDropdownOpen]);

  useLayoutEffect(() => {
    if (!pendingFocusRef.current) {
      return;
    }

    const target = pendingFocusRef.current;
    pendingFocusRef.current = null;
    if (target.kind === "text") {
      focusPendingTextInput({ index: target.index, toEnd: target.toEnd });
      return;
    }

    focusSegment(target.index, {
      selectAll: target.selectAll,
      toEnd: target.toEnd,
    });
  }, [currentState]);

  useLayoutEffect(() => {
    if (activeDateFilterIndex === null) {
      return;
    }

    const field = fieldRef.current;
    const token = dateTokenRefs.current.get(activeDateFilterIndex);
    if (!field || !token) {
      return;
    }

    const fieldRect = field.getBoundingClientRect();
    const tokenRect = token.getBoundingClientRect();
    const maxLeft = Math.max(field.clientWidth - 270, 0);
    setDatePopoverLeft(
      Math.max(0, Math.min(tokenRect.left - fieldRect.left, maxLeft))
    );
  }, [activeDateFilterIndex, currentState.filters, dateTokenRefs]);

  return {
    activeDateFilter,
    activeDateFilterIndex,
    activeMailbox,
    availableFilterOptions,
    calendarFallbackMonth,
    canInterpret:
      mailboxProvider !== "api" && !hasGroupedMailSearch(currentState.text),
    clearSearch,
    conflictingFolder: committedState.filters
      .map((filter) => getConflictingSearchScope(activeMailbox, filter))
      .find((folder) => folder !== null),
    currentState,
    cycleFilterFromPointer,
    datePopoverLeft,
    dismissSearch,
    dropdownId,
    fieldRef,
    findRelated: onFindRelated === undefined ? null : findRelated,
    focusTextInput,
    folderOptions,
    handleFilterSelection,
    handleSearchFieldBlur,
    handleSegmentInputKeyDown,
    handleTextInputKeyDown,
    handleTokenKeyDown,
    highlightedDropdownItemKey,
    highlightedDropdownItemLabel: dropdownItems.find(
      (item) => item.key === highlightedDropdownItemKey
    )?.label,
    interpretNaturalLanguage,
    isDropdownOpen,
    isInterpretingSearch: interpretMutation.isPending,
    isLoadingLabels: isLabelsPending && userLabels.length === 0,
    isRefreshing,
    labelsErrorMessage:
      isLabelsPending || userLabels.length > 0
        ? null
        : (labelsError?.message ?? null),
    onRefresh,
    onScrollToTop,
    openDateFilter,
    openSearchDropdown,
    removeFilterAtIndex,
    removeFilterFromPointer,
    runSearch,
    searchScopeLabel: `${activeMailbox.charAt(0).toUpperCase()}${activeMailbox.slice(1)}`,
    selectDateFilterValue,
    selectDatePreset,
    selectSearchFolder,
    setDateTokenRef,
    setSegmentRef,
    sourceCount: searchMailboxes?.length,
    textInputIndex: currentTextInputIndex,
    textInputRef,
    toggleLabelToken,
    updateFilterValue,
    updateSearchText,
    userLabels,
  };
};

export type MessageListSearchController = ReturnType<
  typeof useMessageListSearchController
>;
