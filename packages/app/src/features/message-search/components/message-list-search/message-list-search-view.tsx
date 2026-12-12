"use client";

import {
  Cancel01Icon,
  FilterHorizontalIcon,
  Search01Icon,
  SparklesIcon,
} from "@hugeicons/core-free-icons";
import { ArrowInteractionButton } from "@quieter/app/components/arrow-interaction-button";
import { AssistantSidebarTrigger } from "@quieter/app/features/chat/components/assistant-sidebar-context";
import { ShortcutHint } from "@quieter/app/features/hotkeys/components/shortcut-hint";
import { MessageListSearchDropdown } from "@quieter/app/features/message-search/components/message-list-search-dropdown";
import type { MessageListSearchController } from "@quieter/app/features/message-search/components/message-list-search/use-message-list-search-controller";
import {
  appMotionDuration,
  appEaseOut,
} from "@quieter/app/features/motion/app-motion";
import { MailLayoutRegion } from "@quieter/app/features/motion/mail-layout-region";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import { InputGroup } from "@quieter/ui/input-group";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";

import { AppliedSearchFilters } from "./applied-search-filters";

export const MessageListSearchView = ({
  controller,
  heading,
  resultCount,
  toolbarActions,
  wide = false,
}: {
  controller: MessageListSearchController;
  heading: ReactNode;
  resultCount?: number;
  toolbarActions?: ReactNode;
  wide?: boolean;
}) => {
  const {
    activeQuickFilter,
    appliedFilters,
    applyQuickFilter,
    availableFilterOptions,
    canInterpret,
    canOpenFilters,
    canSearchImportant,
    canSelectSearchFolder,
    clearAppliedFilters,
    clearFilters,
    clearSearch,
    closeFilter,
    committedSearchQuery,
    conflictingFolder,
    currentState,
    dismissSearch,
    draftFilters,
    dropdownId,
    editingFilterId,
    fieldRef,
    filterButtonRef,
    findRelated,
    focusSearch,
    handleTextInputKeyDown,
    interpretNaturalLanguage,
    isDropdownOpen,
    isInterpretingSearch,
    isLoadingLabels,
    isRefreshing,
    isSearchOpen,
    labelsErrorMessage,
    onRefresh,
    onScrollToTop,
    openFilter,
    pendingFilterCount,
    quickFilters,
    removeAppliedFilter,
    removeFilter,
    resetFilter,
    runSearch,
    searchFolder,
    searchScopeLabel,
    searchTriggerRef,
    selectFilter,
    selectSearchFolder,
    showAssistantTrigger,
    sourceCount,
    suggestionMailboxId,
    textInputRef,
    toggleDropdown,
    toggleLabelToken,
    updateFilter,
    updateSearchText,
    userLabels,
  } = controller;

  const filterCount =
    appliedFilters.length +
    Number(canSelectSearchFolder && searchFolder !== undefined);
  const hasSearch =
    committedSearchQuery !== "" ||
    currentState.text.length > 0 ||
    filterCount > 0 ||
    draftFilters.length > 0;
  const reducedMotion = useReducedMotion() === true;
  const expanded =
    isSearchOpen ||
    (hasSearch &&
      (!activeQuickFilter ||
        pendingFilterCount > 0 ||
        currentState.text !== ""));
  const filterButtonLabel =
    pendingFilterCount > 0
      ? `Filters, ${filterCount} applied, ${pendingFilterCount} pending`
      : `Filters, ${filterCount} applied`;

  return (
    <search className="block min-w-0 lg:@container">
      <div
        className="flex min-w-0 items-center gap-1 lg:relative"
        ref={fieldRef}
      >
        <AnimatePresence initial={false}>
          <m.div
            key={expanded ? "field" : "heading"}
            className="flex min-w-0 flex-1 items-center gap-1"
            initial={
              reducedMotion ? false : { opacity: 0, x: expanded ? 8 : -8 }
            }
            animate={{ opacity: 1, x: 0 }}
            transition={{
              duration: appMotionDuration.feedback,
              ease: appEaseOut,
            }}
          >
            {!expanded && (
              <>
                <div className="flex min-w-0 flex-1 items-center gap-10">
                  <div className="-m-1 min-w-0 truncate p-1">
                    <IconButtonTooltip
                      label={isRefreshing ? "Refreshing…" : "Refresh list"}
                    >
                      <Button
                        aria-busy={isRefreshing}
                        variant="ghost"
                        size="text"
                        className="max-w-full"
                        onClick={() => {
                          if (!isRefreshing) {
                            void onRefresh();
                          }
                        }}
                      >
                        {heading}
                      </Button>
                    </IconButtonTooltip>
                  </div>
                  {quickFilters.length > 0 && (
                    <div className="hidden items-center gap-1 @4xl:flex">
                      <Button
                        chrome="inset"
                        variant="option"
                        size="sm"
                        aria-pressed={!activeQuickFilter}
                        onClick={() => {
                          applyQuickFilter();
                        }}
                      >
                        All
                      </Button>
                      {quickFilters.map(({ count, filter, label }) => (
                        <Button
                          chrome="inset"
                          variant="option"
                          size="sm"
                          aria-pressed={activeQuickFilter?.filter === filter}
                          key={label}
                          onClick={() => {
                            applyQuickFilter(filter);
                          }}
                        >
                          {label}
                          {count !== undefined && count > 0 && (
                            <span className="text-caption text-muted-fg">
                              {count}
                            </span>
                          )}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
                <Button
                  aria-label="Search mail"
                  aria-haspopup={canOpenFilters ? "dialog" : undefined}
                  chrome="toolbar"
                  className={cn({ "@4xl:w-65": wide })}
                  onClick={focusSearch}
                  ref={searchTriggerRef}
                  size={wide ? "default" : "sm"}
                  variant={wide ? "secondary" : "ghost"}
                >
                  <Icon aria-hidden icon={Search01Icon} />
                  <span className="hidden flex-1 text-start @3xs:inline">
                    Search
                    {wide && <span className="hidden @4xl:inline"> mail</span>}
                  </span>
                  {wide && (
                    <ShortcutHint
                      className="hidden @4xl:inline-flex"
                      shortcutId="focus-search"
                    />
                  )}
                </Button>
                {canOpenFilters && (
                  <IconButtonTooltip label="Search filters">
                    <Button
                      aria-haspopup="dialog"
                      aria-label="Search filters"
                      chrome="toolbar"
                      onClick={focusSearch}
                      size="icon-sm"
                      variant="ghost"
                    >
                      <Icon aria-hidden icon={FilterHorizontalIcon} />
                    </Button>
                  </IconButtonTooltip>
                )}
              </>
            )}
            {expanded && (
              <InputGroup chrome="toolbar" className="min-w-0 flex-1">
                <Input
                  aria-label={`Search ${searchFolder === undefined ? "all mail" : searchScopeLabel}`}
                  aria-controls={isDropdownOpen ? dropdownId : undefined}
                  aria-haspopup={canOpenFilters ? "dialog" : undefined}
                  autoCapitalize="off"
                  autoComplete="off"
                  autoCorrect="off"
                  chrome="attached"
                  className="min-w-0 flex-1"
                  onChange={(event) => {
                    updateSearchText(event.currentTarget.value);
                  }}
                  onClick={() => {
                    if (!isDropdownOpen) {
                      openFilter();
                    }
                  }}
                  onKeyDown={handleTextInputKeyDown}
                  placeholder={`Search ${searchFolder === undefined ? "all mail" : searchScopeLabel}`}
                  ref={textInputRef}
                  spellCheck={false}
                  type="text"
                  value={currentState.text}
                />
                <div className="me-0.5 flex shrink-0 items-center gap-1">
                  {canOpenFilters && (
                    <IconButtonTooltip label="Search filters">
                      <Button
                        aria-controls={isDropdownOpen ? dropdownId : undefined}
                        aria-expanded={isDropdownOpen}
                        aria-haspopup="dialog"
                        aria-label={filterButtonLabel}
                        chrome="inset"
                        onClick={(event) => {
                          toggleDropdown(event.detail === 0);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Escape" && isDropdownOpen) {
                            event.preventDefault();
                            event.stopPropagation();
                            dismissSearch();
                          }
                        }}
                        ref={filterButtonRef}
                        size={
                          filterCount === 0 &&
                          (pendingFilterCount === 0 || isDropdownOpen)
                            ? "icon-xs"
                            : "xs"
                        }
                        variant="secondary"
                      >
                        <Icon aria-hidden icon={FilterHorizontalIcon} />
                        {(filterCount > 0 ||
                          (pendingFilterCount > 0 && !isDropdownOpen)) && (
                          <span className="flex items-center gap-1">
                            {filterCount}
                            <span className="hidden @xs:inline">
                              {filterCount === 1 ? "filter" : "filters"}
                            </span>
                            {pendingFilterCount > 0 && !isDropdownOpen && (
                              <span className="text-muted-fg">
                                +{pendingFilterCount}
                              </span>
                            )}
                          </span>
                        )}
                      </Button>
                    </IconButtonTooltip>
                  )}
                  {canInterpret && currentState.text.trim().length > 0 && (
                    <IconButtonTooltip label="Convert to filters">
                      <Button
                        aria-label="Convert to filters"
                        chrome="toolbar"
                        onClick={interpretNaturalLanguage}
                        onMouseDown={(event) => {
                          event.preventDefault();
                        }}
                        pending={isInterpretingSearch}
                        size="icon-xs"
                        variant="ghost"
                      >
                        <Icon icon={SparklesIcon} />
                      </Button>
                    </IconButtonTooltip>
                  )}
                  <IconButtonTooltip
                    label={hasSearch ? "Clear search" : "Close search"}
                  >
                    <Button
                      aria-label={hasSearch ? "Clear search" : "Close search"}
                      chrome="toolbar"
                      onClick={hasSearch ? clearSearch : dismissSearch}
                      onMouseDown={(event) => {
                        event.preventDefault();
                      }}
                      size="icon-xs"
                      variant="ghost"
                    >
                      <Icon icon={Cancel01Icon} />
                    </Button>
                  </IconButtonTooltip>
                  {!isDropdownOpen && (
                    <IconButtonTooltip label="Run search">
                      <Button
                        aria-label="Run search"
                        chrome="toolbar"
                        onClick={runSearch}
                        onMouseDown={(event) => {
                          event.preventDefault();
                        }}
                        size="icon-xs"
                        variant="ghost"
                      >
                        <Icon icon={Search01Icon} />
                      </Button>
                    </IconButtonTooltip>
                  )}
                </div>
              </InputGroup>
            )}
          </m.div>
        </AnimatePresence>
        <MessageListSearchDropdown
          appliedFilters={appliedFilters}
          canSearchImportant={canSearchImportant}
          draftFilters={draftFilters}
          editingFilterId={editingFilterId}
          filterOptions={availableFilterOptions}
          id={dropdownId}
          isLoadingLabels={isLoadingLabels}
          isOpen={isDropdownOpen}
          labelsErrorMessage={labelsErrorMessage}
          mailboxId={suggestionMailboxId}
          onClearFilters={clearFilters}
          onCloseFilter={closeFilter}
          onDismiss={dismissSearch}
          onFindRelated={findRelated}
          onOpenFilter={openFilter}
          onRemoveFilter={removeFilter}
          onResetFilter={resetFilter}
          onRunSearch={runSearch}
          onSelectFilter={selectFilter}
          onSelectFolder={
            canSelectSearchFolder ? selectSearchFolder : undefined
          }
          onToggleLabel={toggleLabelToken}
          onUpdateFilter={updateFilter}
          searchFolder={searchFolder}
          searchScopeLabel={searchScopeLabel}
          userLabels={userLabels}
        />
        {toolbarActions}
        {!isSearchOpen && (
          <IconButtonTooltip label="Scroll to top">
            <ArrowInteractionButton
              aria-label="Scroll to top"
              chrome="toolbar"
              onClick={onScrollToTop}
              size="icon-sm"
              type="button"
              variant="ghost"
            />
          </IconButtonTooltip>
        )}
        {showAssistantTrigger && !isSearchOpen && (
          <AssistantSidebarTrigger
            size="icon-sm"
            variant="ghost"
            className="data-[sidebar-open=true]:-ms-1"
          />
        )}
      </div>
      <AnimatePresence initial={false}>
        {!isDropdownOpen && committedSearchQuery !== "" && (
          <MailLayoutRegion
            key="applied"
            className={cn({
              "@4xl:hidden": !expanded && activeQuickFilter !== undefined,
            })}
          >
            <div className="flex min-w-0 flex-col gap-2 pt-2">
              {appliedFilters.length > 0 && (
                <AppliedSearchFilters
                  appliedFilters={appliedFilters}
                  onClear={clearAppliedFilters}
                  onRemove={removeAppliedFilter}
                  userLabels={userLabels}
                />
              )}
              {resultCount !== undefined && (
                <output className="px-2 text-caption text-muted-fg">
                  {resultCount}{" "}
                  {resultCount === 1 ? "conversation" : "conversations"} in{" "}
                  {searchScopeLabel}
                </output>
              )}
            </div>
          </MailLayoutRegion>
        )}
      </AnimatePresence>
      {(conflictingFolder !== undefined ||
        (sourceCount !== undefined && hasSearch)) && (
        <div className="flex flex-wrap items-center gap-1 px-2 text-caption text-muted-fg">
          <output className="flex flex-wrap gap-1">
            {sourceCount !== undefined && (
              <span>
                {searchScopeLabel} in {sourceCount} connected{" "}
                {sourceCount === 1 ? "account" : "accounts"}.
              </span>
            )}
            {conflictingFolder !== undefined && (
              <span>This filter is outside {searchScopeLabel}.</span>
            )}
          </output>
          {conflictingFolder !== undefined && (
            <Button
              onClick={() => {
                selectSearchFolder(conflictingFolder);
              }}
              size="xs"
              variant="ghost"
            >
              Search{" "}
              {conflictingFolder.charAt(0).toUpperCase() +
                conflictingFolder.slice(1)}
            </Button>
          )}
        </div>
      )}
    </search>
  );
};
