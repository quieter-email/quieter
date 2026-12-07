"use client";

import {
  Cancel01Icon,
  FilterHorizontalIcon,
  Refresh01Icon,
  Search01Icon,
  SparklesIcon,
} from "@hugeicons/core-free-icons";
import { ArrowInteractionButton } from "@quieter/app/components/arrow-interaction-button";
import { SpinWhileActive } from "@quieter/app/components/spin-while-active";
import { AssistantSidebarTrigger } from "@quieter/app/features/chat/components/assistant-sidebar-context";
import { ShortcutHint } from "@quieter/app/features/hotkeys/components/shortcut-hint";
import { MessageListSearchDropdown } from "@quieter/app/features/message-search/components/message-list-search-dropdown";
import type { MessageListSearchController } from "@quieter/app/features/message-search/components/message-list-search/use-message-list-search-controller";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import { InputGroup } from "@quieter/ui/input-group";
import type { ReactNode } from "react";

export const MessageListSearchView = ({
  controller,
  toolbarActions,
}: {
  controller: MessageListSearchController;
  toolbarActions?: ReactNode;
}) => {
  const {
    appliedFilters,
    availableFilterOptions,
    canInterpret,
    canOpenFilters,
    canSearchImportant,
    canSelectSearchFolder,
    clearFilters,
    clearSearch,
    closeFilter,
    conflictingFolder,
    currentState,
    dismissSearch,
    draftFilters,
    dropdownId,
    editingFilterId,
    fieldRef,
    filterButtonRef,
    findRelated,
    handleTextInputKeyDown,
    interpretNaturalLanguage,
    isDropdownOpen,
    isInterpretingSearch,
    isLoadingLabels,
    isRefreshing,
    labelsErrorMessage,
    onRefresh,
    onScrollToTop,
    openFilter,
    pendingFilterCount,
    removeFilter,
    resetFilter,
    runSearch,
    searchFolder,
    searchScopeLabel,
    selectFilter,
    selectSearchFolder,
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
    currentState.text.length > 0 || filterCount > 0 || draftFilters.length > 0;
  const filterButtonLabel =
    pendingFilterCount > 0
      ? `Filters, ${filterCount} applied, ${pendingFilterCount} pending`
      : `Filters, ${filterCount} applied`;

  return (
    <search className="block min-w-0">
      <div className="@container flex min-w-0 items-start gap-2">
        <div className="relative min-w-0 flex-1" ref={fieldRef}>
          <InputGroup chrome="toolbar">
            <Input
              aria-label={`Search ${searchFolder === undefined ? "all mail" : searchScopeLabel}`}
              autoCapitalize="off"
              autoComplete="off"
              autoCorrect="off"
              chrome="attached"
              className="min-w-0 flex-1"
              onChange={(event) => {
                updateSearchText(event.currentTarget.value);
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
                      filterCount === 0 && pendingFilterCount === 0
                        ? "icon-xs"
                        : "xs"
                    }
                    variant="secondary"
                  >
                    <Icon aria-hidden icon={FilterHorizontalIcon} />
                    {(filterCount > 0 || pendingFilterCount > 0) && (
                      <span className="flex items-center gap-1">
                        {filterCount}
                        <span className="hidden @lg:inline">
                          {filterCount === 1 ? "filter" : "filters"}
                        </span>
                        {pendingFilterCount > 0 && (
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
              {hasSearch ? (
                <IconButtonTooltip label="Clear search">
                  <Button
                    aria-label="Clear search"
                    chrome="toolbar"
                    onClick={clearSearch}
                    onMouseDown={(event) => {
                      event.preventDefault();
                    }}
                    size="icon-xs"
                    variant="ghost"
                  >
                    <Icon icon={Cancel01Icon} />
                  </Button>
                </IconButtonTooltip>
              ) : (
                !isDropdownOpen && (
                  <ShortcutHint
                    className="hidden @lg:inline-flex"
                    shortcutId="focus-search"
                  />
                )
              )}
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
            </div>
          </InputGroup>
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
        </div>

        {toolbarActions}
        <IconButtonTooltip label="Refresh list">
          <Button
            aria-label="Refresh list"
            chrome="toolbar"
            disabled={isRefreshing}
            onClick={() => void onRefresh()}
            size="icon"
            variant="secondary"
          >
            <SpinWhileActive active={isRefreshing}>
              <Icon icon={Refresh01Icon} />
            </SpinWhileActive>
          </Button>
        </IconButtonTooltip>
        <IconButtonTooltip label="Scroll to top">
          <ArrowInteractionButton
            aria-label="Scroll to top"
            chrome="toolbar"
            onClick={onScrollToTop}
            size="icon"
            type="button"
            variant="secondary"
          />
        </IconButtonTooltip>
        <AssistantSidebarTrigger className="data-[sidebar-open=true]:-ms-2" />
      </div>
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
