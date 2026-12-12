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
  Tick01Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { MailboxLabelSwatch } from "@quieter/app/features/message-labels/components/mailbox-label-swatch";
import { searchFilterOptions } from "@quieter/app/features/message-search/components/message-list-search-filter-options";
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
import {
  appEaseOut,
  appMotionDuration,
  getAppPresenceMotion,
} from "@quieter/app/features/motion/app-motion";
import type { MailCategory } from "@quieter/mail/data-plane";
import type { MailboxLabel } from "@quieter/mail/mailbox-organization";
import { parseAbsoluteDate } from "@quieter/mail/search";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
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
  useIsPresent,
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
const availableMenuItem = "[data-search-menu-item]:enabled:not([inert] *)";
// Grid tracks follow content that changes mid-transition, such as labels arriving while their submenu opens.
const collapsedRegion = { gridTemplateRows: "0fr", opacity: 0 };
const expandedRegion = { gridTemplateRows: "1fr", opacity: 1 };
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

export const AppliedSearchFilters = ({
  appliedFilters,
  onClear,
  onRemove,
  userLabels,
}: {
  appliedFilters: readonly SearchFilterRow[];
  onClear: () => void;
  onRemove: (id: string) => void;
  userLabels: readonly MailboxLabel[];
}) => (
  <div className="flex min-w-0 items-center gap-2">
    <div className="flex min-w-0 flex-1 items-center overflow-x-auto">
      {appliedFilters.map(({ filter, id }) => {
        const option = searchFilterOptions.find(
          (item) =>
            item.filter.type === filter.type &&
            item.filter.value === filter.value
        );
        const group = filterGroups.find(({ types }) =>
          types.includes(filter.type)
        );
        const label =
          filter.type === "label"
            ? userLabels.find((item) => item.id === filter.value)
            : undefined;
        const value = label?.name ?? formatFilterValue(filter);
        const title = filterRowNames[filter.type];
        const description =
          option?.label ??
          (filter.type === "from" || filter.type === "label"
            ? value
            : `${title} ${value}`);
        const text =
          filter.negated === true ? `Not ${description}` : description;
        return (
          <Button
            aria-label={`Remove ${title} filter, ${text}`}
            className="max-w-full"
            key={id}
            onClick={() => {
              onRemove(id);
            }}
            size="xs"
            variant="ghost"
          >
            <Icon icon={option?.icon ?? group?.icon ?? FileAttachmentIcon} />
            <span className="truncate">{text}</span>
            <Icon icon={Cancel01Icon} />
          </Button>
        );
      })}
    </div>
    <Button onClick={onClear} size="xs" variant="ghost">
      Clear all
    </Button>
  </div>
);

