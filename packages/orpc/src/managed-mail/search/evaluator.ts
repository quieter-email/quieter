import type {
  managedMailAttachment,
  managedMailMessage,
} from "@quieter/database/schema";
import type { ManagedMailboxRuleConditionGroup } from "@quieter/mail/mailbox-organization";
import {
  normalizeStructuredMailSearch,
  parseAbsoluteDate,
  parseRelativeDate,
} from "@quieter/mail/search";
import type { MailSearchFilter } from "@quieter/mail/search";

import { normalizeManagedSearchValue } from "./normalization";

type RuleMessage = Pick<
  typeof managedMailMessage.$inferSelect,
  | "analysis"
  | "bcc"
  | "bodyText"
  | "cc"
  | "direction"
  | "from"
  | "headers"
  | "isRead"
  | "mailboxState"
  | "renderedBodyText"
  | "searchText"
  | "sentAt"
  | "subject"
  | "to"
>;
type ManagedAttachmentRecord = Pick<
  typeof managedMailAttachment.$inferSelect,
  "normalizedFileName"
>;

const includesNormalized = (source: string | null | undefined, value: string) =>
  normalizeManagedSearchValue(source).includes(
    normalizeManagedSearchValue(value)
  );

const matchesHeaderFilter = (
  message: RuleMessage,
  filter: MailSearchFilter
) => {
  const value = filter.value.trim();
  const separator = value.indexOf(":");
  if (separator <= 0) {
    return false;
  }
  const headerName = normalizeManagedSearchValue(value.slice(0, separator));
  const headerValue = value.slice(separator + 1).trim();
  if (!headerName || !headerValue) {
    return false;
  }
  return message.headers.some(
    (header) =>
      normalizeManagedSearchValue(header.name) === headerName &&
      normalizeManagedSearchValue(header.value).includes(
        normalizeManagedSearchValue(headerValue)
      )
  );
};

const matchesIsFilter = (message: RuleMessage, filter: MailSearchFilter) => {
  const value = filter.value.trim();
  if (value === "read") {
    return message.isRead;
  }
  if (value === "unread") {
    return !message.isRead;
  }
  if (value === message.direction) {
    return true;
  }
  if (value === "spam") {
    return message.mailboxState === "spam";
  }
  if (value === "trash") {
    return message.mailboxState === "trash";
  }
  if (value === "inbox") {
    return message.direction === "inbound" && message.mailboxState === "active";
  }
  if (value === "sent") {
    return (
      message.direction === "outbound" && message.mailboxState === "active"
    );
  }
  return false;
};

const matchesDateFilter = (
  message: RuleMessage,
  filter: MailSearchFilter,
  now: Date
) => {
  const value = filter.value.trim();
  if (filter.type === "after" || filter.type === "before") {
    const date = parseAbsoluteDate(value);
    if (date === null) {
      return false;
    }
    if (filter.type === "before") {
      return message.sentAt < date;
    }
    return message.sentAt >= date;
  }

  const date = parseRelativeDate(value, now);
  if (date === null) {
    return false;
  }
  if (filter.type === "older_than") {
    return message.sentAt < date;
  }
  return message.sentAt >= date;
};

const matchesLabelFilter = (
  filter: MailSearchFilter,
  customLabelIds: readonly string[] | undefined,
  customLabelNames: readonly string[] | undefined
) =>
  [...(customLabelIds ?? []), ...(customLabelNames ?? [])].some(
    (label) =>
      normalizeManagedSearchValue(label) ===
      normalizeManagedSearchValue(filter.value.trim())
  );

const matchesFilter = (
  message: RuleMessage,
  attachments: readonly ManagedAttachmentRecord[],
  filter: MailSearchFilter,
  customLabelIds: readonly string[] | undefined,
  customLabelNames: readonly string[] | undefined,
  now: Date
) => {
  const value = filter.value.trim();
  let matches = false;

  switch (filter.type) {
    case "from": {
      matches = includesNormalized(message.from, value);
      break;
    }
    case "to": {
      matches = includesNormalized(message.to, value);
      break;
    }
    case "cc": {
      matches = includesNormalized(message.cc, value);
      break;
    }
    case "bcc": {
      matches = includesNormalized(message.bcc, value);
      break;
    }
    case "header": {
      matches = matchesHeaderFilter(message, filter);
      break;
    }
    case "subject": {
      matches = includesNormalized(message.subject, value);
      break;
    }
    case "content": {
      matches =
        includesNormalized(message.bodyText, value) ||
        includesNormalized(
          message.renderedBodyText ??
            (message.analysis?.version === 2
              ? message.analysis.htmlText
              : null),
          value
        );
      break;
    }
    case "filename": {
      matches = attachments.some((attachment) =>
        attachment.normalizedFileName.includes(
          normalizeManagedSearchValue(value)
        )
      );
      break;
    }
    case "has": {
      matches = value === "attachment" && attachments.length > 0;
      break;
    }
    case "is": {
      matches = matchesIsFilter(message, filter);
      break;
    }
    case "after":
    case "before":
    case "newer_than":
    case "older_than": {
      matches = matchesDateFilter(message, filter, now);
      break;
    }
    case "label": {
      matches = matchesLabelFilter(filter, customLabelIds, customLabelNames);
      break;
    }
    default: {
      matches = false;
      break;
    }
  }

  if (filter.negated === true) {
    return !matches;
  }
  return matches;
};

type RuleInput = ManagedMailboxRuleConditionGroup & {
  attachments: readonly ManagedAttachmentRecord[];
  conditionGroups?: readonly ManagedMailboxRuleConditionGroup[];
  customLabelIds?: readonly string[];
  customLabelNames?: readonly string[];
  message: RuleMessage;
  now?: Date;
};

const matchesGroup = (
  input: RuleInput,
  group: ManagedMailboxRuleConditionGroup,
  now: Date
) => {
  const search = normalizeStructuredMailSearch(group.search);
  const results = search.filters.map((filter) =>
    matchesFilter(
      input.message,
      input.attachments,
      filter,
      input.customLabelIds,
      input.customLabelNames,
      now
    )
  );

  if (search.text) {
    results.push(
      includesNormalized(input.message.searchText, search.text) ||
        (input.message.renderedBodyText === null &&
          includesNormalized(
            input.message.analysis?.version === 2
              ? input.message.analysis.htmlText
              : null,
            search.text
          )) ||
        input.attachments.some((attachment) =>
          includesNormalized(attachment.normalizedFileName, search.text)
        )
    );
  }
  if (results.length === 0) {
    return false;
  }
  return group.matchMode === "all"
    ? results.every(Boolean)
    : results.some(Boolean);
};

export const matchesManagedMailRule = (input: RuleInput) => {
  const now = input.now ?? new Date();
  return (
    matchesGroup(input, input, now) &&
    (input.conditionGroups ?? []).every((group) =>
      matchesGroup(input, group, now)
    )
  );
};
