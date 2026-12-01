"use client";

import type { MailboxLabel } from "@quieter/mail/mailbox-organization";
import { parseStructuredSearchQuery } from "@quieter/mail/search";

export {
  normalizeSearchText,
  parseStructuredSearchFilterToken,
  parseStructuredSearchQuery,
  serializeStructuredSearchFilterToken,
  type MailSearchFilter as SearchFilterChip,
  type StructuredMailSearch as StructuredSearchState,
} from "@quieter/mail/search";

export const isPlainTextMailSearch = (query: string) => {
  const { filters, text } = parseStructuredSearchQuery(query);
  const unquoted = query.replaceAll(/"(?:\\.|[^"\\])*"/gu, "");
  // Gmail accepts raw operators and groups beyond the structured filter chips.
  return (
    text !== "" &&
    filters.length === 0 &&
    !/(?:^|\s)(?:[A-Za-z][\w-]*:|[+-]\S|(?:OR|AND|NOT)(?:\s|$))|[(){}]/u.test(
      unquoted
    )
  );
};

export const normalizeLabelSelectionKey = (value: string) =>
  value.trim().toLocaleLowerCase();

export const getUserLabels = <TLabel extends MailboxLabel>(
  labels: readonly TLabel[]
) => labels.filter((label) => label.type === "user");
