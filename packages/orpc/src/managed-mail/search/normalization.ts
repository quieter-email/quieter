import type { StructuredMailSearch } from "@quieter/mail/search";
import {
  normalizeStructuredMailSearch,
  parseStructuredSearchQuery,
} from "@quieter/mail/search";

export const normalizeManagedSearchValue = (value: string | null | undefined) =>
  value?.replaceAll(/\s+/gu, " ").trim().toLocaleLowerCase() ?? "";

export const createManagedMessageSearchText = (input: {
  bodyText?: string | null;
  renderedBodyText?: string | null;
  snippet?: string | null;
  subject?: string | null;
}) =>
  [
    ...new Set(
      [input.subject, input.snippet, input.bodyText, input.renderedBodyText]
        .map((value) => value?.replaceAll(/\s+/gu, " ").trim())
        .filter(Boolean)
    ),
  ].join(" ");

export const parseManagedSearchQuery = (query: string | undefined) =>
  parseStructuredSearchQuery(query?.trim() ?? "");

export const assertManagedRuleSearch = (search: StructuredMailSearch) =>
  normalizeStructuredMailSearch(search);
