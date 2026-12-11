"use client";

import {
  ArrowRight01Icon,
  ArrowTurnBackwardIcon,
  Calendar01Icon,
  Cancel01Icon,
  FileAttachmentIcon,
  FileEditIcon,
  Mail01Icon,
  MailSearch01Icon,
  MinusSignCircleIcon,
  Tag01Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { MailboxLabelSwatch } from "@quieter/app/features/message-labels/components/mailbox-label-swatch";
import type { searchFilterOptions } from "@quieter/app/features/message-search/components/message-list-search-filter-options";
import type { SearchFilterRow } from "@quieter/app/features/message-search/components/message-list-search/message-list-search-types";
import {
  isSearchDateType,
  searchDateOperatorLabels,
} from "@quieter/app/features/message-search/components/message-list-search/message-list-search-utils";
import type { DateSearchFilterType } from "@quieter/app/features/message-search/components/message-list-search/message-list-search-utils";
import {
  normalizeLabelSelectionKey,
  serializeStructuredSearchFilterToken,
} from "@quieter/app/features/message-search/state/message-list-search-state";
import type { SearchFilterChip } from "@quieter/app/features/message-search/state/message-list-search-state";
import { appEaseOut } from "@quieter/app/features/motion/app-motion";
import type { MailCategory } from "@quieter/mail/data-plane";
import type { MailboxLabel } from "@quieter/mail/mailbox-organization";
import { parseAbsoluteDate } from "@quieter/mail/search";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Collapsible, CollapsiblePanel } from "@quieter/ui/collapsible";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import {
  PopupMenuButton,
  PopupMenuGroupLabel,
  PopupMenuSurface,
} from "@quieter/ui/popup-menu";
import {
  AnimatePresence,
  LazyMotion,
  domAnimation,
  m,
  useReducedMotion,
} from "motion/react";
import { useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";

import {
  MessageSearchDateControls,
  MessageSearchFilterEditor,
} from "./message-list-search/message-search-filter-editor";

const filterGroups: readonly {
  icon: typeof Mail01Icon;
  label: string;
  types: readonly SearchFilterChip["type"][];
}[] = [
  { icon: Mail01Icon, label: "Status", types: ["is"] },
  {
    icon: Calendar01Icon,
    label: "Date",
    types: ["before", "after", "older_than", "newer_than"],
  },
  { icon: UserGroupIcon, label: "People", types: ["from", "to", "cc", "bcc"] },
  {
    icon: FileEditIcon,
    label: "Content",
    types: ["subject", "content", "filename", "has", "header"],
  },
  { icon: Tag01Icon, label: "Labels", types: ["label"] },
];

const searchFolders: readonly {
  category?: MailCategory;
  label: string;
}[] = [
  { label: "All mail" },
  { category: "inbox", label: "Inbox" },
  { category: "done", label: "Done" },
  { category: "sent", label: "Sent" },
  { category: "later", label: "Later" },
  { category: "important", label: "Important" },
  { category: "unread", label: "Unread" },
  { category: "drafts", label: "Drafts" },
];

const filterRowNames = {
  ...searchDateOperatorLabels,
  bcc: "Bcc",
  cc: "Cc",
  content: "Content",
  filename: "File",
  from: "From",
  has: "Has",
  header: "Header",
  is: "Status",
  label: "Label",
  subject: "Subject",
  to: "To",
} satisfies Record<SearchFilterChip["type"], string>;

const durationUnits = { d: "day", m: "month", y: "year" } as const;
const shortDate = new Intl.DateTimeFormat("en", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

const formatFilterValue = (filter: SearchFilterChip) => {
  if (filter.type === "after" || filter.type === "before") {
    const date = parseAbsoluteDate(filter.value);
    if (date !== null) {
      return shortDate.format(date);
    }
  }
  if (filter.type === "older_than" || filter.type === "newer_than") {
    const duration = /^(?<amount>\d+)(?<unit>[dmy])$/u.exec(
      filter.value
    )?.groups;
    if (
      duration?.unit === "d" ||
      duration?.unit === "m" ||
      duration?.unit === "y"
    ) {
      const unit = durationUnits[duration.unit];
      return `${duration.amount} ${unit}${Number(duration.amount) === 1 ? "" : "s"}`;
    }
  }
  if (filter.type === "is" || filter.type === "has") {
    return filter.value.charAt(0).toUpperCase() + filter.value.slice(1);
  }
  return filter.value;
};

const FilterMenuRow = ({
  expanded,
  hint,
  icon,
  label,
  onClick,
  pressed,
}: {
  expanded?: boolean;
  hint?: string;
  icon: ReactNode;
  label: string;
  onClick: () => void;
  pressed?: boolean;
}) => {
  const reducedMotion = useReducedMotion();
  return (
    <PopupMenuButton
      aria-expanded={expanded}
      aria-pressed={pressed}
      data-search-menu-item=""
      onClick={onClick}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint && (
        <span className="min-w-0 truncate text-caption text-muted-fg">
          {hint}
        </span>
      )}
      {expanded !== undefined && (
        <m.span
          animate={{ rotate: expanded ? 90 : 0 }}
          className="flex shrink-0"
          initial={false}
          transition={{
            duration: reducedMotion === true ? 0 : 0.2,
            ease: appEaseOut,
          }}
        >
          <Icon aria-hidden icon={ArrowRight01Icon} size={14} tone="muted" />
        </m.span>
      )}
    </PopupMenuButton>
  );
};

type FilterRowProps = {
  applied?: SearchFilterChip;
  availableDateTypes: readonly DateSearchFilterType[];
  dropdownId: string;
  editing: boolean;
  filter: SearchFilterChip;
  filterOptions: typeof searchFilterOptions;
  id: string;
  mailboxId: string | null;
  mailboxLabel?: MailboxLabel;
  onClose: () => void;
  onOpen?: () => void;
  onRemove?: () => void;
  onReset?: () => void;
  onUpdate?: (filter: SearchFilterChip) => void;
  removed?: boolean;
};

const FilterRow = ({
  applied,
  availableDateTypes,
  dropdownId,
  editing,
  filter,
  filterOptions,
  id,
  mailboxId,
  mailboxLabel,
  onClose,
  onOpen,
  onRemove,
  onReset,
  onUpdate,
  removed = false,
}: FilterRowProps) => {
  const rowRef = useRef<HTMLDivElement>(null);
  const title = filterRowNames[filter.type];
  const value = mailboxLabel?.name ?? formatFilterValue(filter);
  const isNegated = filter.negated === true;
  const label = `${title}: ${isNegated ? "Not " : ""}${value}`;
  const option = filterOptions.find(
    ({ filter: candidate }) =>
      candidate.type === filter.type &&
      (!candidate.value || candidate.value === filter.value)
  );
  const group = filterGroups.find(({ types }) => types.includes(filter.type));
  const icon = mailboxLabel ? (
    <MailboxLabelSwatch color={mailboxLabel.color} />
  ) : (
    <Icon
      aria-hidden
      icon={option?.icon ?? group?.icon ?? FileAttachmentIcon}
      size={14}
      tone="muted"
    />
  );
  const canEdit =
    filter.type !== "is" && filter.type !== "has" && filter.type !== "label";
  const editingDate =
    editing && isSearchDateType(filter.type) && onUpdate !== undefined;
  const isRelativeDate =
    filter.type === "older_than" || filter.type === "newer_than";
  const rowName = editingDate || isRelativeDate ? "Date" : title;
  const rowTitle = (
    <span
      className={cn("flex shrink-0 items-center gap-2 self-start", {
        "h-7": editingDate,
        "h-lh": !editingDate,
      })}
    >
      <span className="grid size-3.5 place-items-center">{icon}</span>
      <span className="w-13 whitespace-nowrap text-muted-fg">{rowName}</span>
    </span>
  );
  const rowValue = (
    <span className="min-w-0 flex-1 wrap-anywhere">
      {removed && <span className="text-muted-fg">Remove </span>}
      {isNegated && <span className="text-muted-fg">Not </span>}
      {isRelativeDate && <span className="text-muted-fg">{title} </span>}
      {value || <span className="text-muted-fg">Enter a value</span>}
    </span>
  );

  useLayoutEffect(() => {
    if (editing) {
      const field = rowRef.current?.querySelector<HTMLElement>(
        "[data-search-editor-input]"
      );
      field?.focus({ preventScroll: true });
      field?.scrollIntoView({ block: "nearest" });
    }
  }, [editing]);

  let heading: ReactNode;
  if (editingDate) {
    heading = (
      <div className="flex min-h-8 min-w-0 flex-1 items-center gap-2 px-2.5 py-0.5 text-body-sm">
        {rowTitle}
        <MessageSearchDateControls
          dateTypes={availableDateTypes}
          dropdownId={dropdownId}
          filter={filter}
          onChange={onUpdate}
        />
      </div>
    );
  } else if (onOpen || onUpdate) {
    const negationAction = isNegated ? "Include" : "Exclude";
    heading = (
      <PopupMenuButton
        aria-expanded={canEdit && onOpen ? editing : undefined}
        aria-label={canEdit ? label : `${negationAction} ${label}`}
        aria-pressed={!canEdit && onUpdate ? isNegated : undefined}
        className="min-w-0 flex-1"
        data-search-menu-item=""
        onClick={() => {
          if (editing) {
            onClose();
          } else if (canEdit) {
            onOpen?.();
          } else {
            onUpdate?.({ ...filter, negated: !isNegated });
          }
        }}
      >
        {rowTitle}
        {rowValue}
      </PopupMenuButton>
    );
  } else {
    heading = (
      <div className="flex min-h-8 min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5 text-body-sm">
        {rowTitle}
        {rowValue}
      </div>
    );
  }

  return (
    <div
      className={cn("min-w-0 rounded-md", {
        "bg-popover-highlight": editing,
        "my-1 py-2": editingDate,
      })}
      data-search-row-id={id}
      ref={rowRef}
    >
      <div className="flex min-w-0 items-start gap-0.5 pe-1">
        {heading}
        <div className="flex h-8 shrink-0 items-center gap-0.5 empty:hidden">
          {editing && onUpdate && (
            <IconButtonTooltip
              label={isNegated ? "Include filter" : "Exclude filter"}
            >
              <Button
                aria-label={
                  isNegated
                    ? `Include ${title} filter`
                    : `Exclude ${title} filter`
                }
                aria-pressed={isNegated}
                onClick={() => {
                  onUpdate({ ...filter, negated: !isNegated });
                }}
                size="icon-xs"
                variant="ghost"
              >
                <Icon aria-hidden icon={MinusSignCircleIcon} />
              </Button>
            </IconButtonTooltip>
          )}
          {onReset && !editing && (
            <IconButtonTooltip label="Undo filter change">
              <Button
                aria-label={`Undo change to ${title} filter`}
                onClick={onReset}
                size="icon-xs"
                variant="ghost"
              >
                <Icon aria-hidden icon={ArrowTurnBackwardIcon} />
              </Button>
            </IconButtonTooltip>
          )}
          {onRemove && (
            <IconButtonTooltip label="Remove filter">
              <Button
                aria-label={`Remove ${title} filter`}
                onClick={onRemove}
                size="icon-xs"
                variant="ghost"
              >
                <Icon aria-hidden icon={Cancel01Icon} />
              </Button>
            </IconButtonTooltip>
          )}
        </div>
      </div>
      {editing && onUpdate && (
        <div className={cn("px-2 pt-1 pb-2", { "pt-2": editingDate })}>
          {applied && (
            <p className="px-2 pb-1 text-caption wrap-anywhere text-muted-fg">
              Applied: {applied.negated === true ? "Not " : ""}
              {filterRowNames[applied.type]} {formatFilterValue(applied)}
            </p>
          )}
          <MessageSearchFilterEditor
            filter={filter}
            mailboxId={mailboxId}
            onChange={onUpdate}
            onFinish={onClose}
          />
        </div>
      )}
    </div>
  );
};

type MessageListSearchDropdownProps = {
  appliedFilters: readonly SearchFilterRow[];
  draftFilters: readonly SearchFilterRow[];
  editingFilterId: string | null;
  filterOptions: typeof searchFilterOptions;
  id: string;
  isLoadingLabels: boolean;
  isOpen: boolean;
  labelsErrorMessage: string | null;
  mailboxId: string | null;
  onClearFilters: () => void;
  onCloseFilter: () => void;
  onDismiss: () => void;
  onFindRelated: (() => void) | null;
  onOpenFilter: (id: string) => void;
  onRemoveFilter: (id: string) => void;
  onResetFilter: (id: string) => void;
  onRunSearch: () => void;
  onSelectFilter: (filter: SearchFilterChip) => void;
  onSelectFolder?: (folder: MailCategory | undefined) => void;
  onToggleLabel: (labelName: string) => void;
  onUpdateFilter: (id: string, filter: SearchFilterChip) => void;
  searchFolder?: MailCategory;
  searchScopeLabel: string;
  canSearchImportant: boolean;
  userLabels: readonly MailboxLabel[];
};

const MotionPopupMenuSurface = m.create(PopupMenuSurface);

const MessageListSearchDropdownContent = ({
  appliedFilters,
  canSearchImportant,
  draftFilters,
  editingFilterId,
  filterOptions,
  id,
  isLoadingLabels,
  labelsErrorMessage,
  mailboxId,
  onClearFilters,
  onCloseFilter,
  onDismiss,
  onFindRelated,
  onOpenFilter,
  onRemoveFilter,
  onResetFilter,
  onRunSearch,
  onSelectFilter,
  onSelectFolder,
  onToggleLabel,
  onUpdateFilter,
  searchFolder,
  searchScopeLabel,
  userLabels,
}: Omit<MessageListSearchDropdownProps, "isOpen">) => {
  const hasFolderFilter =
    onSelectFolder !== undefined && searchFolder !== undefined;
  const [expandedGroup, setExpandedGroup] = useState<string | null>(null);
  const folderExpanded = expandedGroup === "Folder";
  const popupRef = useRef<HTMLDivElement>(null);
  const appliedById = new Map(
    appliedFilters.map((row) => [row.id, row.filter])
  );
  const draftById = new Map(draftFilters.map((row) => [row.id, row.filter]));
  const labelsByValue = new Map<string, MailboxLabel>();
  for (const label of userLabels) {
    labelsByValue.set(normalizeLabelSelectionKey(label.id), label);
    labelsByValue.set(normalizeLabelSelectionKey(label.name), label);
  }
  const labelsByFilter = new Map<string, SearchFilterChip>();
  for (const { filter } of draftFilters) {
    if (filter.type === "label") {
      const key = normalizeLabelSelectionKey(filter.value);
      labelsByFilter.set(labelsByValue.get(key)?.id ?? key, filter);
    }
  }
  const dateTypes = filterOptions
    .map(({ filter }) => filter.type)
    .filter(isSearchDateType);
  const pendingFilters = draftFilters.filter(({ id: rowId, filter }) => {
    const appliedFilter = appliedById.get(rowId);
    return (
      appliedFilter === undefined ||
      serializeStructuredSearchFilterToken(appliedFilter) !==
        serializeStructuredSearchFilterToken(filter)
    );
  });
  const removedFilters = appliedFilters.filter(
    ({ id: rowId }) => !draftById.has(rowId)
  );
  const pendingRows = pendingFilters.filter(
    (row) => row.id !== editingFilterId || !appliedById.has(row.id)
  );
  const hasChanges = pendingFilters.length + removedFilters.length > 0;

  const restoreRowFocus = (rowId?: string) => {
    requestAnimationFrame(() => {
      const popup = popupRef.current;
      if (!popup || document.activeElement !== document.body) {
        return;
      }

      const row =
        rowId === undefined
          ? null
          : popup.querySelector<HTMLDivElement>(
              `[data-search-row-id="${CSS.escape(rowId)}"]:has([data-search-menu-item])`
            );
      const target =
        row?.querySelector<HTMLButtonElement>("[data-search-menu-item]") ??
        popup.querySelector<HTMLButtonElement>("[data-search-menu-item]");
      target?.focus();
    });
  };

  const renderFilter = ({
    row,
    previous,
    state = "applied",
  }: {
    previous?: SearchFilterChip;
    row: SearchFilterRow;
    state?: "applied" | "pending" | "removing" | "superseded";
  }) => {
    const canChange = state === "applied" || state === "pending";
    const editing = canChange && editingFilterId === row.id;
    return (
      <FilterRow
        applied={previous}
        availableDateTypes={dateTypes}
        dropdownId={id}
        editing={editing}
        filter={row.filter}
        filterOptions={filterOptions}
        id={row.id}
        key={row.id}
        mailboxId={mailboxId}
        mailboxLabel={
          row.filter.type === "label"
            ? labelsByValue.get(normalizeLabelSelectionKey(row.filter.value))
            : undefined
        }
        onClose={() => {
          onCloseFilter();
          restoreRowFocus(row.id);
        }}
        onOpen={
          canChange
            ? () => {
                onOpenFilter(row.id);
              }
            : undefined
        }
        onRemove={
          canChange
            ? () => {
                onRemoveFilter(row.id);
                restoreRowFocus(row.id);
              }
            : undefined
        }
        onReset={
          (state === "pending" && appliedById.has(row.id)) ||
          state === "removing"
            ? () => {
                onResetFilter(row.id);
                restoreRowFocus(row.id);
              }
            : undefined
        }
        onUpdate={
          canChange
            ? (filter) => {
                onUpdateFilter(row.id, filter);
                if (!editing) {
                  restoreRowFocus(row.id);
                }
              }
            : undefined
        }
        removed={state === "removing"}
      />
    );
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) {
      return;
    }
    if (event.key === "Escape") {
      event.stopPropagation();
      onDismiss();
      return;
    }
    const { target } = event;
    if (event.key === "Enter" && target instanceof HTMLInputElement) {
      event.preventDefault();
      onRunSearch();
      return;
    }
    if (
      !(target instanceof HTMLButtonElement) ||
      !target.matches("[data-search-menu-item]")
    ) {
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const rows = [
        ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
          "[data-search-menu-item]:enabled"
        ),
      ].filter((row) => !row.closest("[inert]"));
      const index = rows.indexOf(target);
      const offset = event.key === "ArrowDown" ? 1 : -1;
      if (index !== -1) {
        event.preventDefault();
        rows[(index + offset + rows.length) % rows.length]?.focus();
      }
    }
  };

  return (
    <MotionPopupMenuSurface
      animate={{ opacity: 1, y: 0 }}
      aria-label="Search filters"
      className="absolute start-0 top-full z-30 mt-2 flex max-h-[calc(100dvh-6rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-[100cqw] flex-col overflow-hidden @lg:start-auto @lg:end-0 @lg:w-90"
      data-blocking-overlay=""
      data-search-dropdown-content={id}
      exit={{ opacity: 0, y: -4 }}
      id={id}
      initial={{ opacity: 0, y: -4 }}
      onKeyDown={handleKeyDown}
      ref={popupRef}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The shared popup stays nonmodal and anchored.
      role="dialog"
      transition={{ duration: 0.1, ease: "easeOut" }}
    >
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain">
        {onSelectFolder !== undefined && (
          <Collapsible open={folderExpanded}>
            <FilterMenuRow
              expanded={folderExpanded}
              hint={searchScopeLabel}
              icon={
                <Icon aria-hidden icon={Mail01Icon} size={14} tone="muted" />
              }
              label="Folder"
              onClick={() => {
                setExpandedGroup(folderExpanded ? null : "Folder");
              }}
            />
            <CollapsiblePanel
              className="ms-4"
              inert={!folderExpanded}
              keepMounted={false}
            >
              {searchFolders
                .filter(
                  ({ category }) =>
                    category !== "important" || canSearchImportant
                )
                .map(({ category, label }) => (
                  <FilterMenuRow
                    icon={null}
                    key={label}
                    label={label}
                    onClick={() => {
                      onSelectFolder(category);
                    }}
                    pressed={searchFolder === category}
                  />
                ))}
            </CollapsiblePanel>
          </Collapsible>
        )}
        {(appliedFilters.length > 0 || hasFolderFilter) && (
          <div>
            <div className="flex items-center justify-between pe-2.5">
              <PopupMenuGroupLabel>Applied</PopupMenuGroupLabel>
              {(draftFilters.length > 0 || hasFolderFilter) && (
                <Button
                  onClick={() => {
                    onClearFilters();
                    if (!hasFolderFilter) {
                      restoreRowFocus();
                    }
                  }}
                  size="text"
                  variant="ghost"
                >
                  Clear all
                </Button>
              )}
            </div>
            {appliedFilters.map((row) => {
              const draft = draftById.get(row.id);
              const changed =
                draft === undefined ||
                serializeStructuredSearchFilterToken(row.filter) !==
                  serializeStructuredSearchFilterToken(draft);
              if (draft && editingFilterId === row.id) {
                return renderFilter({
                  previous: changed ? row.filter : undefined,
                  row: { ...row, filter: draft },
                });
              }
              return renderFilter({
                row,
                state: changed ? "superseded" : "applied",
              });
            })}
          </div>
        )}
        {(pendingRows.length > 0 || removedFilters.length > 0) && (
          <div
            className={cn({
              "mt-1.5 border-t border-fg/10 pt-1.5": appliedFilters.length > 0,
            })}
          >
            <PopupMenuGroupLabel>Not applied yet</PopupMenuGroupLabel>
            {pendingRows.map((row) => renderFilter({ row, state: "pending" }))}
            {removedFilters.map((row) =>
              renderFilter({ row, state: "removing" })
            )}
          </div>
        )}
        {(filterOptions.length > 0 ||
          userLabels.length > 0 ||
          isLoadingLabels ||
          labelsErrorMessage) && (
          <div
            className={cn({
              "mt-1.5 border-t border-fg/10 pt-1.5":
                appliedFilters.length > 0 || hasChanges,
            })}
          >
            <PopupMenuGroupLabel>Add filter</PopupMenuGroupLabel>
            {filterGroups.map((group) => {
              const options = filterOptions.filter(({ filter }) =>
                group.types.includes(filter.type)
              );
              const isLabels = group.label === "Labels";
              if (!isLabels && options.length === 0) {
                return null;
              }
              const expanded = group.label === expandedGroup;
              const hint = isLabels
                ? `${userLabels.length} ${userLabels.length === 1 ? "label" : "labels"}`
                : options
                    .slice(0, 3)
                    .map((option) => option.label)
                    .join(", ");
              return (
                <Collapsible key={group.label} open={expanded}>
                  <FilterMenuRow
                    expanded={expanded}
                    hint={hint}
                    icon={
                      <Icon
                        aria-hidden
                        icon={group.icon}
                        size={14}
                        tone="muted"
                      />
                    }
                    label={group.label}
                    onClick={() => {
                      setExpandedGroup(expanded ? null : group.label);
                    }}
                  />
                  <CollapsiblePanel
                    className="ms-4"
                    inert={!expanded}
                    keepMounted={false}
                  >
                    {isLabels ? (
                      <>
                        {labelsErrorMessage && (
                          <p className="px-2.5 py-1.5 text-body-sm">
                            {labelsErrorMessage}
                          </p>
                        )}
                        {isLoadingLabels && (
                          <PopupMenuGroupLabel>
                            Loading labels…
                          </PopupMenuGroupLabel>
                        )}
                        {!labelsErrorMessage &&
                          !isLoadingLabels &&
                          userLabels.length === 0 && (
                            <PopupMenuGroupLabel>
                              No custom labels
                            </PopupMenuGroupLabel>
                          )}
                        {userLabels.map((label) => {
                          const selected = labelsByFilter.get(label.id);
                          return (
                            <FilterMenuRow
                              icon={<MailboxLabelSwatch color={label.color} />}
                              key={label.id}
                              label={
                                selected?.negated === true
                                  ? `Not ${label.name}`
                                  : label.name
                              }
                              onClick={() => {
                                onToggleLabel(label.name);
                              }}
                              pressed={selected !== undefined}
                            />
                          );
                        })}
                      </>
                    ) : (
                      options.map((option) => {
                        const selected = draftFilters.find(
                          ({ filter }) =>
                            filter.type === option.filter.type &&
                            (!option.filter.value ||
                              filter.value === option.filter.value)
                        );
                        return (
                          <FilterMenuRow
                            hint={option.hint}
                            icon={
                              <Icon
                                aria-hidden
                                icon={option.icon}
                                size={14}
                                tone="muted"
                              />
                            }
                            key={option.hint}
                            label={
                              selected?.filter.negated === true
                                ? `Not ${option.label}`
                                : option.label
                            }
                            onClick={() => {
                              onSelectFilter(option.filter);
                              if (option.filter.value === "") {
                                setExpandedGroup(null);
                              }
                            }}
                            pressed={selected !== undefined}
                          />
                        );
                      })
                    )}
                  </CollapsiblePanel>
                </Collapsible>
              );
            })}
          </div>
        )}
        {onFindRelated && (
          <div className="mt-1.5 border-t border-fg/10 pt-1.5">
            <FilterMenuRow
              hint="Shift+Enter"
              icon={
                <Icon
                  aria-hidden
                  icon={MailSearch01Icon}
                  size={14}
                  tone="muted"
                />
              }
              label="Find related emails"
              onClick={onFindRelated}
            />
          </div>
        )}
      </div>
      {hasChanges && (
        <div className="mt-1.5 shrink-0 border-t border-fg/10 pt-1.5">
          <ActionFooter>
            <Button onClick={onRunSearch} size="sm">
              Search
            </Button>
          </ActionFooter>
        </div>
      )}
    </MotionPopupMenuSurface>
  );
};

export const MessageListSearchDropdown = ({
  isOpen,
  ...props
}: MessageListSearchDropdownProps) => (
  <LazyMotion features={domAnimation}>
    <AnimatePresence initial={false}>
      {isOpen && <MessageListSearchDropdownContent {...props} />}
    </AnimatePresence>
  </LazyMotion>
);
