import {
  calendarDateSchema,
  calendarTimeZoneSchema,
  calendarViewSchema,
} from "@quieter/calendar";
import { mailCategorySchema } from "@quieter/mail/data-plane";
import {
  connectorOAuthRetryTicketSchema,
  connectorProviderSchema,
} from "@quieter/orpc/connector-contracts";
import { connectionResult } from "@quieter/orpc/desktop-setup-contracts";
import { z } from "zod";

import { MAILBOX_WORKSPACE_VIEWS } from "./features/mailbox/domain/mailbox-workspace-view";
import { getOnboardingReturnTo } from "./features/onboarding/domain/onboarding-draft";
import { ORGANIZATION_SETTINGS_VIEWS } from "./features/settings/domain/organization-settings-view";
import { SETTINGS_TABS } from "./features/settings/domain/settings-tab";

const optionalMinLengthSearchString = () =>
  z.preprocess((value): string | undefined => {
    if (typeof value !== "string") {
      return undefined;
    }
    const trimmed = value.trim();
    return trimmed.length >= 1 ? trimmed : undefined;
  }, z.string().min(1).optional());

const optionalLiteralSearchValue = <T extends string>(literal: T) =>
  z.preprocess(
    (value): T | undefined => (value === literal ? literal : undefined),
    z.literal(literal).optional()
  );

const mailboxSearchCategories = [
  "inbox",
  "done",
  "later",
  "important",
  "unread",
  "spam",
  "sent",
  "trash",
  "drafts",
  "snippets",
  "compose",
] as const;

const parseMailboxSearchCategory = (
  value: unknown
): (typeof mailboxSearchCategories)[number] => {
  if (typeof value !== "string") {
    return "inbox";
  }
  // Scheduled messages now lead the Sent list; keep older links working.
  if (value === "scheduled") {
    return "sent";
  }
  for (const category of mailboxSearchCategories) {
    if (value === category) {
      return category;
    }
  }
  return "inbox";
};

const parseMailboxWorkspaceView = (
  value: unknown
): (typeof MAILBOX_WORKSPACE_VIEWS)[number] | undefined => {
  if (typeof value !== "string") {
    return undefined;
  }
  for (const view of MAILBOX_WORKSPACE_VIEWS) {
    if (value === view) {
      return view;
    }
  }
  return undefined;
};

const mailboxSearchCategory = () =>
  z.preprocess(
    parseMailboxSearchCategory,
    z.enum(mailboxSearchCategories).default("inbox")
  );

const mailboxWorkspaceViewSearch = () =>
  z.preprocess(
    parseMailboxWorkspaceView,
    z.enum(MAILBOX_WORKSPACE_VIEWS).optional()
  );

const searchQueryParam = () =>
  z.preprocess(
    (value) => (typeof value === "string" ? value.trim() : ""),
    z.string().default("")
  );

// oxlint-disable-next-line unicorn/no-useless-undefined -- Invalid callback values are omitted from the parsed URL.
const connectorOAuthOutcome = connectionResult.optional().catch(undefined);
const connectorOAuthRetry = connectorOAuthRetryTicketSchema
  .optional()
  // oxlint-disable-next-line unicorn/no-useless-undefined -- Invalid callback values are omitted from the parsed URL.
  .catch(undefined);

const mailboxSearchFields = z.object({
  bulkJobId: optionalMinLengthSearchString(),
  calendarConnectionId: optionalMinLengthSearchString(),
  // oxlint-disable-next-line unicorn/no-useless-undefined -- Zod requires an explicit fallback for invalid optional URL fields.
  calendarDate: calendarDateSchema.optional().catch(undefined),
  calendarEventId: optionalMinLengthSearchString(),
  calendarId: optionalMinLengthSearchString(),
  // oxlint-disable-next-line unicorn/no-useless-undefined -- Zod requires an explicit fallback for invalid optional URL fields.
  calendarTimeZone: calendarTimeZoneSchema.optional().catch(undefined),
  // oxlint-disable-next-line unicorn/no-useless-undefined -- Zod requires an explicit fallback for invalid optional URL fields.
  calendarView: calendarViewSchema.optional().catch(undefined),
  chatId: optionalMinLengthSearchString(),
  compose: optionalLiteralSearchValue("mailto"),
  connector: connectorOAuthOutcome,
  connectorRetry: connectorOAuthRetry,
  gmail: z.enum(["already_connected", "connected", "error"]).optional(),
  gmailLink: optionalLiteralSearchValue("complete"),
  mailbox: mailboxSearchCategory().optional(),
  mailboxId: optionalMinLengthSearchString(),
  mailto: optionalMinLengthSearchString(),
  messageId: optionalMinLengthSearchString(),
  open: optionalLiteralSearchValue("mail"),
  query: searchQueryParam(),
  reminderId: optionalMinLengthSearchString(),
  scheduledSendId: optionalMinLengthSearchString(),
  // oxlint-disable-next-line unicorn/no-useless-undefined -- Invalid folder filters are omitted from the parsed URL.
  searchFolder: mailCategorySchema.optional().catch(undefined),
  threadId: optionalMinLengthSearchString(),
  view: mailboxWorkspaceViewSearch(),
  workspace: optionalLiteralSearchValue("calendar"),
});

