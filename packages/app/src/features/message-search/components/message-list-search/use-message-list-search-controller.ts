"use client";

import {
  getConflictingSearchScope,
  searchFilterOptions,
} from "@quieter/app/features/message-search/components/message-list-search-filter-options";
import type {
  MessageListSearchProps,
  SearchFilterRow,
} from "@quieter/app/features/message-search/components/message-list-search/message-list-search-types";
import {
  cycleSearchFilter,
  findLabelFilterIndex,
  isFixedValueFilter,
  serializeStructuredSearchState,
  upsertFilter,
} from "@quieter/app/features/message-search/components/message-list-search/message-list-search-utils";
import {
  getUserLabels,
  isPlainTextMailSearch,
  normalizeLabelSelectionKey,
  normalizeSearchText,
  parseStructuredSearchFilterToken,
  parseStructuredSearchQuery,
  serializeStructuredSearchFilterToken,
} from "@quieter/app/features/message-search/state/message-list-search-state";
import type {
  SearchFilterChip,
  StructuredSearchState,
} from "@quieter/app/features/message-search/state/message-list-search-state";
import { USER_BILLING_QUERY_KEY } from "@quieter/app/features/settings/domain/billing";
import { toastError } from "@quieter/app/lib/error-toast";
import { labelsQueryOptions } from "@quieter/app/lib/mail/labels-query";
import { orpc } from "@quieter/app/lib/orpc";
import { parseNaturalLanguageMailSearch } from "@quieter/mail/natural-language-search";
import {
  hasGroupedMailSearch,
  isMailSearchFilterSupported,
} from "@quieter/mail/search";
import { getMailSearchIssue } from "@quieter/mail/search-expression";
import { toast } from "@quieter/ui/toast";
import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import {
  useContext,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { flushSync } from "react-dom";

import { MailSearchFocusRequest } from "./mail-search-focus-request";

type SearchDraft = {
  folder: MessageListSearchProps["searchFolder"];
  scope: string;
  text: string;
  rows: SearchFilterRow[];
};

type SearchOverlay = {
  scope: string;
  filterMenu: { editingFilterId: string | null } | null;
};

export const useMessageListSearchController = ({
  activeMailbox,
  activeMessageId,
  attachmentCount,
  canSearchImportant,
  focusSearchRef,
  isRefreshing,
  mailboxId,
  mailboxProvider,
  onFindRelated,
  onRefresh,
  onScrollToTop,
  onSearch,
  onSearchScopeChange,
  searchFolder: committedFolder,
  searchQuery,
  searchMailboxes,
  unreadCount,
  wide = false,
}: MessageListSearchProps) => {
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const fieldRef = useRef<HTMLDivElement>(null);
  const textInputRef = useRef<HTMLInputElement>(null);
  const filterButtonRef = useRef<HTMLButtonElement>(null);
  const nextRowId = useRef(0);
  const draftRevision = useRef(0);
  const dropdownId = useId();
  const searchNoticeId = useId();
  const [draft, setDraft] = useState<SearchDraft | null>(null);
  const [overlay, setOverlay] = useState<SearchOverlay | null>(null);
  const committedSearchQuery = searchQuery.trim();
  const searchScope = JSON.stringify([
    mailboxId,
    mailboxProvider,
    activeMailbox,
    committedFolder,
    searchMailboxes?.map((mailbox) => mailbox.mailboxId),
    committedSearchQuery,
  ]);
  const activeOverlay = overlay?.scope === searchScope ? overlay : null;
  const isSearchOpen = activeOverlay !== null;
  const filterMenu = activeOverlay?.filterMenu ?? null;
  const editingFilterId = filterMenu?.editingFilterId ?? null;
  const committedState =
    mailboxProvider === "api" && searchMailboxes === undefined
      ? { filters: [], text: committedSearchQuery }
      : parseStructuredSearchQuery(committedSearchQuery);
  const appliedFilters = committedState.filters.map((filter, index) => ({
    filter,
    id: `applied-${index}`,
  }));
  const currentDraft = draft?.scope === searchScope ? draft : null;
  const searchFolder = currentDraft ? currentDraft.folder : committedFolder;
  const draftFilters = currentDraft?.rows ?? appliedFilters;
  const currentState: StructuredSearchState = {
    filters: draftFilters.map(({ filter }) => filter),
    text: currentDraft?.text ?? committedState.text,
  };
  const draftFiltersById = new Map(
    draftFilters.map((row) => [row.id, row.filter])
  );
  const pendingFilterCount =
    appliedFilters.filter(({ filter, id }) => {
      const current = draftFiltersById.get(id);
      return (
        current === undefined ||
        serializeStructuredSearchFilterToken(current) !==
          serializeStructuredSearchFilterToken(filter)
      );
    }).length + draftFilters.filter(({ id }) => id.startsWith("draft-")).length;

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
  const loadLabels =
    filterMenu !== null ||
    committedState.filters.some((filter) => filter.type === "label");
  const labelQueries = useQueries({
    queries: labelSourceIds.map((sourceMailboxId) =>
      labelsQueryOptions(sourceMailboxId, loadLabels)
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
        isMailSearchFilterSupported(provider, option.filter, searchFolder)
      ) && getConflictingSearchScope(searchFolder, option.filter) === null
  );
  const canOpenFilters =
    availableFilterOptions.length > 0 ||
    appliedFilters.length > 0 ||
    labelSourceIds.length > 0 ||
    onFindRelated !== undefined;

  const isDropdownOpen = filterMenu !== null && canOpenFilters;
  const quickFilters =
    wide && activeMailbox === "inbox"
      ? availableFilterOptions.flatMap(({ filter }) => {
          if (filter.type === "is" && filter.value === "unread") {
            return [{ count: unreadCount, filter, label: "Unread" }];
          }
          if (filter.type === "has" && filter.value === "attachment") {
            return [{ count: attachmentCount, filter, label: "Attachments" }];
          }
          return [];
        })
      : [];
  const activeQuickFilter =
    committedFolder === activeMailbox
      ? quickFilters.find(
          ({ filter }) =>
            serializeStructuredSearchFilterToken(filter) ===
            committedSearchQuery
        )
      : undefined;

  const stageSearch = (rows: SearchFilterRow[], text = currentState.text) => {
    draftRevision.current += 1;
    setDraft({ folder: searchFolder, rows, scope: searchScope, text });
  };

  const openDropdown = (filterId: string | null = null) => {
    setOverlay({
      filterMenu: { editingFilterId: filterId },
      scope: searchScope,
    });
  };

  const closeSearch = () => {
    draftRevision.current += 1;
    setOverlay(null);
  };

  const dismissSearch = () => {
    closeSearch();
    requestAnimationFrame(() => {
      (
        searchTriggerRef.current ??
        filterButtonRef.current ??
        textInputRef.current
      )?.focus();
    });
  };

  const toggleDropdown = (moveFocus: boolean) => {
    if (isDropdownOpen) {
      focusSearch();
      return;
    }
    openDropdown();
    if (moveFocus) {
      focusFirstDropdownRow();
    }
  };

  const focusFirstDropdownRow = () => {
    requestAnimationFrame(() => {
      const popup = document.querySelector(`#${CSS.escape(dropdownId)}`);
      const firstRow =
        popup?.querySelector<HTMLElement>("[data-search-menu-item]") ??
        popup?.querySelector<HTMLElement>("button:not([disabled])");
      firstRow?.focus();
    });
  };

  const upsertDraftFilter = (filter: SearchFilterChip) => {
    const { filters, index } = upsertFilter(currentState.filters, filter);
    const rows = filters.map((value, rowIndex) => {
      const previous = draftFilters[rowIndex];
      if (previous !== undefined) {
        return { filter: value, id: previous.id };
      }
      nextRowId.current += 1;
      return { filter: value, id: `draft-${nextRowId.current}` };
    });
    return { id: rows[index]?.id ?? null, rows };
  };

  const cycleFilter = (index: number) => {
    const filters = cycleSearchFilter(currentState.filters, index);
    if (filters.length < draftFilters.length) {
      const id = draftFilters[index]?.id;
      if (id !== undefined) {
        removeFilter(id);
      }
      return;
    }
    stageSearch(
      draftFilters.map((row, rowIndex) => ({
        ...row,
        filter: filters[rowIndex] ?? row.filter,
      }))
    );
  };

  const selectFilter = (filter: SearchFilterChip) => {
    const fixedValue = isFixedValueFilter(filter);
    if (fixedValue) {
      const existing = currentState.filters.findIndex(
        (candidate) =>
          candidate.type === filter.type && candidate.value === filter.value
      );
      if (existing !== -1) {
        cycleFilter(existing);
        return;
      }
    }

    const { rows, id } = upsertDraftFilter(filter);
    stageSearch(rows);
    openDropdown(fixedValue ? null : id);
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
    if (existingIndex !== -1) {
      cycleFilter(existingIndex);
      return;
    }

    stageSearch(upsertDraftFilter({ type: "label", value: labelName }).rows);
    openDropdown();
  };

  const updateFilter = (id: string, filter: SearchFilterChip) => {
    stageSearch(
      draftFilters.map((row) => (row.id === id ? { filter, id } : row))
    );
  };

  const removeFilter = (id: string) => {
    stageSearch(draftFilters.filter((row) => row.id !== id));
    if (editingFilterId === id) {
      openDropdown();
    }
  };

  const clearFilters = () => {
    if (searchFolder !== undefined && mailboxProvider !== "api") {
      setDraft(null);
      dismissSearch();
      onSearchScopeChange(
        undefined,
        serializeStructuredSearchState({ filters: [], text: currentState.text })
      );
      return;
    }
    stageSearch([]);
    openDropdown();
  };

  const resetFilter = (id: string) => {
    const appliedIndex = appliedFilters.findIndex((row) => row.id === id);
    const appliedRow = appliedFilters[appliedIndex];
    if (appliedRow === undefined) {
      removeFilter(id);
      return;
    }
    if (draftFiltersById.has(id)) {
      updateFilter(id, appliedRow.filter);
      return;
    }

    const nextAppliedRowIds = new Set(
      appliedFilters.slice(appliedIndex + 1).map((row) => row.id)
    );
    const nextIndex = draftFilters.findIndex((row) =>
      nextAppliedRowIds.has(row.id)
    );
    const insertionIndex = nextIndex === -1 ? draftFilters.length : nextIndex;
    stageSearch(draftFilters.toSpliced(insertionIndex, 0, appliedRow));
  };

  const updateSearchText = (value: string) => {
    toast.dismiss(searchNoticeId);
    stageSearch(draftFilters, value);
  };

  const getDraftSearchIssue = (
    state: StructuredSearchState,
    query: string,
    folder: typeof searchFolder,
    strict = false
  ) => {
    const unfinishedFilter = state.filters.find(
      (filter) => !filter.value.trim()
    );
    return unfinishedFilter === undefined
      ? getMailSearchIssue(query, searchProviders, folder, { strict })
      : `Enter a value for the ${unfinishedFilter.type}: filter.`;
  };

  const commitState = (
    nextState: StructuredSearchState,
    {
      isConversion = false,
      refreshIfUnchanged = false,
    }: { isConversion?: boolean; refreshIfUnchanged?: boolean } = {}
  ) => {
    const query = serializeStructuredSearchState(nextState);
    const issue = getDraftSearchIssue(
      nextState,
      query,
      searchFolder,
      isConversion
    );
    if (issue !== null) {
      toast.message(
        isConversion
          ? `${issue} Your original search is still in the search field.`
          : issue,
        { id: searchNoticeId }
      );
      return;
    }

    toast.dismiss(searchNoticeId);
    setDraft(null);
    closeSearch();
    if (query !== "" && searchFolder !== committedFolder) {
      void onScrollToTop();
      onSearchScopeChange(searchFolder, query);
    } else if (query !== committedSearchQuery || refreshIfUnchanged) {
      void onScrollToTop();
      onSearch(query);
    }
  };

  const selectSearchFolder = (folder: typeof searchFolder) => {
    if (folder === searchFolder) {
      dismissSearch();
      return;
    }
    const query = serializeStructuredSearchState(currentState);
    const issue = getDraftSearchIssue(currentState, query, folder);
    if (issue !== null) {
      toast.message(issue);
      return;
    }
    if (!query) {
      draftRevision.current += 1;
      setDraft({
        folder,
        rows: draftFilters,
        scope: searchScope,
        text: currentState.text,
      });
      textInputRef.current?.focus();
      return;
    }
    setDraft(null);
    dismissSearch();
    onSearchScopeChange(folder, query);
  };

  const findRelated = () => {
    if (onFindRelated === undefined) {
      return;
    }
    const text = normalizeSearchText(currentState.text);
    if (text.length === 0) {
      closeSearch();
      onFindRelated("");
      return;
    }
    if (currentState.filters.length > 0 || !isPlainTextMailSearch(text)) {
      toast.message("Remove filters to find related emails.");
      return;
    }

    commitState({ filters: [], text });
    textInputRef.current?.blur();
    onFindRelated(text);
  };

  const inputFilterOperator = (input: HTMLInputElement) => {
    const selectionStart = input.selectionStart ?? currentState.text.length;
    const selectionEnd = input.selectionEnd ?? selectionStart;
    if (selectionStart !== selectionEnd) {
      return false;
    }

    const tokenStart =
      currentState.text.lastIndexOf(" ", selectionStart - 1) + 1;
    const token = currentState.text.slice(tokenStart, selectionStart);
    const filter = parseStructuredSearchFilterToken(token);
    if (
      filter === null ||
      filter.value !== "" ||
      hasGroupedMailSearch(currentState.text) ||
      !searchProviders.every((provider) =>
        isMailSearchFilterSupported(provider, filter, searchFolder)
      )
    ) {
      return false;
    }

    const { rows, id } = upsertDraftFilter(filter);
    stageSearch(
      rows,
      normalizeSearchText(
        `${currentState.text.slice(0, tokenStart)} ${currentState.text.slice(selectionStart)}`
      )
    );
    openDropdown(
      filter.type === "label" || isFixedValueFilter(filter) ? null : id
    );
    return true;
  };

  const handleTextInputKeyDown = (
    event: ReactKeyboardEvent<HTMLInputElement>
  ) => {
    if (event.nativeEvent.isComposing || event.key === "Process") {
      return;
    }
    if (event.key === " " && inputFilterOperator(event.currentTarget)) {
      event.preventDefault();
      return;
    }
    if (event.key === "ArrowDown" && canOpenFilters) {
      event.preventDefault();
      if (!isDropdownOpen) {
        openDropdown();
      }
      focusFirstDropdownRow();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (event.metaKey || event.ctrlKey) {
        convertToFilters();
      } else if (event.shiftKey && onFindRelated !== undefined) {
        findRelated();
      } else {
        runSearch();
      }
      return;
    }
    if (event.key === "Escape" && isSearchOpen) {
      event.preventDefault();
      event.stopPropagation();
      if (isDropdownOpen) {
        focusSearch();
      } else {
        dismissSearch();
      }
    }
  };

  const clearSearch = () => {
    textInputRef.current?.focus();
    commitState({ filters: [], text: "" });
  };

  const runSearch = () => {
    commitState(currentState, { refreshIfUnchanged: true });
  };

  const queryClient = useQueryClient();
  const interpretMutation = useMutation(
    orpc.ai.interpretSearchQuery.mutationOptions()
  );

  const conversionScope = JSON.stringify([
    mailboxId,
    searchFolder,
    activeMessageId,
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
    commitState(
      {
        filters: [...currentState.filters, ...search.filters],
        text: search.text,
      },
      { isConversion: true }
    );
  };

  const convertToFilters = () => {
    const query = currentState.text.trim();
    if (
      !query ||
      mailboxProvider === "api" ||
      interpretMutation.isPending ||
      hasGroupedMailSearch(query)
    ) {
      return;
    }
    if (parseStructuredSearchQuery(query).filters.length > 0) {
      runSearch();
      return;
    }
    if (searchMailboxes !== undefined && (isLabelsPending || labelsError)) {
      toast.message(
        "Wait for the selected inboxes’ labels to load before converting this search.",
        { id: searchNoticeId }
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
      toast.message("No filters were recognized for the selected inboxes.", {
        id: searchNoticeId,
      });
      return;
    }
    const revision = draftRevision.current;
    interpretMutation.mutate(
      {
        availableLabels: labelNames,
        category: searchFolder,
        mailboxId,
        query,
      },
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
        onSettled: () => {
          void queryClient.invalidateQueries({
            queryKey: USER_BILLING_QUERY_KEY,
          });
        },
        onSuccess: (result) => {
          if (
            draftRevision.current !== revision ||
            conversionScopeRef.current !== conversionScope
          ) {
            return;
          }
          if (result.filters.length === 0) {
            toast.message("Could not turn that into filters.", {
              id: searchNoticeId,
            });
            return;
          }
          applyInterpretedState(result);
        },
      }
    );
  };

  const focusSearch = () => {
    // oxlint-disable-next-line node/no-sync -- Mobile keyboards need the input mounted and focused in the initiating click.
    flushSync(() => {
      setOverlay({ filterMenu: null, scope: searchScope });
    });
    const input = textInputRef.current;
    input?.focus();
    input?.setSelectionRange(input.value.length, input.value.length);
  };

  const latestFocusSearchRef = useRef(focusSearch);
  useLayoutEffect(() => {
    latestFocusSearchRef.current = focusSearch;
  });

  const consumeSearchRequest = useContext(MailSearchFocusRequest);
  useLayoutEffect((): (() => void) | undefined => {
    if (!consumeSearchRequest) {
      return undefined;
    }
    const frame = requestAnimationFrame(() => {
      latestFocusSearchRef.current();
      consumeSearchRequest();
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [consumeSearchRequest]);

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

  const handleOutsideSearchEvent = useEffectEvent(
    (event: PointerEvent | FocusEvent) => {
      const { target } = event;
      if (
        !(target instanceof Node) ||
        fieldRef.current?.contains(target) === true ||
        (target instanceof Element &&
          target.closest<HTMLElement>("[data-search-dropdown-content]")?.dataset
            .searchDropdownContent === dropdownId)
      ) {
        return;
      }

      if (isSearchOpen) {
        closeSearch();
      } else {
        draftRevision.current += 1;
      }
    }
  );

  useLayoutEffect(() => {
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
  }, []);

  const suggestionMailboxId =
    labelSourceIds.length === 1 ? (labelSourceIds[0] ?? null) : null;

  return {
    activeQuickFilter,
    appliedFilters,
    applyQuickFilter: (filter?: SearchFilterChip) => {
      const query = filter ? serializeStructuredSearchFilterToken(filter) : "";
      const folder = filter ? activeMailbox : undefined;
      if (query !== committedSearchQuery || committedFolder !== folder) {
        setDraft(null);
        void onScrollToTop();
        onSearchScopeChange(folder, query);
      }
    },
    availableFilterOptions,
    canInterpret:
      mailboxProvider !== "api" && !hasGroupedMailSearch(currentState.text),
    canOpenFilters,
    canSearchImportant,
    canSelectSearchFolder: mailboxProvider !== "api",
    clearAppliedFilters: () => {
      if (committedFolder === undefined) {
        commitState({ filters: [], text: committedState.text });
      } else {
        setDraft(null);
        void onScrollToTop();
        onSearchScopeChange(undefined, committedState.text);
      }
    },
    clearFilters,
    clearSearch,
    closeFilter: () => {
      openDropdown();
    },
    committedSearchQuery,
    conflictingFolder: committedState.filters
      .map((filter) => getConflictingSearchScope(searchFolder, filter))
      .find((folder) => folder !== null),
    convertToFilters,
    currentState,
    dismissSearch,
    draftFilters,
    dropdownId,
    editingFilterId,
    fieldRef,
    filterButtonRef,
    findRelated: onFindRelated === undefined ? null : findRelated,
    focusSearch,
    handleTextInputKeyDown,
    isDropdownOpen,
    isInterpretingSearch: interpretMutation.isPending,
    isLoadingLabels: isLabelsPending && userLabels.length === 0,
    isRefreshing,
    isSearchOpen,
    labelsErrorMessage:
      isLabelsPending || userLabels.length > 0
        ? null
        : (labelsError?.message ?? null),
    onRefresh,
    onScrollToTop,
    openFilter: openDropdown,
    pendingFilterCount,
    quickFilters,
    removeAppliedFilter: (id: string) => {
      commitState({
        filters: appliedFilters
          .filter((row) => row.id !== id)
          .map((row) => row.filter),
        text: committedState.text,
      });
    },
    removeFilter,
    resetFilter,
    runSearch,
    searchFolder,
    searchScopeLabel:
      searchFolder === undefined
        ? "All mail"
        : searchFolder.charAt(0).toUpperCase() + searchFolder.slice(1),
    searchTriggerRef,
    selectFilter,
    selectSearchFolder,
    showAssistantTrigger: wide || !activeMessageId,
    sourceCount: searchMailboxes?.length,
    suggestionMailboxId,
    textInputRef,
    toggleDropdown,
    toggleLabelToken,
    updateFilter,
    updateSearchText,
    userLabels,
  };
};

export type MessageListSearchController = ReturnType<
  typeof useMessageListSearchController
>;
