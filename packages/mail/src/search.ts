import { z } from "zod";

import type { MailCategory } from "./data-plane";

export const SEMANTIC_MAIL_BACKFILL_DAYS = 90;
export const SEMANTIC_MAIL_BACKFILL_MAX_MESSAGES = 10_000;
export const SEMANTIC_MAIL_BACKFILL_MS =
  SEMANTIC_MAIL_BACKFILL_DAYS * 86_400_000;

export const mailSearchFilterTypeSchema = z.enum([
  "after",
  "bcc",
  "before",
  "cc",
  "content",
  "filename",
  "from",
  "has",
  "header",
  "is",
  "label",
  "newer_than",
  "older_than",
  "subject",
  "to",
]);

export type MailSearchFilterType = z.infer<typeof mailSearchFilterTypeSchema>;

export const mailSearchFilterSchema = z.object({
  negated: z.boolean().optional(),
  type: mailSearchFilterTypeSchema,
  value: z.string().trim().min(1),
});

export type MailSearchFilter = z.infer<typeof mailSearchFilterSchema>;

export const structuredMailSearchSchema = z.object({
  filters: z.array(mailSearchFilterSchema),
  text: z.string(),
});

export type StructuredMailSearch = z.infer<typeof structuredMailSearchSchema>;
export type MailboxProvider = "api" | "gmail" | "managed";

const GMAIL_FILTER_TYPES = new Set<MailSearchFilterType>([
  "after",
  "bcc",
  "before",
  "cc",
  "filename",
  "from",
  "has",
  "is",
  "label",
  "newer_than",
  "older_than",
  "subject",
  "to",
]);

const API_FILTER_TYPES = new Set<MailSearchFilterType>();

const MANAGED_FILTER_TYPES = new Set<MailSearchFilterType>(
  mailSearchFilterTypeSchema.options
);

const REPEATABLE_FILTER_TYPES = new Set<MailSearchFilterType>([
  "is",
  "has",
  "bcc",
  "cc",
  "content",
  "filename",
  "from",
  "label",
  "subject",
  "to",
]);

const supportedFilterTypes = {
  api: API_FILTER_TYPES,
  gmail: GMAIL_FILTER_TYPES,
  managed: MANAGED_FILTER_TYPES,
} satisfies Record<MailboxProvider, Set<MailSearchFilterType>>;

export const getSupportedMailSearchFilterTypes = (
  provider: MailboxProvider
): ReadonlySet<MailSearchFilterType> => supportedFilterTypes[provider];

export const isMailSearchFilterSupported = (
  provider: MailboxProvider,
  filter: Pick<MailSearchFilter, "type" | "value">,
  category?: MailCategory
): boolean =>
  getSupportedMailSearchFilterTypes(provider).has(filter.type) ||
  (provider === "gmail" &&
    category === "important" &&
    filter.type === "content");

export const getConflictingSearchScope = (
  category: MailCategory | undefined,
  filter: MailSearchFilter
): MailCategory | null => {
  if (filter.type !== "is" || filter.negated === true) {
    return null;
  }
  switch (filter.value) {
    case "spam":
    case "trash":
    case "inbox": {
      return category === filter.value ||
        (filter.value === "inbox" &&
          (category === undefined ||
            category === "unread" ||
            category === "important"))
        ? null
        : filter.value;
    }
    case "outbound":
    case "sent": {
      return category === undefined ||
        ["sent", "spam", "trash"].includes(category)
        ? null
        : "sent";
    }
    case "inbound": {
      return category === "sent" ? "inbox" : null;
    }
    case "read": {
      return category === "unread" ? "inbox" : null;
    }
    default: {
      return null;
    }
  }
};