export const mailboxSearchSchema = mailboxSearchFields.transform((search) => {
  if (
    search.mailboxId &&
    search.messageId &&
    search.threadId &&
    !search.query &&
    !search.view &&
    !search.workspace &&
    !search.compose &&
    !search.chatId &&
    !search.reminderId &&
    !search.bulkJobId
  ) {
    return search;
  }
  return { ...search, mailbox: search.mailbox ?? "inbox" };
});

export const isWorkspaceStart = (
  search: string,
  { includeMailSwitch = false }: { includeMailSwitch?: boolean } = {}
) => {
  const params = new URLSearchParams(search);
  return [...params].every(
    ([key, value]) =>
      (key === "mailbox" && value === "inbox") ||
      (includeMailSwitch && key === "open" && value === "mail") ||
      (key === "query" && value === "")
  );
};

export const resolveWorkspace = ({
  preference,
  groups = [],
  search = "",
}: {
  preference: "mail" | "console" | null | undefined;
  groups?: readonly { mailboxes: readonly { provider: string }[] }[];
  search?: string;
}) => {
  if (!isWorkspaceStart(search)) {
    return "mail";
  }
  if (preference) {
    return preference;
  }
  const mailboxes = groups.flatMap((group) => group.mailboxes);
  return mailboxes.length > 0 &&
    mailboxes.every((mailbox) => mailbox.provider === "api")
    ? "console"
    : "mail";
};

const domainConnectResult = z
  .enum(["canceled", "error", "needs_dns", "verified"])
  .optional();

const gmailConnectionResult = z
  .enum([
    "already_connected",
    "calendar_connected",
    "calendar_error",
    "calendar_permission_required",
    "connected",
    "error",
  ])
  .optional();

export const consoleSearchSchema = z.object({
  domainConnect: domainConnectResult,
  domainId: optionalMinLengthSearchString(),
  gmail: gmailConnectionResult,
  mailboxId: optionalMinLengthSearchString(),
  mailboxView: z.enum(["add", "defaults", "list"]).catch("list").optional(),
  organizationId: optionalMinLengthSearchString(),
  view: z
    .enum([
      "start",
      "setup",
      "emails",
      "domains",
      "api-keys",
      "delivery",
      "suppressions",
      "mailboxes",
      "members",
    ])
    .optional()
    // oxlint-disable-next-line unicorn/no-useless-undefined -- Stale links open the default Console view.
    .catch(undefined),
});

export type ConsoleView = NonNullable<
  z.infer<typeof consoleSearchSchema>["view"]
>;

const billingReturnFields = {
  billing: z
    .enum(["canceled", "simulated", "success"])
    .optional()
    // oxlint-disable-next-line unicorn/no-useless-undefined -- Invalid values are omitted from the parsed URL.
    .catch(undefined),
  // oxlint-disable-next-line unicorn/no-useless-undefined -- Invalid values are omitted from the parsed URL.
  checkoutId: z.uuid().optional().catch(undefined),
  // oxlint-disable-next-line unicorn/no-useless-undefined -- Invalid values are omitted from the parsed URL.
  topUp: z.uuid().optional().catch(undefined),
};

export const settingsSearchSchema = z.object({
  ...billingReturnFields,
  agentKeyId: z.string().trim().catch("").default(""),
  connector: connectorOAuthOutcome,
  // oxlint-disable-next-line unicorn/no-useless-undefined -- Invalid provider links open the connected apps overview.
  connectorProvider: connectorProviderSchema.optional().catch(undefined),
  connectorRetry: connectorOAuthRetry,
  domainConnect: domainConnectResult,
  domainId: z.string().trim().catch("").default(""),
  from: z
    .string()
    .trim()
    .transform((value) =>
      value && value.startsWith("/") && !value.startsWith("//") ? value : "/"
    )
    .catch("/")
    .default("/"),
  gmail: gmailConnectionResult,
  invitationId: optionalMinLengthSearchString(),
  mailboxId: z.string().trim().catch("").default(""),
  mailboxView: z.enum(["add", "list"]).catch("list").default("list"),
  organizationId: z.string().trim().catch("").default(""),
  organizationView: z
    .string()
    .trim()
    .pipe(z.enum(ORGANIZATION_SETTINGS_VIEWS))
    .catch("overview")
    .default("overview"),
  section: z.string().trim().catch("").default(""),
  tab: z
    .string()
    .trim()
    .pipe(z.enum(SETTINGS_TABS))
    .catch("overview")
    .default("overview"),
});

export const onboardingSearchSchema = z.object({
  ...billingReturnFields,
  gmail: z
    .enum([
      "connected",
      "already_connected",
      "calendar_connected",
      "calendar_permission_required",
      "error",
    ])
    .optional()
    // oxlint-disable-next-line unicorn/no-useless-undefined -- Invalid values are omitted from the parsed URL.
    .catch(undefined),
  gmailLink: optionalLiteralSearchValue("start"),
  // oxlint-disable-next-line unicorn/no-useless-undefined -- Invalid values are omitted from the parsed URL.
  intents: z.string().optional().catch(undefined),
  returnTo: z
    .string()
    .optional()
    // oxlint-disable-next-line unicorn/no-useless-undefined -- Invalid values are omitted from the parsed URL.
    .catch(undefined)
    .transform(getOnboardingReturnTo),
  step: z
    .union([z.literal(1), z.literal(2), z.literal(3)])
    .optional()
    // oxlint-disable-next-line unicorn/no-useless-undefined -- Invalid values are omitted from the parsed URL.
    .catch(undefined),
});
