import { normalizeLabelSelectionKey } from "@quieter/app/features/message-search/state/message-list-search-state";
import type { SearchFilterChip } from "@quieter/app/features/message-search/state/message-list-search-state";
import { isRepeatableMailSearchFilter } from "@quieter/mail/search";

export { serializeStructuredSearchState } from "@quieter/mail/search";

export const searchDateOperatorLabels = {
  after: "After",
  before: "Before",
  newer_than: "Within last",
  older_than: "Older than",
};

export type DateSearchFilterType = keyof typeof searchDateOperatorLabels;

export const isSearchDateType = (
  type: SearchFilterChip["type"]
): type is DateSearchFilterType =>
  Object.hasOwn(searchDateOperatorLabels, type);

export const formatDateFilterValue = (date: Date) =>
  String(
    Math.floor(
      new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() /
        1000
    )
  );

export const isFixedValueFilter = ({ type }: SearchFilterChip) =>
  type === "has" || type === "is";

export const findLabelFilterIndex = (
  filters: readonly SearchFilterChip[],
  labelName: string
) => {
  const labelKey = normalizeLabelSelectionKey(labelName);
  return filters.findIndex(
    (filter) =>
      filter.type === "label" &&
      normalizeLabelSelectionKey(filter.value) === labelKey
  );
};

export const cycleSearchFilter = (
  filters: readonly SearchFilterChip[],
  index: number
) => {
  const filter = filters[index];
  if (filter === undefined) {
    return [...filters];
  }

  if (filter.negated === true) {
    return filters.filter((_, filterIndex) => filterIndex !== index);
  }

  const nextFilters = [...filters];
  nextFilters[index] = { ...filter, negated: true };
  return nextFilters;
};

export const upsertFilter = (
  filters: readonly SearchFilterChip[],
  nextFilter: SearchFilterChip
) => {
  if (nextFilter.type === "label") {
    const existingIndex = findLabelFilterIndex(filters, nextFilter.value);
    if (existingIndex !== -1) {
      return { filters: [...filters], index: existingIndex };
    }

    return { filters: [...filters, nextFilter], index: filters.length };
  }

  if (isRepeatableMailSearchFilter(nextFilter.type)) {
    const unfinishedIndex = filters.findIndex(
      (filter) =>
        filter.type === nextFilter.type && filter.value.trim().length === 0
    );
    if (unfinishedIndex !== -1) {
      return { filters: [...filters], index: unfinishedIndex };
    }
    return { filters: [...filters, nextFilter], index: filters.length };
  }

  const existingIndex = filters.findIndex(
    (filter) => filter.type === nextFilter.type
  );
  if (existingIndex === -1) {
    return { filters: [...filters, nextFilter], index: filters.length };
  }

  const nextFilters = [...filters];
  nextFilters[existingIndex] = nextFilter;
  return { filters: nextFilters, index: existingIndex };
};
