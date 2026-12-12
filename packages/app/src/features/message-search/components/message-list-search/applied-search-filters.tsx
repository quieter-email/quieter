"use client";

import { Cancel01Icon, FileAttachmentIcon } from "@hugeicons/core-free-icons";
import type { MailboxLabel } from "@quieter/mail/mailbox-organization";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";

import {
  filterGroups,
  filterRowNames,
  formatFilterValue,
  searchFilterOptions,
} from "../message-list-search-filter-options";
import type { SearchFilterRow } from "./message-list-search-types";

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
  <div className="flex min-w-0 items-start gap-2">
    <div className="flex max-h-14 min-w-0 flex-1 flex-wrap items-center overflow-y-auto">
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