const FilterLayoutRegion = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => {
  const isPresent = useIsPresent();
  const reducedMotion = useReducedMotion() === true;

  return (
    <m.div
      animate={expandedRegion}
      className={cn("grid grid-cols-1", className)}
      exit={reducedMotion ? undefined : collapsedRegion}
      inert={!isPresent}
      initial={reducedMotion ? false : collapsedRegion}
      transition={{ duration: appMotionDuration.enter, ease: appEaseOut }}
    >
      <div className="min-h-0 overflow-clip">{children}</div>
    </m.div>
  );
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
      {pressed === true && <Icon aria-hidden icon={Tick01Icon} size={14} />}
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
  pending?: boolean;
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
  pending = false,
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
  const isAttachment =
    filter.type === "has" &&
    filter.value === "attachment" &&
    !isNegated &&
    !removed;
  const rowName = editingDate || isRelativeDate ? "Date" : title;
  const rowTitle = (
    <span
      className={cn("flex shrink-0 items-center gap-2 self-start", {
        "h-7": editingDate,
        "h-lh": !editingDate,
      })}
    >
      <span className="grid size-3.5 place-items-center">{icon}</span>
      <span className="whitespace-nowrap text-muted-fg">
        {isAttachment ? "Has attachment" : rowName}
      </span>
    </span>
  );
  const rowValue = !isAttachment && (
    <span className="min-w-0 flex-1 text-end wrap-anywhere">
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
        "bg-warning/5": pending && !editing,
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
      <AnimatePresence initial={false}>
        {editing && onUpdate && (!isRelativeDate || applied) && (
          <FilterLayoutRegion>
            <div className={cn("px-2 pt-1 pb-2", { "pt-2": editingDate })}>
              <AnimatePresence initial={false}>
                {applied && (
                  <FilterLayoutRegion key="applied-value">
                    <p className="px-2 pb-1 text-caption wrap-anywhere text-muted-fg">
                      Applied: {applied.negated === true ? "Not " : ""}
                      {filterRowNames[applied.type]}{" "}
                      {formatFilterValue(applied)}
                    </p>
                  </FilterLayoutRegion>
                )}
                {!isRelativeDate && (
                  <FilterLayoutRegion key="editor">
                    <MessageSearchFilterEditor
                      filter={filter}
                      mailboxId={mailboxId}
                      onChange={onUpdate}
                      onFinish={onClose}
                    />
                  </FilterLayoutRegion>
                )}
              </AnimatePresence>
            </div>
          </FilterLayoutRegion>
        )}
      </AnimatePresence>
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
  const isPresent = useIsPresent();
  const reducedMotion = useReducedMotion();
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
  const pendingCount = pendingFilters.length + removedFilters.length;

  const restoreRowFocus = (rowId?: string) => {
    requestAnimationFrame(() => {
      const popup = popupRef.current;
      if (
        !popup ||
        (document.activeElement !== document.body &&
          !document.activeElement?.closest("[inert]"))
      ) {
        return;
      }

      const targetInRow =
        rowId === undefined
          ? null
          : popup.querySelector<HTMLButtonElement>(
              `[data-search-row-id="${CSS.escape(rowId)}"] ${availableMenuItem}`
            );
      const target =
        targetInRow ??
        popup.querySelector<HTMLButtonElement>(availableMenuItem);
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
    const filterRow = (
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
        pending={state === "pending" || state === "removing"}
        removed={state === "removing"}
      />
    );
    return state === "pending" || state === "removing" ? (
      <FilterLayoutRegion key={row.id}>{filterRow}</FilterLayoutRegion>
    ) : (
      filterRow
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
          availableMenuItem
        ),
      ];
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
      {...getAppPresenceMotion({ reducedMotion })}
      inert={!isPresent}
      aria-label="Search filters"
      className="absolute start-0 top-full z-30 mt-2 flex max-h-[calc(100dvh-6rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-full flex-col overflow-hidden @lg:start-auto @lg:end-0 @lg:w-90"
      data-blocking-overlay=""
      data-search-dropdown-content={id}
      id={id}
      onKeyDown={handleKeyDown}
      ref={popupRef}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The shared popup stays nonmodal and anchored.
      role="dialog"
    >
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain">
        {onSelectFolder !== undefined && (
          <div className="mb-1.5 border-b border-fg/10 pb-1.5">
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
            <AnimatePresence initial={false}>
              {folderExpanded && (
                <FilterLayoutRegion className="ms-4">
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
                </FilterLayoutRegion>
              )}
            </AnimatePresence>
          </div>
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
        <AnimatePresence initial={false}>
          {(pendingRows.length > 0 || removedFilters.length > 0) && (
            <FilterLayoutRegion key="pending-heading">
              <div
                className={cn({
                  "mt-1.5 border-t border-fg/10 pt-1.5":
                    appliedFilters.length > 0,
                })}
              >
                <PopupMenuGroupLabel>
                  <span className="text-warning">
                    {pendingCount} pending{" "}
                    {pendingCount === 1 ? "filter" : "filters"}
                  </span>
                </PopupMenuGroupLabel>
              </div>
            </FilterLayoutRegion>
          )}
          {pendingRows.map((row) => renderFilter({ row, state: "pending" }))}
          {removedFilters.map((row) =>
            renderFilter({ row, state: "removing" })
          )}
        </AnimatePresence>
        {(filterOptions.length > 0 ||
          userLabels.length > 0 ||
          isLoadingLabels ||
          labelsErrorMessage) && (
          <div>
            <AnimatePresence initial={false}>
              {(appliedFilters.length > 0 ||
                hasFolderFilter ||
                pendingCount > 0) && (
                <FilterLayoutRegion>
                  <div className="mt-1.5 border-t border-fg/10 pt-1.5" />
                </FilterLayoutRegion>
              )}
            </AnimatePresence>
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
                <div key={group.label}>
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
                  <AnimatePresence initial={false}>
                    {expanded && (
                      <FilterLayoutRegion className="ms-4">
                        {isLabels ? (
                          <AnimatePresence initial={false}>
                            {labelsErrorMessage && (
                              <FilterLayoutRegion key="label-error">
                                <p className="px-2.5 py-1.5 text-body-sm">
                                  {labelsErrorMessage}
                                </p>
                              </FilterLayoutRegion>
                            )}
                            {isLoadingLabels && (
                              <FilterLayoutRegion key="labels-loading">
                                <PopupMenuGroupLabel>
                                  Loading labels…
                                </PopupMenuGroupLabel>
                              </FilterLayoutRegion>
                            )}
                            {!labelsErrorMessage &&
                              !isLoadingLabels &&
                              userLabels.length === 0 && (
                                <FilterLayoutRegion key="labels-empty">
                                  <PopupMenuGroupLabel>
                                    No custom labels
                                  </PopupMenuGroupLabel>
                                </FilterLayoutRegion>
                              )}
                            {userLabels.length > 0 && (
                              <FilterLayoutRegion key="label-options">
                                {userLabels.map((label) => {
                                  const selected = labelsByFilter.get(label.id);
                                  return (
                                    <FilterMenuRow
                                      icon={
                                        <MailboxLabelSwatch
                                          color={label.color}
                                        />
                                      }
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
                              </FilterLayoutRegion>
                            )}
                          </AnimatePresence>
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
                      </FilterLayoutRegion>
                    )}
                  </AnimatePresence>
                </div>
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
      <div className="mt-1.5 shrink-0">
        <ActionFooter>
          <Button onClick={onRunSearch} size="sm">
            Search
          </Button>
        </ActionFooter>
      </div>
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
