import {
  Calendar01Icon,
  Calendar03Icon,
  Delete01Icon,
  Delete02Icon,
  FileAttachmentIcon,
  FileEditIcon,
  Mail01Icon,
  MailAtSign01Icon,
  MailAtSign02Icon,
  MailOpen02Icon,
  MailSend02Icon,
  Tag01Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import type { SearchFilterChip } from "@quieter/app/features/message-search/state/message-list-search-state";
import type { MailCategory } from "@quieter/mail/data-plane";
import { parseAbsoluteDate } from "@quieter/mail/search";

import { searchDateOperatorLabels } from "./message-list-search/message-list-search-utils";

export const filterGroups: readonly {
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

export const filterRowNames = {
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

export const formatFilterValue = (filter: SearchFilterChip) => {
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

export const searchFilterOptions: readonly {
  filter: SearchFilterChip;
  hint: string;
  icon: IconSvgElement;
  label: string;
}[] = [
  {
    filter: { type: "is", value: "unread" },
    hint: "is:unread",
    icon: MailAtSign01Icon,
    label: "Unread",
  },
  {
    filter: { type: "is", value: "read" },
    hint: "is:read",
    icon: MailOpen02Icon,
    label: "Read",
  },
  {
    filter: { type: "is", value: "inbound" },
    hint: "is:inbound",
    icon: Mail01Icon,
    label: "Inbound",
  },
  {
    filter: { type: "is", value: "outbound" },
    hint: "is:outbound",
    icon: MailSend02Icon,
    label: "Outbound",
  },
  {
    filter: { type: "is", value: "spam" },
    hint: "is:spam",
    icon: Delete02Icon,
    label: "Spam",
  },
  {
    filter: { type: "is", value: "trash" },
    hint: "is:trash",
    icon: Delete01Icon,
    label: "Trash",
  },
  {
    filter: { type: "before", value: "" },
    hint: "before:",
    icon: Calendar01Icon,
    label: "Before",
  },
  {
    filter: { type: "after", value: "" },
    hint: "after:",
    icon: Calendar03Icon,
    label: "After",
  },
  {
    filter: { type: "older_than", value: "" },
    hint: "older_than:",
    icon: Calendar01Icon,
    label: "Older than",
  },
  {
    filter: { type: "newer_than", value: "" },
    hint: "newer_than:",
    icon: Calendar03Icon,
    label: "Newer than",
  },
  {
    filter: { type: "from", value: "" },
    hint: "from:",
    icon: MailAtSign01Icon,
    label: "From",
  },
  {
    filter: { type: "to", value: "" },
    hint: "to:",
    icon: MailAtSign02Icon,
    label: "To",
  },
  {
    filter: { type: "cc", value: "" },
    hint: "cc:",
    icon: MailAtSign02Icon,
    label: "Cc",
  },
  {
    filter: { type: "bcc", value: "" },
    hint: "bcc:",
    icon: MailAtSign02Icon,
    label: "Bcc",
  },
  {
    filter: { type: "subject", value: "" },
    hint: "subject:",
    icon: FileEditIcon,
    label: "Subject",
  },
  {
    filter: { type: "content", value: "" },
    hint: "content:",
    icon: FileEditIcon,
    label: "Content",
  },
  {
    filter: { type: "filename", value: "" },
    hint: "filename:",
    icon: FileEditIcon,
    label: "Filename",
  },
  {
    filter: { type: "has", value: "attachment" },
    hint: "has:attachment",
    icon: FileAttachmentIcon,
    label: "Has attachment",
  },
];

export const getConflictingSearchScope = (
  category: MailCategory | undefined,
  filter: SearchFilterChip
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