export const parseAbsoluteDate = (value: string): Date | null => {
  if (/^-?\d{1,12}$/u.test(value.trim())) {
    const date = new Date(Number(value) * 1000);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const match =
    /^(?<year>\d{4})[/-](?<month>\d{1,2})[/-](?<day>\d{1,2})$/u.exec(
      value.trim()
    );
  if (match?.groups === undefined) {
    return null;
  }

  const date = new Date(
    Number(match.groups.year),
    Number(match.groups.month) - 1,
    Number(match.groups.day)
  );
  return date.getFullYear() === Number(match.groups.year) &&
    date.getMonth() === Number(match.groups.month) - 1 &&
    date.getDate() === Number(match.groups.day)
    ? date
    : null;
};

export const parseRelativeDate = (value: string, now: Date): Date | null => {
  const match = /^(?<amount>\d+)(?<unit>[dmy])$/iu.exec(value.trim());
  if (match?.groups === undefined) {
    return null;
  }

  const { amount: amountText, unit } = match.groups;
  const amount = Number(amountText);
  const date = new Date(now);
  const period = unit.toLowerCase();
  if (period === "d") {
    date.setDate(date.getDate() - amount);
  } else {
    const months = period === "m" ? amount : amount * 12;
    date.setMonth(date.getMonth() - months + 1, 0);
    date.setDate(Math.min(now.getDate(), date.getDate()));
  }
  return Number.isNaN(date.getTime()) ? null : date;
};

export const isRepeatableMailSearchFilter = (
  type: MailSearchFilterType
): boolean => REPEATABLE_FILTER_TYPES.has(type);

export const normalizeSearchText = (value: string): string =>
  value.replaceAll(/\s+/gu, " ").trim();

const parseQuotedValue = (value: string) => {
  if (!value.startsWith('"') || !value.endsWith('"')) {
    return value;
  }

  let nextValue = "";
  for (let index = 1; index < value.length - 1; index += 1) {
    const character = value[index];
    if (character === "\\" && index + 1 < value.length - 1) {
      nextValue += value[index + 1];
      index += 1;
      continue;
    }
    nextValue += character;
  }
  return nextValue;
};

const readStructuredToken = (query: string, start: number) => {
  let cursor = query[start] === "-" ? start + 1 : start;
  const typeStart = cursor;
  while (cursor < query.length && /[a-z_]/iu.test(query[cursor] ?? "")) {
    cursor += 1;
  }

  if (cursor === typeStart || query[cursor] !== ":") {
    return null;
  }

  cursor += 1;
  if (cursor === query.length) {
    return query.slice(start, cursor);
  }

  if (query[cursor] === '"') {
    cursor += 1;
    while (cursor < query.length) {
      const character = query[cursor];
      if (character === "\\") {
        cursor += 2;
        continue;
      }
      cursor += 1;
      if (character === '"') {
        return query.slice(start, cursor);
      }
    }
    return null;
  }

  while (cursor < query.length && !/\s/u.test(query[cursor] ?? "")) {
    cursor += 1;
  }
  return query.slice(start, cursor);
};

export const parseStructuredSearchFilterToken = (
  token: string
): MailSearchFilter | null => {
  const negated = token.startsWith("-");
  const normalizedToken = negated ? token.slice(1) : token;
  const separatorIndex = normalizedToken.indexOf(":");
  if (separatorIndex === -1) {
    return null;
  }

  const parsedType = mailSearchFilterTypeSchema.safeParse(
    normalizedToken.slice(0, separatorIndex).toLocaleLowerCase()
  );
  if (!parsedType.success) {
    return null;
  }

  const type = parsedType.data;
  const withNegation = (
    filter: Omit<MailSearchFilter, "negated">
  ): MailSearchFilter => (negated ? { ...filter, negated: true } : filter);
  const rawValue = normalizedToken.slice(separatorIndex + 1);
  if (rawValue.length === 0) {
    return ["has", "is", "label"].includes(type)
      ? null
      : withNegation({ type, value: "" });
  }

  const value = parseQuotedValue(rawValue).trim();
  if (!value) {
    return null;
  }

  if (type === "has") {
    return value.toLocaleLowerCase() === "attachment"
      ? withNegation({ type, value: "attachment" })
      : null;
  }

  if (type === "is") {
    const normalizedValue = value.toLocaleLowerCase();
    return [
      "inbox",
      "inbound",
      "outbound",
      "read",
      "sent",
      "spam",
      "trash",
      "unread",
    ].includes(normalizedValue)
      ? withNegation({ type, value: normalizedValue })
      : null;
  }

  return withNegation({ type, value });
};

export const serializeStructuredSearchFilterToken = ({
  negated,
  type,
  value,
}: MailSearchFilter): string => {
  const normalizedValue = value.trim();
  const prefix = negated === true ? "-" : "";
  if (normalizedValue.length === 0) {
    return type === "label" ? "" : `${prefix}${type}:`;
  }

  const escapedValue = normalizedValue.replaceAll(
    /(?<char>["\\])/gu,
    "\\$<char>"
  );
  const serializedValue = /[\s"\\(){}]/u.test(normalizedValue)
    ? `"${escapedValue}"`
    : normalizedValue;
  return `${prefix}${type}:${serializedValue}`;
};

type StructuredSearchQuerySegment =
  | { type: "text"; value: string }
  | { filter: MailSearchFilter; type: "filter" };

const tokenizeStructuredSearchQuery = (
  query: string
): StructuredSearchQuerySegment[] => {
  const segments: StructuredSearchQuerySegment[] = [];
  let cursor = 0;
  let textStart = 0;

  while (cursor < query.length) {
    if (query[cursor] === '"') {
      cursor += 1;
      while (cursor < query.length && query[cursor] !== '"') {
        cursor += query[cursor] === "\\" ? 2 : 1;
      }
      cursor += 1;
      continue;
    }
    const isTokenStart = cursor === 0 || /\s/u.test(query[cursor - 1] ?? "");
    if (!isTokenStart) {
      cursor += 1;
      continue;
    }

    const token = readStructuredToken(query, cursor);
    const filter =
      token === null ? null : parseStructuredSearchFilterToken(token);
    if (filter === null || token === null) {
      cursor += 1;
      continue;
    }

    if (textStart < cursor) {
      segments.push({ type: "text", value: query.slice(textStart, cursor) });
    }
    segments.push({ filter, type: "filter" });
    cursor += token.length;
    textStart = cursor;
  }

  if (textStart < query.length) {
    segments.push({ type: "text", value: query.slice(textStart) });
  }

  return segments.length > 0 ? segments : [{ type: "text", value: query }];
};

const areEquivalentFilters = (
  left: MailSearchFilter,
  right: MailSearchFilter
) =>
  left.type === right.type &&
  (left.negated === true) === (right.negated === true) &&
  normalizeSearchText(left.value).toLocaleLowerCase() ===
    normalizeSearchText(right.value).toLocaleLowerCase();

export const normalizeStructuredMailSearch = (
  search: StructuredMailSearch
): StructuredMailSearch => {
  const filters: MailSearchFilter[] = [];
  for (const filter of search.filters) {
    const normalizedFilter = {
      ...filter,
      value: normalizeSearchText(filter.value),
    };
    if (
      normalizedFilter.value.length > 0 &&
      !filters.some((current) =>
        areEquivalentFilters(current, normalizedFilter)
      )
    ) {
      filters.push(normalizedFilter);
    }
  }

  return { filters, text: search.text.trim() };
};

export const hasGroupedMailSearch = (query: string): boolean => {
  const unquoted = query.replaceAll(/"(?:\\.|[^"\\])*"/gu, "");
  return /(?:^|\s)(?:OR|AND|NOT)(?:\s|$)|[(){}]/u.test(unquoted);
};

export const parseStructuredSearchQuery = (
  query: string
): StructuredMailSearch => {
  if (hasGroupedMailSearch(query)) {
    return { filters: [], text: query.trim() };
  }
  const filters: MailSearchFilter[] = [];
  const textParts: string[] = [];

  for (const segment of tokenizeStructuredSearchQuery(query)) {
    if (segment.type === "text") {
      textParts.push(segment.value);
      continue;
    }

    filters.push(segment.filter);
  }

  return normalizeStructuredMailSearch({ filters, text: textParts.join("") });
};

export const serializeStructuredSearchState = (
  search: StructuredMailSearch
): string => {
  const normalized = normalizeStructuredMailSearch(search);
  const { filters, text } = normalized;
  return [
    ...filters.map(serializeStructuredSearchFilterToken),
    filters.length > 0 &&
    hasGroupedMailSearch(text) &&
    !/^(?:AND|OR)(?=\s|[({"]|$)/u.test(text)
      ? `(${text})`
      : text,
  ]
    .filter(Boolean)
    .join(" ")
    .trim();
};

export const buildFilesQuery = (fileName: string): string => {
  const name = fileName.trim();
  if (!name) {
    return "has:attachment";
  }
  return serializeStructuredSearchState({
    filters: [
      { type: "has", value: "attachment" },
      { type: "filename", value: name },
    ],
    text: "",
  });
};
