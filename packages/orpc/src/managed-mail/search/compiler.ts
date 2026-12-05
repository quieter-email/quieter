import { ORPCError } from "@orpc/server";
import {
  managedMailAttachment,
  managedMailLabel,
  managedMailMessage,
  managedMailMessageLabel,
} from "@quieter/database/schema";
import {
  hasGroupedMailSearch,
  normalizeStructuredMailSearch,
  parseAbsoluteDate,
  parseRelativeDate,
} from "@quieter/mail/search";
import type {
  MailSearchFilter,
  StructuredMailSearch,
} from "@quieter/mail/search";
import { parseMailSearchExpression } from "@quieter/mail/search-expression";
import type { MailSearchExpression } from "@quieter/mail/search-expression";
import {
  and,
  eq,
  exists,
  gte,
  ilike,
  isNull,
  like,
  lt,
  not,
  or,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";

import { normalizeManagedSearchValue } from "./normalization";

const queryBuilder = new QueryBuilder();

const createContainsPattern = (value: string) =>
  `%${value.replaceAll(/[%_\\]/gu, "\\$&")}%`;

const createAddressFilterCondition = (
  filter: MailSearchFilter,
  column: typeof managedMailMessage.fromNormalized
) => {
  const value = filter.value.trim();
  return ilike(
    column,
    createContainsPattern(normalizeManagedSearchValue(value))
  );
};

const createHeaderFilterCondition = (
  filter: MailSearchFilter
): SQL | undefined => {
  const value = filter.value.trim();
  const separator = value.indexOf(":");
  if (separator <= 0) {
    return undefined;
  }
  const headerName = normalizeManagedSearchValue(value.slice(0, separator));
  const headerValue = value.slice(separator + 1).trim();
  if (!headerName || !headerValue) {
    return undefined;
  }
  return exists(
    queryBuilder
      .select({ name: sql<string>`header->>'name'` })
      .from(sql`jsonb_array_elements(${managedMailMessage.headers}) as header`)
      .where(
        and(
          eq(
            sql`regexp_replace(lower(trim(header->>'name')), '[[:space:]]+', ' ', 'g')`,
            headerName
          ),
          like(
            sql`regexp_replace(lower(trim(header->>'value')), '[[:space:]]+', ' ', 'g')`,
            createContainsPattern(normalizeManagedSearchValue(headerValue))
          )
        )
      )
  );
};

const createFilenameFilterCondition = (filter: MailSearchFilter) => {
  const normalizedValue = normalizeManagedSearchValue(filter.value.trim());
  return exists(
    queryBuilder
      .select({ id: managedMailAttachment.id })
      .from(managedMailAttachment)
      .where(
        and(
          eq(managedMailAttachment.messageId, managedMailMessage.id),
          like(
            managedMailAttachment.normalizedFileName,
            createContainsPattern(normalizedValue)
          )
        )
      )
  );
};

const createLabelFilterCondition = (
  mailboxId: string,
  filter: MailSearchFilter
) => {
  const normalizedValue = normalizeManagedSearchValue(filter.value.trim());
  return exists(
    queryBuilder
      .select({ messageId: managedMailMessageLabel.messageId })
      .from(managedMailMessageLabel)
      .innerJoin(
        managedMailLabel,
        eq(managedMailLabel.id, managedMailMessageLabel.labelId)
      )
      .where(
        and(
          eq(managedMailMessageLabel.messageId, managedMailMessage.id),
          eq(managedMailMessageLabel.mailboxId, mailboxId),
          or(
            eq(managedMailLabel.normalizedName, normalizedValue),
            eq(sql`lower(${managedMailLabel.id})`, normalizedValue)
          )
        )
      )
  );
};

const createIsFilterCondition = (filter: MailSearchFilter): SQL | undefined => {
  const value = filter.value.trim();
  if (value === "read" || value === "unread") {
    return eq(managedMailMessage.isRead, value === "read");
  }
  if (value === "inbound" || value === "outbound") {
    return eq(managedMailMessage.direction, value);
  }
  if (value === "spam" || value === "trash") {
    return eq(managedMailMessage.mailboxState, value);
  }
  if (value === "inbox") {
    return and(
      eq(managedMailMessage.direction, "inbound"),
      eq(managedMailMessage.mailboxState, "active")
    );
  }
  if (value === "sent") {
    return and(
      eq(managedMailMessage.direction, "outbound"),
      eq(managedMailMessage.mailboxState, "active")
    );
  }
  return undefined;
};

const createDateFilterCondition = (
  filter: MailSearchFilter,
  now: Date
): SQL | undefined => {
  const value = filter.value.trim();
  if (filter.type === "after" || filter.type === "before") {
    const date = parseAbsoluteDate(value);
    if (date === null) {
      return undefined;
    }
    if (filter.type === "before") {
      return lt(managedMailMessage.sentAt, date);
    }
    return gte(managedMailMessage.sentAt, date);
  }

  const date = parseRelativeDate(value, now);
  if (date === null) {
    return undefined;
  }
  if (filter.type === "older_than") {
    return lt(managedMailMessage.sentAt, date);
  }
  return gte(managedMailMessage.sentAt, date);
};

const createFilterCondition = (
  mailboxId: string,
  filter: MailSearchFilter,
  now: Date
): SQL | undefined => {
  const value = filter.value.trim();
  let condition: SQL | undefined;

  switch (filter.type) {
    case "from": {
      condition = createAddressFilterCondition(
        filter,
        managedMailMessage.fromNormalized
      );
      break;
    }
    case "to": {
      condition = createAddressFilterCondition(
        filter,
        managedMailMessage.toNormalized
      );
      break;
    }
    case "cc": {
      condition = createAddressFilterCondition(
        filter,
        managedMailMessage.ccNormalized
      );
      break;
    }
    case "bcc": {
      condition = createAddressFilterCondition(
        filter,
        managedMailMessage.bccNormalized
      );
      break;
    }
    case "header": {
      condition = createHeaderFilterCondition(filter);
      break;
    }
    case "subject": {
      condition = ilike(
        sql`regexp_replace(lower(trim(coalesce(${managedMailMessage.subject}, ''))), '[[:space:]]+', ' ', 'g')`,
        createContainsPattern(normalizeManagedSearchValue(value))
      );
      break;
    }
    case "content": {
      const pattern = createContainsPattern(normalizeManagedSearchValue(value));
      condition = or(
        ilike(
          sql`regexp_replace(trim(coalesce(${managedMailMessage.bodyText}, '')), '[[:space:]]+', ' ', 'g')`,
          pattern
        ),
        ilike(
          sql`regexp_replace(trim(coalesce(${managedMailMessage.renderedBodyText}, ${managedMailMessage.analysis}->>'htmlText', '')), '[[:space:]]+', ' ', 'g')`,
          pattern
        )
      );
      break;
    }
    case "filename": {
      condition = createFilenameFilterCondition(filter);
      break;
    }
    case "has": {
      if (value === "attachment") {
        condition = exists(
          queryBuilder
            .select({ id: managedMailAttachment.id })
            .from(managedMailAttachment)
            .where(eq(managedMailAttachment.messageId, managedMailMessage.id))
        );
      }
      break;
    }
    case "label": {
      condition = createLabelFilterCondition(mailboxId, filter);
      break;
    }
    case "is": {
      condition = createIsFilterCondition(filter);
      break;
    }
    case "after":
    case "before":
    case "newer_than":
    case "older_than": {
      condition = createDateFilterCondition(filter, now);
      break;
    }
    default: {
      condition = undefined;
      break;
    }
  }

  if (condition === undefined) {
    throw new ORPCError("BAD_REQUEST", {
      message: "This search contains an invalid filter value.",
    });
  }
  if (filter.negated === true) {
    return not(condition);
  }
  return condition;
};

const createTextCondition = (text: string, fullText: boolean) => {
  const conditions = [
    ilike(
      sql`regexp_replace(lower(trim(coalesce(${managedMailMessage.searchText}, ''))), '[[:space:]]+', ' ', 'g')`,
      createContainsPattern(normalizeManagedSearchValue(text))
    ),
    and(
      isNull(managedMailMessage.renderedBodyText),
      ilike(
        sql`regexp_replace(trim(coalesce(${managedMailMessage.analysis}->>'htmlText', '')), '[[:space:]]+', ' ', 'g')`,
        createContainsPattern(normalizeManagedSearchValue(text))
      )
    ),
    exists(
      queryBuilder
        .select({ id: managedMailAttachment.id })
        .from(managedMailAttachment)
        .where(
          and(
            eq(managedMailAttachment.messageId, managedMailMessage.id),
            like(
              managedMailAttachment.normalizedFileName,
              createContainsPattern(normalizeManagedSearchValue(text))
            )
          )
        )
    ),
  ];
  if (fullText) {
    conditions.push(
      sql`to_tsvector('simple', ${managedMailMessage.searchText}) @@ websearch_to_tsquery('simple', ${text})`
    );
  }
  return or(...conditions);
};

export const createManagedSearchCondition = (
  mailboxId: string,
  search: StructuredMailSearch,
  options: { now?: Date; matchMode?: "all" | "any"; fullText?: boolean } = {}
) => {
  const { now = new Date(), matchMode = "all", fullText = true } = options;
  const normalizedSearch = normalizeStructuredMailSearch(search);
  const conditions = normalizedSearch.filters.map((filter) =>
    createFilterCondition(mailboxId, filter, now)
  );
  if (normalizedSearch.text) {
    const textCondition = createTextCondition(normalizedSearch.text, fullText);
    if (textCondition !== undefined) {
      conditions.push(textCondition);
    }
  }
  return matchMode === "any" ? or(...conditions) : and(...conditions);
};

export const createManagedQueryCondition = (
  mailboxId: string,
  query: string | undefined,
  search: StructuredMailSearch,
  { now = new Date() }: { now?: Date } = {}
) => {
  if (!query || !hasGroupedMailSearch(query)) {
    return createManagedSearchCondition(mailboxId, search, { now });
  }
  let expression: MailSearchExpression | null;
  try {
    expression = parseMailSearchExpression(query);
  } catch (error) {
    throw new ORPCError("BAD_REQUEST", {
      message:
        error instanceof SyntaxError
          ? error.message
          : "Invalid search expression.",
    });
  }
  const compile = (term: MailSearchExpression): SQL | undefined => {
    switch (term.type) {
      case "and": {
        return and(compile(term.left), compile(term.right));
      }
      case "or": {
        return or(compile(term.left), compile(term.right));
      }
      case "not": {
        const condition = compile(term.operand);
        return condition === undefined ? undefined : not(condition);
      }
      case "filter": {
        return createFilterCondition(mailboxId, term.filter, now);
      }
      case "text": {
        return createTextCondition(term.value, !term.phrase);
      }
      default: {
        const exhaustive: never = term;
        return exhaustive;
      }
    }
  };
  return expression === null ? undefined : compile(expression);
};
