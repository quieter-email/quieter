import type { AutoLabelSettings } from "@quieter/mail/auto-label";
import type {
  BulkMailAction,
  BulkMailJobStatus,
  BulkMailScope,
} from "@quieter/mail/bulk-jobs";
import type {
  CapturedMailSnapshot,
  MailCaptureHistoryPage,
  MailCaptureIdPage,
  MailMessageAnalysis,
} from "@quieter/mail/capture";
import type { MailMutationResult } from "@quieter/mail/data-plane";
import type {
  DeliveryEvent,
  MailCorrelationMetadata,
  DeliveryStatus,
  RecipientSuppression,
} from "@quieter/mail/delivery";
import type { LabelOrganization } from "@quieter/mail/mailbox-organization";
import type {
  FollowUpReminderIntent,
  Reminder,
  ReminderSuggestion,
  ReminderSource,
  ReminderTarget,
} from "@quieter/mail/reminders";
import type { ScheduledSendStatus } from "@quieter/mail/scheduled-send";
import type { OlderMailRange } from "@quieter/mail/search";
import type { MailboxChange } from "@quieter/mail/updates";
import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  check,
  customType,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  vector,
} from "drizzle-orm/pg-core";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { defineRelations } from "drizzle-orm/relations";

type DailyBriefItem = {
  id: string;
  title: string;
  summary: string;
  reason: string;
  group: string;
  priority: number;
  urgent: boolean;
  urgentAddition?: boolean;
  sources: {
    messageId: string;
    threadId: string;
    subject: string;
    fromName?: string;
  }[];
  deferredUntil: string | null;
};

export type MailDomainStatus = "failed" | "pending_dns" | "verified";
export type MailDomainMode = "send_and_receive" | "send_only";
export type MailDomainConnectAttemptStatus =
  | "canceled"
  | "expired"
  | "failed"
  | "pending"
  | "returned";
export type ConnectorConnectionStatus = "connected" | "needs_reconnect";
export type ConnectorProvider =
  | "google_calendar"
  | "linear"
  | "notion"
  | "todoist"
  | "clickup"
  | "microsoft_calendar"
  | "microsoft_onedrive";
export type MailboxConnectionStatus = "connected" | "needs_reconnect";
export type MailboxGrantRole = "manager" | "reader" | "responder";
export type MailboxAccessMode = "private" | "shared";
export type PersistedMailboxProvider = "gmail" | "managed";

export const mailDispatchSettings = pgTable("mailDispatchSettings", {
  enabled: boolean("enabled").notNull().default(false),
  key: text("key").primaryKey(),
});

export const mailDispatchEvent = pgTable(
  "mailDispatchEvent",
  {
    createdAt: timestamp("createdAt")
      .notNull()
      .default(sql`timezone('UTC', now())`),
    dispatchAfter: timestamp("dispatchAfter"),
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    payload: jsonb("payload").notNull(),
    shard: integer("shard").notNull(),
  },
  (table) => [
    index("mail_dispatch_event_created_idx").on(table.createdAt, table.id),
    index("mail_dispatch_event_shard_created_idx").on(
      table.shard,
      table.createdAt,
      table.id
    ),
    index("mail_dispatch_event_shard_due_idx").on(
      table.shard,
      sql`coalesce(${table.dispatchAfter}, ${table.createdAt})`,
      table.id
    ),
  ]
);
export type MailboxAccessSource = "direct" | "division";
export type MailboxActionStatus = "needs_attention" | "ready";
export type MailboxActionRevisionValidationStatus = "invalid" | "valid";
export type MailboxActionRunStatus =
  | "failed"
  | "needs_attention"
  | "needs_review"
  | "queued"
  | "running"
  | "skipped"
  | "succeeded";
export type MailboxActionStepStatus =
  | "failed"
  | "needs_review"
  | "queued"
  | "running"
  | "skipped"
  | "succeeded";
/** Any connector can record an external effect from a mailbox action. */
export type MailboxActionExternalProvider = ConnectorProvider;
export type GmailDeliveryStatus =
  | "delayed"
  | "delivered"
  | "in_transit"
  | "ordered"
  | "out_for_delivery"
  | "ready_for_pickup"
  | "shipped"
  | "unknown";
export type GmailUsefulDetailKind =
  | "application"
  | "appointment"
  | "bill"
  | "delivery"
  | "document_expiry"
  | "reservation"
  | "return"
  | "security_alert"
  | "task"
  | "travel"
  | "verification_code";
export type GmailUsefulDetailRelevanceSource = "explicit" | "inferred";
export type GmailUsefulDetailFeedbackSignal = "not_useful" | "useful";
export type MailAutomationAgent = "auto_label" | "useful_detail";
export type MailAutoLabelFeedbackSignal = "added" | "removed";
export type ManagedMailDirection = "inbound" | "outbound";
export type ManagedMailMailboxState =
  | "active"
  | "done"
  | "draft"
  | "spam"
  | "trash";
export type ManagedMailRawObjectProvider = "r2" | "s3";
export type ManagedMailLabelAssignmentSource =
  | "ai_auto_label"
  | "backfill"
  | "inherited"
  | "manual"
  | "rule";
export type ManagedMailRuleBackfillStatus =
  | "cancelled"
  | "completed"
  | "failed"
  | "pending"
  | "running";
export type ManagedMailRuleMatchMode = "all" | "any";
export type ManagedMailHeader = {
  dmarcPassed?: true;
  name: string;
  source?: "envelope";
  value: string;
};
export type OrganizationApiMailHeader = ManagedMailHeader;
export type BillingPlan = "managed" | "pro";
export type BillingProvider = "polar";
export type BillingScope = "team" | "account";
export type BillingSubscriptionStatus =
  | "active"
  | "canceled"
  | "expired"
  | "past_due"
  | "pending"
  | "trialing";
export type BillingUsageCategory = "ai" | "mail";
export type OrganizationMailUsageAlertTarget =
  | "included_usage"
  | "overage_limit";
export type OrganizationMailUsageDirection = "inbound" | "outbound";

export type MailSendSnapshot = {
  agentCredentialId?: string;
  agentRecipientCount?: number;
  followUpReminder?: FollowUpReminderIntent;
  actorUserId?: string;
  rawSizeBytes: number;
  billingAccount?: {
    aiCostRecoveryBasisPoints?: number;
    authorizedCostMicroCents?: number | null;
    billingOwnerUserId?: string;
    creditAmountCents: number;
    currentPeriodEnd: string;
    currentPeriodStart: string;
    externalCustomerId: string;
    /** Top-up credits may not pay for this. */
    includedOnly?: boolean;
    organizationId: string;
    product: Exclude<BillingPlan, "free">;
    providerSubscriptionId?: string;
    scope?: BillingScope;
    /** The part held against top-up credits, which outlive the period. */
    topUpReservedMicroCents?: number;
  } | null;
  attachments: {
    contentId?: string | null;
    fileName: string;
    inline: boolean;
    mimeType: string;
    partIndex: number;
    size: number;
  }[];
  bcc: string[];
  bodyHtml?: string;
  bodyText: string;
  cc: string[];
  draftId?: string;
  draftUpdatedAt?: string;
  headers: ManagedMailHeader[];
  kind: "api" | "mailbox";
  mailboxId?: string;
  metadata?: MailCorrelationMetadata;
  replyTo: string[];
  sender: string;
  sentAt: string;
  subject: string;
  tags: { name: string; value: string }[];
  threadId?: string;
  to: string[];
};
export type OrganizationMailDeliveryEventType = DeliveryEvent["eventType"];
export type OrganizationMailDeliveryStatus = DeliveryStatus;
export type OrganizationMailSuppressionReason = RecipientSuppression["reason"];
export type OrganizationMailSuppressionAction = "suppressed" | "unsuppressed";

export type MailDomainDnsRecord = {
  name: string;
  priority?: number;
  purpose:
    | "dkim"
    | "dmarc"
    | "inbound_mx"
    | "mail_from_mx"
    | "mail_from_spf"
    | "ownership";
  required: boolean;
  type: "CNAME" | "MX" | "TXT";
  value: string;
};

export type MailDomainCheckResult = {
  checks: {
    expected?: string[];
    found?: string[];
    message: string;
    ok: boolean;
    recordName?: string;
    unavailable?: boolean;
    purpose:
      | "dkim"
      | "dmarc"
      | "inbound_mx"
      | "mail_from_mx"
      | "mail_from_spf"
      | "ownership"
      | "receipt_rule"
      | "ses_identity"
      | "ses_mail_from";
  }[];
  checkedAt: string;
};

export type MailboxSwitcherOrder = {
  groupIds: string[];
  mailboxIdsByGroupId: Record<string, string[]>;
};
export type MailboxActionGraph = {
  edges: {
    id: string;
    label?: string;
    source: string;
    sourcePort: string;
    target: string;
    targetPort: string;
  }[];
  nodes: {
    config: Record<string, unknown>;
    id: string;
    position: { x: number; y: number };
    type: string;
  }[];
  version: 1;
};

export type ChatMessageRole = "system" | "user" | "assistant";
/**
 * One UI message part as streamed by the AI runtime. The shape is owned by the
 * chat feature; storage treats it as opaque JSON.
 */
export type ChatMessagePart = {
  type: string;
  [key: string]: unknown;
};
export type UserAiContextEventKind =
  | "auto_label_feedback"
  | "chat_discovery"
  | "explicit_preference"
  | "mail_action"
  | "sent_message"
  | "useful_detail_feedback";
export type AiMemoryStatus = "active" | "archived";
export type AiMemoryScope = "mailbox" | "user";
export type AiMemoryKind = "instruction" | "learned";
export type AiMemorySource = "explicit" | "feedback" | "inferred" | "migration";
export type AiMemoryChangeSetSource =
  | "chat"
  | "feedback"
  | "migration"
  | "settings"
  | "system";
export type AiMemoryChangeSetStatus = "applied" | "failed" | "no_change";
export type AiMemoryIndexJobOperation = "delete" | "upsert";
export type AiMemoryIndexJobStatus =
  | "completed"
  | "failed"
  | "pending"
  | "processing";
export const AI_MEMORY_EMBEDDING_DIMENSIONS = 1024;
export type AiMemoryCategory =
  | "identity"
  | "writing_style"
  | "relationships"
  | "preferences"
  | "work"
  | "interests"
  | "activity"
  | "labeling";
export type AiMemoryMetadata = {
  feedbackMembers?: {
    labelId: string;
    policy: "prefer" | "suppress";
    source: string | null;
  }[];
  agents?: string[];
  category?: AiMemoryCategory;
  correspondents?: string[];
  sourceDomains?: string[];
  topics?: string[];
  [key: string]: unknown;
};
export type AiMemorySnapshot = {
  confidence: number;
  content: string;
  expiresAt: string | null;
  importance: number;
  kind: AiMemoryKind;
  key: string;
  metadata: AiMemoryMetadata;
  status: AiMemoryStatus;
  summary: string;
  version: number;
};
export type AiMemoryChange = {
  after: AiMemorySnapshot | null;
  before: AiMemorySnapshot | null;
  memoryId: string;
  operation: "add" | "archive" | "restore" | "update";
};

export const user = pgTable("user", {
  createdAt: timestamp("createdAt").notNull(),
  defaultMailboxId: text("defaultMailboxId"),
  defaultOrganizationProvisioned: boolean("defaultOrganizationProvisioned")
    .notNull()
    .default(false),
  defaultWorkspace: text("defaultWorkspace").$type<"mail" | "console">(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("emailVerified").notNull(),
  id: text("id").primaryKey(),
  image: text("image"),
  mailboxSwitcherOrder: jsonb(
    "mailboxSwitcherOrder"
  ).$type<MailboxSwitcherOrder>(),
  name: text("name").notNull(),
  onboardingCompletedAt: timestamp("onboardingCompletedAt"),
  showWorkspaceShortcut: boolean("showWorkspaceShortcut"),
  strictAiPrivacy: boolean("strictAiPrivacy"),
  termsAcceptedAt: timestamp("termsAcceptedAt"),
  termsAcceptedVersion: text("termsAcceptedVersion"),
  timeFormat: text("timeFormat").$type<"12h" | "24h">(),
  undoSendEnabled: boolean("undoSendEnabled"),
  updatedAt: timestamp("updatedAt").notNull(),
  weekStartsOn: integer("weekStartsOn").$type<0 | 1 | 2 | 3 | 4 | 5 | 6>(),
});

export const platformAdmin = pgTable("platformAdmin", {
  grantedAt: timestamp("grantedAt", { withTimezone: true })
    .notNull()
    .defaultNow(),
  userId: text("userId")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
});

/** Addresses approved for the isolated staging site. Unused in production. */
export const stagingAccess = pgTable(
  "stagingAccess",
  {
    email: text("email").primaryKey(),
    grantedAt: timestamp("grantedAt", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "staging_access_email_check",
      sql`${table.email} = lower(btrim(${table.email})) and ${table.email} like '%_@_%'`
    ),
  ]
);

export const userAiContext = pgTable(
  "userAiContext",
  {
    autoLabelModel: text("autoLabelModel")
      .notNull()
      .default("google/gemini-3.5-flash-lite"),
    createdAt: timestamp("createdAt").notNull(),
    id: text("id").primaryKey(),
    lastEditedAt: timestamp("lastEditedAt").notNull(),
    markdown: text("markdown").notNull(),
    revision: integer("revision").notNull().default(1),
    searchFilterModel: text("searchFilterModel")
      .notNull()
      .default("google/gemini-3.5-flash-lite"),
    updatedAt: timestamp("updatedAt").notNull(),
    usefulDetailModel: text("usefulDetailModel")
      .notNull()
      .default("google/gemini-3.5-flash-lite"),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    check(
      "user_ai_context_markdown_length_check",
      sql`char_length(${table.markdown}) <= 12000`
    ),
    unique("user_ai_context_user_id_unique").on(table.userId),
  ]
);

export const organization = pgTable(
  "organization",
  {
    billingDeletionRequestedAt: timestamp("billingDeletionRequestedAt"),
    billingOwnerChangedAt: timestamp("billingOwnerChangedAt"),
    billingOwnerUserId: text("billingOwnerUserId").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("createdAt").notNull(),
    id: text("id").primaryKey(),
    logo: text("logo"),
    metadata: text("metadata"),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    updatedAt: timestamp("updatedAt"),
  },
  (table) => [
    index("organization_billing_owner_idx").on(table.billingOwnerUserId),
    unique("organization_slug_unique").on(table.slug),
  ]
);

export const session = pgTable("session", {
  activeOrganizationId: text("activeOrganizationId").references(
    () => organization.id,
    {
      onDelete: "set null",
    }
  ),
  createdAt: timestamp("createdAt").notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  id: text("id").primaryKey(),
  ipAddress: text("ipAddress"),
  token: text("token").notNull().unique(),
  updatedAt: timestamp("updatedAt").notNull(),
  userAgent: text("userAgent"),
  userId: text("userId")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});

export const account = pgTable(
  "account",
  {
    accessToken: text("accessToken"),
    accessTokenExpiresAt: timestamp("accessTokenExpiresAt"),
    accountId: text("accountId").notNull(),
    createdAt: timestamp("createdAt").notNull(),
    id: text("id").primaryKey(),
    idToken: text("idToken"),
    password: text("password"),
    providerId: text("providerId").notNull(),
    refreshToken: text("refreshToken"),
    refreshTokenExpiresAt: timestamp("refreshTokenExpiresAt"),
    scope: text("scope"),
    updatedAt: timestamp("updatedAt").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [unique().on(table.providerId, table.accountId)]
);

export const verification = pgTable("verification", {
  createdAt: timestamp("createdAt").notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  updatedAt: timestamp("updatedAt").notNull(),
  value: text("value").notNull(),
});

export const passkey = pgTable(
  "passkey",
  {
    aaguid: text("aaguid"),
    backedUp: boolean("backedUp").notNull(),
    counter: bigint("counter", { mode: "number" }).notNull(),
    createdAt: timestamp("createdAt").notNull(),
    credentialID: text("credentialID").notNull(),
    deviceType: text("deviceType").notNull(),
    id: text("id").primaryKey(),
    name: text("name"),
    publicKey: text("publicKey").notNull(),
    transports: text("transports"),
    updatedAt: timestamp("updatedAt").notNull().defaultNow(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("passkey_user_id_idx").on(table.userId),
    unique("passkey_credential_id_unique").on(table.credentialID),
  ]
);

export const member = pgTable(
  "member",
  {
    createdAt: timestamp("createdAt").notNull(),
    id: text("id").primaryKey(),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("member_organization_id_idx").on(table.organizationId),
    index("member_user_id_idx").on(table.userId),
    unique("member_organization_id_user_id_unique").on(
      table.organizationId,
      table.userId
    ),
  ]
);

export const invitation = pgTable(
  "invitation",
  {
    createdAt: timestamp("createdAt").notNull(),
    email: text("email").notNull(),
    expiresAt: timestamp("expiresAt").notNull(),
    id: text("id").primaryKey(),
    inviterId: text("inviterId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    status: text("status").notNull(),
  },
  (table) => [
    index("invitation_organization_id_idx").on(table.organizationId),
    index("invitation_email_idx").on(table.email),
  ]
);

export const organizationDivision = pgTable(
  "organizationDivision",
  {
    createdAt: timestamp("createdAt").notNull(),
    description: text("description"),
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    normalizedName: text("normalizedName").notNull(),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    index("organization_division_organization_position_idx").on(
      table.organizationId,
      table.position
    ),
    unique("organization_division_organization_name_unique").on(
      table.organizationId,
      table.normalizedName
    ),
  ]
);

export const organizationDivisionMember = pgTable(
  "organizationDivisionMember",
  {
    createdAt: timestamp("createdAt").notNull(),
    divisionId: text("divisionId")
      .notNull()
      .references(() => organizationDivision.id, { onDelete: "cascade" }),
    id: text("id").primaryKey(),
    memberId: text("memberId")
      .notNull()
      .references(() => member.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("organization_division_member_division_id_idx").on(table.divisionId),
    index("organization_division_member_member_id_idx").on(table.memberId),
    unique("organization_division_member_division_member_unique").on(
      table.divisionId,
      table.memberId
    ),
  ]
);

export const mailboxEveryoneRole = pgEnum("mailbox_everyone_role", [
  "reader",
  "responder",
]);

export const mailbox = pgTable(
  "mailbox",
  {
    accessMode: text("accessMode")
      .$type<MailboxAccessMode>()
      .notNull()
      .default("shared"),
    contentRevision: bigint("contentRevision", { mode: "number" })
      .notNull()
      .default(0),
    createdAt: timestamp("createdAt").notNull(),
    displayName: text("displayName"),
    divisionId: text("divisionId").references(() => organizationDivision.id, {
      onDelete: "set null",
    }),
    emailAddress: text("emailAddress").notNull(),
    everyoneRole: mailboxEveryoneRole("everyoneRole"),
    id: text("id").primaryKey(),
    includeApiSentMessages: boolean("includeApiSentMessages")
      .notNull()
      .default(false),
    includeApiSentMessagesOverride: boolean("includeApiSentMessagesOverride"),
    managedOwnerUserId: text("managedOwnerUserId").references(() => user.id, {
      onDelete: "restrict",
    }),
    organizationId: text("organizationId").references(() => organization.id, {
      onDelete: "cascade",
    }),
    ownerUserId: text("ownerUserId").references(() => user.id, {
      onDelete: "cascade",
    }),
    provider: text("provider").$type<PersistedMailboxProvider>().notNull(),
    // Drop the retired signature columns in a coordinated contract migration.
    signatureHtml: text("signatureHtml"),
    signatureText: text("signatureText"),
    status: text("status")
      .$type<MailboxConnectionStatus>()
      .notNull()
      .default("connected"),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    check(
      "mailbox_provider_ownership_check",
      sql`(
        (${table.provider} = 'gmail' and ${table.ownerUserId} is not null and ${table.managedOwnerUserId} is null)
        or
        (${table.provider} = 'managed' and ${table.accessMode} = 'private' and ${table.ownerUserId} is null and ${table.managedOwnerUserId} is not null and ${table.organizationId} is not null)
        or
        (${table.provider} = 'managed' and ${table.accessMode} = 'shared' and ${table.ownerUserId} is null and ${table.managedOwnerUserId} is null and ${table.organizationId} is not null)
      )`
    ),
    check(
      "mailbox_access_mode_check",
      sql`${table.accessMode} in ('private', 'shared')`
    ),
    check(
      "mailbox_private_division_check",
      sql`(${table.accessMode} = 'shared' or ${table.divisionId} is null)`
    ),
    check(
      "mailbox_provider_check",
      sql`${table.provider} in ('gmail', 'managed')`
    ),
    check(
      "mailbox_status_check",
      sql`${table.status} in ('connected', 'needs_reconnect')`
    ),
    index("mailbox_managed_owner_user_id_idx").on(table.managedOwnerUserId),
    index("mailbox_owner_user_id_idx").on(table.ownerUserId),
    index("mailbox_organization_id_idx").on(table.organizationId),
    index("mailbox_division_id_idx").on(table.divisionId),
    unique("mailbox_email_address_unique").on(table.emailAddress),
  ]
);

export const profilePicture = pgTable(
  "profilePicture",
  {
    id: text("id").primaryKey(),
    mailboxId: text("mailboxId")
      .unique()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    objectId: text("image").notNull(),
    organizationId: text("organizationId")
      .unique()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("userId")
      .unique()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    check(
      "profile_picture_owner_check",
      sql`num_nonnulls(${table.mailboxId}, ${table.organizationId}, ${table.userId}) = 1`
    ),
  ]
);

export const mailboxOwnership = pgTable(
  "mailboxOwnership",
  {
    mailboxId: text("mailboxId")
      .primaryKey()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    memberId: text("memberId")
      .notNull()
      .references(() => member.id),
  },
  (table) => [index("mailbox_ownership_member_id_idx").on(table.memberId)]
);

export const mailboxChangeHead = pgTable("mailboxChangeHead", {
  bulkRefreshAt: timestamp("bulkRefreshAt"),
  mailboxId: text("mailboxId")
    .primaryKey()
    .references(() => mailbox.id, { onDelete: "cascade" }),
  version: bigint("version", { mode: "bigint" }).notNull(),
});

export const mailboxChangeJournal = pgTable(
  "mailboxChangeJournal",
  {
    changes: jsonb("changes").$type<MailboxChange[]>().notNull(),
    contentRevision: bigint("contentRevision", { mode: "number" }),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    recipientUserIds: jsonb("recipientUserIds").$type<string[]>(),
    version: bigint("version", { mode: "bigint" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.mailboxId, table.version] })]
);

export const mailSnippet = pgTable(
  "mailSnippet",
  {
    bodyHtml: text("bodyHtml"),
    bodyText: text("bodyText").notNull(),
    createdAt: timestamp("createdAt").notNull(),
    id: text("id").primaryKey(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    check(
      "mail_snippet_name_length_check",
      sql`char_length(${table.name}) between 1 and 120`
    ),
    check(
      "mail_snippet_body_length_check",
      sql`char_length(${table.bodyText}) between 1 and 100000`
    ),
    index("mail_snippet_mailbox_updated_idx").on(
      table.mailboxId,
      table.updatedAt
    ),
  ]
);

export const userAiContextEvent = pgTable(
  "userAiContextEvent",
  {
    createdAt: timestamp("createdAt").notNull(),
    id: text("id").primaryKey(),
    kind: text("kind").$type<UserAiContextEventKind>().notNull(),
    lastError: text("lastError"),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    mergedAt: timestamp("mergedAt"),
    metadata: jsonb("metadata")
      .$type<Record<string, string | number | boolean | null>>()
      .notNull(),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    processingAt: timestamp("processingAt"),
    skippedAt: timestamp("skippedAt"),
    updatedAt: timestamp("updatedAt").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    check(
      "user_ai_context_event_kind_check",
      sql`${table.kind} in ('auto_label_feedback', 'chat_discovery', 'explicit_preference', 'mail_action', 'sent_message', 'useful_detail_feedback')`
    ),
    index("user_ai_context_event_organization_merge_idx").on(
      table.organizationId,
      table.mergedAt,
      table.skippedAt,
      table.createdAt
    ),
    index("user_ai_context_event_user_merge_idx").on(
      table.userId,
      table.mergedAt,
      table.createdAt
    ),
    index("user_ai_context_event_automation_due_idx")
      .on(
        sql`greatest(${table.updatedAt}, ${table.processingAt})`,
        table.mailboxId
      )
      .where(
        sql`${table.mergedAt} is null and ${table.skippedAt} is null and ${table.metadata}->>'memoryScope' = 'user'`
      ),
    index("user_ai_context_event_mailbox_created_idx").on(
      table.mailboxId,
      table.createdAt
    ),
  ]
);

export const aiGeneratedMailBody = pgTable(
  "aiGeneratedMailBody",
  {
    bodyDigest: text("bodyDigest").notNull(),
    createdAt: timestamp("createdAt").notNull(),
    expiresAt: timestamp("expiresAt").notNull(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    check(
      "ai_generated_mail_body_digest_check",
      sql`${table.bodyDigest} ~ '^[0-9a-f]{64}$'`
    ),
    unique("ai_generated_mail_body_mailbox_user_digest_unique").on(
      table.mailboxId,
      table.userId,
      table.bodyDigest
    ),
    index("ai_generated_mail_body_mailbox_digest_idx").on(
      table.mailboxId,
      table.bodyDigest
    ),
    index("ai_generated_mail_body_expiration_idx").on(table.expiresAt),
  ]
);

export const aiMemory = pgTable(
  "aiMemory",
  {
    archivedAt: timestamp("archivedAt"),
    confidence: doublePrecision("confidence").notNull().default(0.75),
    content: text("content").notNull(),
    createdAt: timestamp("createdAt").notNull(),
    embeddedAt: timestamp("embeddedAt"),
    embedding: vector("embedding", {
      dimensions: AI_MEMORY_EMBEDDING_DIMENSIONS,
    }),
    expiresAt: timestamp("expiresAt"),
    id: text("id").primaryKey(),
    importance: integer("importance").notNull().default(3),
    key: text("key").notNull(),
    kind: text("kind").$type<AiMemoryKind>().notNull(),
    lastConfirmedAt: timestamp("lastConfirmedAt").notNull(),
    lastUsedAt: timestamp("lastUsedAt"),
    mailboxId: text("mailboxId").references(() => mailbox.id, {
      onDelete: "cascade",
    }),
    metadata: jsonb("metadata").$type<AiMemoryMetadata>().notNull().default({}),
    reinforcementCount: integer("reinforcementCount").notNull().default(1),
    scope: text("scope").$type<AiMemoryScope>().notNull(),
    scopeKey: text("scopeKey").notNull(),
    source: text("source").$type<AiMemorySource>().notNull(),
    sourceReference: text("sourceReference"),
    status: text("status").$type<AiMemoryStatus>().notNull().default("active"),
    summary: text("summary").notNull(),
    updatedAt: timestamp("updatedAt").notNull(),
    userId: text("userId").references(() => user.id, { onDelete: "cascade" }),
    version: integer("version").notNull().default(1),
  },
  (table) => [
    check("ai_memory_scope_check", sql`${table.scope} in ('mailbox', 'user')`),
    check(
      "ai_memory_kind_check",
      sql`${table.kind} in ('instruction', 'learned')`
    ),
    check(
      "ai_memory_status_check",
      sql`${table.status} in ('active', 'archived')`
    ),
    check(
      "ai_memory_source_check",
      sql`${table.source} in ('explicit', 'feedback', 'inferred', 'migration')`
    ),
    check(
      "ai_memory_scope_owner_check",
      sql`(
        (${table.scope} = 'user' and ${table.userId} is not null and ${table.mailboxId} is null)
        or
        (${table.scope} = 'mailbox' and ${table.userId} is null and ${table.mailboxId} is not null)
      )`
    ),
    check(
      "ai_memory_key_length_check",
      sql`char_length(${table.key}) between 1 and 200`
    ),
    check(
      "ai_memory_content_length_check",
      sql`char_length(${table.content}) between 1 and 2000`
    ),
    check(
      "ai_memory_summary_length_check",
      sql`char_length(${table.summary}) between 1 and 300`
    ),
    check(
      "ai_memory_confidence_check",
      sql`${table.confidence} between 0 and 1`
    ),
    check(
      "ai_memory_importance_check",
      sql`${table.importance} between 1 and 5`
    ),
    check(
      "ai_memory_reinforcement_count_check",
      sql`${table.reinforcementCount} >= 1`
    ),
    index("ai_memory_user_status_updated_idx").on(
      table.userId,
      table.status,
      table.updatedAt
    ),
    index("ai_memory_mailbox_status_updated_idx").on(
      table.mailboxId,
      table.status,
      table.updatedAt
    ),
    index("ai_memory_expiration_idx").on(table.status, table.expiresAt),
    index("ai_memory_scope_category_idx").on(
      table.scopeKey,
      sql`(${table.metadata}->>'category')`
    ),
    index("ai_memory_metadata_idx").using("gin", table.metadata),
    index("ai_memory_text_idx").using(
      "gin",
      sql`to_tsvector('simple', ${table.content} || ' ' || ${table.summary})`
    ),
    index("ai_memory_embedding_pending_idx")
      .on(table.scopeKey, table.updatedAt)
      .where(sql`${table.status} = 'active' and ${table.embedding} is null`),
    index("ai_memory_embedding_idx")
      .using("hnsw", table.embedding.op("vector_cosine_ops"))
      .where(sql`${table.status} = 'active'`),
    unique("ai_memory_scope_key_memory_key_unique").on(
      table.scopeKey,
      table.key
    ),
  ]
);

// Retained for an expand/contract deployment. Plain-text memory does not use this table.
export const aiMemoryIndexJob = pgTable(
  "aiMemoryIndexJob",
  {
    attemptCount: integer("attemptCount").notNull().default(0),
    availableAt: timestamp("availableAt").notNull(),
    completedAt: timestamp("completedAt"),
    createdAt: timestamp("createdAt").notNull(),
    id: text("id").primaryKey(),
    lastError: text("lastError"),
    memoryId: text("memoryId").notNull(),
    operation: text("operation").$type<AiMemoryIndexJobOperation>().notNull(),
    processingAt: timestamp("processingAt"),
    status: text("status").$type<AiMemoryIndexJobStatus>().notNull(),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    check(
      "ai_memory_index_job_operation_check",
      sql`${table.operation} in ('delete', 'upsert')`
    ),
    check(
      "ai_memory_index_job_status_check",
      sql`${table.status} in ('completed', 'failed', 'pending', 'processing')`
    ),
    check(
      "ai_memory_index_job_attempt_count_check",
      sql`${table.attemptCount} >= 0`
    ),
    index("ai_memory_index_job_status_available_idx").on(
      table.status,
      table.availableAt
    ),
    unique("ai_memory_index_job_memory_unique").on(table.memoryId),
  ]
);

export const aiMemoryChangeSet = pgTable(
  "aiMemoryChangeSet",
  {
    changes: jsonb("changes").$type<AiMemoryChange[]>().notNull().default([]),
    createdAt: timestamp("createdAt").notNull(),
    error: text("error"),
    id: text("id").primaryKey(),
    mailboxId: text("mailboxId").references(() => mailbox.id, {
      onDelete: "cascade",
    }),
    request: text("request"),
    source: text("source").$type<AiMemoryChangeSetSource>().notNull(),
    sourceEventId: text("sourceEventId").references(
      () => userAiContextEvent.id,
      {
        onDelete: "set null",
      }
    ),
    status: text("status").$type<AiMemoryChangeSetStatus>().notNull(),
    summary: text("summary").notNull(),
    undoOfId: text("undoOfId").references(
      (): AnyPgColumn => aiMemoryChangeSet.id,
      {
        onDelete: "cascade",
      }
    ),
    updatedAt: timestamp("updatedAt").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    check(
      "ai_memory_change_set_source_check",
      sql`${table.source} in ('chat', 'feedback', 'migration', 'settings', 'system')`
    ),
    check(
      "ai_memory_change_set_status_check",
      sql`${table.status} in ('applied', 'failed', 'no_change')`
    ),
    check(
      "ai_memory_change_set_request_length_check",
      sql`char_length(${table.request}) <= 2000`
    ),
    check(
      "ai_memory_change_set_summary_length_check",
      sql`char_length(${table.summary}) <= 500`
    ),
    index("ai_memory_change_set_user_created_idx").on(
      table.userId,
      table.createdAt
    ),
    index("ai_memory_change_set_mailbox_created_idx").on(
      table.mailboxId,
      table.createdAt
    ),
    uniqueIndex("ai_memory_change_set_undo_of_unique").on(table.undoOfId),
    unique("ai_memory_change_set_source_event_unique").on(table.sourceEventId),
  ]
);

export const aiMemoryScopeConfig = pgTable(
  "aiMemoryScopeConfig",
  {
    activeLearningEnabled: boolean("activeLearningEnabled")
      .notNull()
      .default(false),
    createdAt: timestamp("createdAt").notNull(),
    id: text("id").primaryKey(),
    learningPrompt: text("learningPrompt").notNull().default(""),
    mailboxId: text("mailboxId").references(() => mailbox.id, {
      onDelete: "cascade",
    }),
    revision: integer("revision").notNull().default(1),
    scope: text("scope").$type<AiMemoryScope>().notNull(),
    scopeKey: text("scopeKey").notNull(),
    updatedAt: timestamp("updatedAt").notNull(),
    userId: text("userId").references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    check(
      "ai_memory_scope_config_scope_check",
      sql`${table.scope} in ('mailbox', 'user')`
    ),
    check(
      "ai_memory_scope_config_owner_check",
      sql`(
        (${table.scope} = 'user' and ${table.userId} is not null and ${table.mailboxId} is null)
        or
        (${table.scope} = 'mailbox' and ${table.userId} is null and ${table.mailboxId} is not null)
      )`
    ),
    check(
      "ai_memory_scope_config_learning_prompt_length_check",
      sql`char_length(${table.learningPrompt}) <= 6000`
    ),
    unique("ai_memory_scope_config_scope_key_unique").on(table.scopeKey),
  ]
);

export const aiMemoryMailboxState = pgTable(
  "aiMemoryMailboxState",
  {
    createdAt: timestamp("createdAt").notNull(),
    lastError: text("lastError"),
    mailboxId: text("mailboxId")
      .primaryKey()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    processingAt: timestamp("processingAt"),
    receivedComplete: boolean("receivedComplete").notNull().default(false),
    receivedCount: integer("receivedCount").notNull().default(0),
    receivedCursor: text("receivedCursor"),
    sentComplete: boolean("sentComplete").notNull().default(false),
    sentCount: integer("sentCount").notNull().default(0),
    sentCursor: text("sentCursor"),
    status: text("status")
      .$type<"pending" | "processing" | "completed" | "failed">()
      .notNull()
      .default("pending"),
    updatedAt: timestamp("updatedAt").notNull(),
    userId: text("userId").references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    check(
      "ai_memory_mailbox_state_status_check",
      sql`${table.status} in ('pending', 'processing', 'completed', 'failed')`
    ),
    check(
      "ai_memory_mailbox_state_count_check",
      sql`${table.receivedCount} >= 0 and ${table.sentCount} >= 0`
    ),
    index("ai_memory_mailbox_state_automation_due_idx")
      .on(
        sql`(case ${table.status}
        when 'pending' then ${table.updatedAt}
        when 'processing' then ${table.processingAt} + 300000 * interval '1 millisecond'
        else ${table.updatedAt} + 300000 * interval '1 millisecond'
      end)`,
        table.mailboxId
      )
      .where(
        sql`${table.status} in ('pending', 'processing', 'failed') and ${table.userId} is not null`
      ),
    index("ai_memory_mailbox_state_status_updated_idx").on(
      table.status,
      table.updatedAt
    ),
  ]
);

export const dailyBriefSettings = pgTable(
  "dailyBriefSettings",
  {
    cadence: text("cadence").$type<"daily" | "weekly">(),
    createdAt: timestamp("createdAt").notNull(),
    editionId: text("editionId"),
    enabled: boolean("enabled").notNull().default(false),
    generationDay: text("generationDay"),
    generationsToday: integer("generationsToday").notNull().default(0),
    id: text("id").primaryKey(),
    lastAttemptAt: timestamp("lastAttemptAt"),
    lastError: text("lastError"),
    lastUsedAt: timestamp("lastUsedAt"),
    leaseExpiresAt: timestamp("leaseExpiresAt"),
    leaseToken: text("leaseToken"),
    localTime: text("localTime").notNull().default("06:00"),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    nextRunAt: timestamp("nextRunAt"),
    revision: integer("revision").notNull().default(0),
    scheduleEnabled: boolean("scheduleEnabled").notNull().default(false),
    timeZone: text("timeZone").notNull().default("UTC"),
    updatedAt: timestamp("updatedAt").notNull(),
    urgentGenerationsToday: integer("urgentGenerationsToday"),
    urgentPending: boolean("urgentPending").notNull().default(false),
    urgentRevision: integer("urgentRevision"),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    weekday: integer("weekday"),
  },
  (table) => [
    unique("daily_brief_settings_mailbox_user_unique").on(
      table.mailboxId,
      table.userId
    ),
    index("daily_brief_settings_due_idx").on(
      table.enabled,
      table.scheduleEnabled,
      table.nextRunAt
    ),
  ]
);

export const dailyBriefEdition = pgTable(
  "dailyBriefEdition",
  {
    generatedAt: timestamp("generatedAt").notNull(),
    id: text("id").primaryKey(),
    items: jsonb("items").$type<DailyBriefItem[]>().notNull(),
    localDate: text("localDate").notNull(),
    seenUrgentMessageIds: jsonb("seenUrgentMessageIds").$type<string[]>(),
    settingsId: text("settingsId")
      .notNull()
      .references(() => dailyBriefSettings.id, { onDelete: "cascade" }),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [index("daily_brief_edition_settings_idx").on(table.settingsId)]
);

export const dailyBriefFeedback = pgTable(
  "dailyBriefFeedback",
  {
    action: text("action")
      .$type<"not_important" | "dismiss" | "defer">()
      .notNull(),
    createdAt: timestamp("createdAt").notNull(),
    deferUntil: timestamp("deferUntil"),
    id: text("id").primaryKey(),
    itemId: text("itemId").notNull(),
    preference: text("preference"),
    settingsId: text("settingsId")
      .notNull()
      .references(() => dailyBriefSettings.id, { onDelete: "cascade" }),
    sourceMessageIds: jsonb("sourceMessageIds").$type<string[]>().notNull(),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    unique("daily_brief_feedback_settings_item_unique").on(
      table.settingsId,
      table.itemId
    ),
    index("daily_brief_feedback_settings_updated_idx").on(
      table.settingsId,
      table.updatedAt
    ),
    check(
      "daily_brief_feedback_action_check",
      sql`${table.action} in ('not_important', 'dismiss', 'defer')`
    ),
  ]
);

export const gmailCredential = pgTable(
  "gmailCredential",
  {
    accessTokenExpiresAt: timestamp("accessTokenExpiresAt"),
    createdAt: timestamp("createdAt").notNull(),
    encryptedAccessToken: text("encryptedAccessToken"),
    encryptedRefreshToken: text("encryptedRefreshToken"),
    googleSubject: text("googleSubject").notNull(),
    mailboxId: text("mailboxId")
      .primaryKey()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    scopes: text("scopes").notNull(),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    unique("gmail_credential_google_subject_unique").on(table.googleSubject),
  ]
);

export const teamEnvironment = pgTable(
  "teamEnvironment",
  {
    holder: text("holder").$type<"production" | "staging">().notNull(),
    organizationId: text("organizationId")
      .primaryKey()
      .references(() => organization.id, { onDelete: "cascade" }),
    stagingOrganizationId: text("stagingOrganizationId").unique(),
  },
  (table) => [
    check(
      "team_environment_holder_check",
      sql`${table.holder} in ('production', 'staging')`
    ),
  ]
);

export const gmailLive = pgTable(
  "gmailLive",
  {
    epoch: integer("epoch").notNull().default(0),
    googleSubject: text("googleSubject").primaryKey(),
    holder: text("holder").$type<"production" | "staging">().notNull(),
    movedAt: timestamp("movedAt", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "gmail_live_holder_check",
      sql`${table.holder} in ('production', 'staging')`
    ),
    check("gmail_live_epoch_check", sql`${table.epoch} >= 0`),
  ]
);

export const gmailLivePermit = pgTable(
  "gmailLivePermit",
  {
    environment: text("environment")
      .$type<"production" | "staging">()
      .notNull(),
    epoch: integer("epoch").notNull(),
    expiresAt: timestamp("expiresAt", { withTimezone: true }).notNull(),
    googleSubject: text("googleSubject")
      .notNull()
      .references(() => gmailLive.googleSubject, { onDelete: "cascade" }),
    id: text("id").primaryKey(),
  },
  (table) => [
    check(
      "gmail_live_permit_environment_check",
      sql`${table.environment} in ('production', 'staging')`
    ),
    check("gmail_live_permit_epoch_check", sql`${table.epoch} >= 0`),
    index("gmail_live_permit_subject_expires_idx").on(
      table.googleSubject,
      table.expiresAt
    ),
  ]
);

export const personalGmailOwnership = pgTable(
  "personalGmailOwnership",
  {
    buildId: text("buildId"),
    epoch: integer("epoch").notNull().default(0),
    googleSubject: text("googleSubject").notNull().unique(),
    mailboxId: text("mailboxId")
      .primaryKey()
      .references(() => gmailCredential.mailboxId, { onDelete: "cascade" }),
    owner: text("owner")
      .$type<"production" | "staging">()
      .notNull()
      .default("production"),
    requestId: text("requestId"),
    reviewedAutomation: jsonb("reviewedAutomation").$type<{
      autoLabelEnabled: boolean;
      epoch: number;
      importantMailEnabled: boolean;
      labelRuleDigests: string[];
      verificationCodeExtraction: boolean;
    }>(),
    target: text("target").$type<"production" | "staging">(),
    targetBuildId: text("targetBuildId"),
    updatedAt: timestamp("updatedAt").notNull().defaultNow(),
  },
  (table) => [
    check(
      "personal_gmail_owner_check",
      sql`(${table.owner} = 'production' and ${table.buildId} is null) or (${table.owner} = 'staging' and ${table.buildId} is not null)`
    ),
    check(
      "personal_gmail_target_check",
      sql`(${table.target} is null and ${table.targetBuildId} is null) or (${table.target} is not null and ((${table.target} = 'production' and ${table.targetBuildId} is null) or (${table.target} = 'staging' and ${table.targetBuildId} is not null)))`
    ),
  ]
);

export const personalGmailAdmission = pgTable(
  "personalGmailAdmission",
  {
    epoch: integer("epoch").notNull(),
    id: text("id").primaryKey(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => personalGmailOwnership.mailboxId, {
        onDelete: "restrict",
      }),
    source: text("source")
      .$type<
        | "production"
        | "background"
        | "candidate"
        | `production:${string}`
        | `candidate:${string}`
      >()
      .notNull(),
    startedAt: timestamp("startedAt").notNull().defaultNow(),
  },
  (table) => [index("personal_gmail_admission_mailbox_idx").on(table.mailboxId)]
);

// A reviewed outcome never changes the original receipt or authorizes a retry.
export const personalGmailReconciliation = pgTable(
  "personalGmailReconciliation",
  {
    kind: text("kind")
      .$type<"action" | "compose" | "command" | "placement">()
      .notNull(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => gmailCredential.mailboxId, { onDelete: "cascade" }),
    operationId: text("operationId").notNull(),
    outcome: text("outcome")
      .$type<"applied" | "not-applied" | "unknown">()
      .notNull(),
    receiptUpdatedAt: timestamp("receiptUpdatedAt").notNull(),
    reviewedAt: timestamp("reviewedAt", { withTimezone: true })
      .notNull()
      .defaultNow(),
    workflowRunId: text("workflowRunId").notNull(),
  },
  (table) => [
    primaryKey({
      columns: [
        table.mailboxId,
        table.kind,
        table.operationId,
        table.receiptUpdatedAt,
      ],
    }),
    check(
      "personal_gmail_reconciliation_outcome",
      sql`${table.outcome} in ('applied', 'not-applied') or (${table.outcome} = 'unknown' and ${table.kind} in ('command', 'placement'))`
    ),
  ]
);

export const connectorCredential = pgTable(
  "connectorCredential",
  {
    accessTokenExpiresAt: timestamp("accessTokenExpiresAt"),
    accountEmail: text("accountEmail"),
    createdAt: timestamp("createdAt").notNull(),
    displayName: text("displayName"),
    encryptedAccessToken: text("encryptedAccessToken"),
    encryptedRefreshToken: text("encryptedRefreshToken"),
    id: text("id").primaryKey(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    provider: text("provider").$type<ConnectorProvider>().notNull(),
    providerAccountId: text("providerAccountId").notNull(),
    providerWorkspaceId: text("providerWorkspaceId"),
    providerWorkspaceName: text("providerWorkspaceName"),
    scopes: text("scopes").notNull(),
    status: text("status")
      .$type<ConnectorConnectionStatus>()
      .notNull()
      .default("connected"),
    updatedAt: timestamp("updatedAt").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    check(
      "connector_credential_provider_check",
      sql`${table.provider} in ('google_calendar', 'linear', 'notion', 'todoist', 'clickup', 'microsoft_calendar', 'microsoft_onedrive')`
    ),
    check(
      "connector_credential_status_check",
      sql`${table.status} in ('connected', 'needs_reconnect')`
    ),
    index("connector_credential_user_id_idx").on(table.userId),
    index("connector_credential_user_provider_idx").on(
      table.userId,
      table.provider
    ),
    unique("connector_credential_user_provider_account_unique").on(
      table.userId,
      table.provider,
      table.providerAccountId
    ),
  ]
);

export const gmailLabel = pgTable(
  "gmailLabel",
  {
    autoLabel: jsonb("autoLabel").$type<AutoLabelSettings>(),
    color: text("color").notNull().default("gray"),
    createdAt: timestamp("createdAt").notNull(),
    description: text("description"),
    inclusionCriteria: text("inclusionCriteria"),
    labelId: text("labelId").notNull(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    index("gmail_label_mailbox_id_idx").on(table.mailboxId),
    unique("gmail_label_mailbox_id_label_id_unique").on(
      table.mailboxId,
      table.labelId
    ),
  ]
);

export const gmailSchedulerEnrollment = pgTable("gmailSchedulerEnrollment", {
  afterMailboxId: text("afterMailboxId"),
  completedAt: timestamp("completedAt"),
  key: text("key").primaryKey(),
});

export const gmailWatchState = pgTable(
  "gmailWatchState",
  {
    createdAt: timestamp("createdAt").notNull(),
    historyId: text("historyId"),
    historyPageToken: text("historyPageToken"),
    lastError: text("lastError"),
    lastErrorAt: timestamp("lastErrorAt"),
    lastNotificationAt: timestamp("lastNotificationAt"),
    lastProcessedAt: timestamp("lastProcessedAt"),
    lastReconciledAt: timestamp("lastReconciledAt"),
    liveAfterHistoryId: text("liveAfterHistoryId"),
    liveEpoch: integer("liveEpoch"),
    liveSince: timestamp("liveSince", { withTimezone: true }),
    mailboxId: text("mailboxId")
      .primaryKey()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    ownerActiveAt: timestamp("ownerActiveAt"),
    processingLeaseExpiresAt: timestamp("processingLeaseExpiresAt"),
    processingLeaseId: text("processingLeaseId"),
    processingWorkLeaseId: text("processingWorkLeaseId"),
    providerRetryAt: timestamp("providerRetryAt"),
    recoveryAfter: timestamp("recoveryAfter"),
    recoveryBefore: timestamp("recoveryBefore"),
    recoveryPageToken: text("recoveryPageToken"),
    schedulerRepairAt: timestamp("schedulerRepairAt"),
    syncPausedAt: timestamp("syncPausedAt"),
    updatedAt: timestamp("updatedAt").notNull(),
    watchExpirationAt: timestamp("watchExpirationAt"),
    watchRenewedAt: timestamp("watchRenewedAt"),
    watchRetryAt: timestamp("watchRetryAt"),
  },
  (table) => [
    index("gmail_watch_state_scheduler_repair_at_idx").on(
      sql`coalesce(${table.schedulerRepairAt}, '-infinity'::timestamp)`,
      table.mailboxId
    ),
    index("gmail_watch_state_watch_expiration_at_idx").on(
      table.watchExpirationAt
    ),
    index("gmail_watch_state_processing_lease_expires_at_idx").on(
      table.processingLeaseExpiresAt
    ),
  ]
);

export const mailboxSenderRule = pgTable(
  "gmailSenderRule",
  {
    action: text("action").$type<"spam" | "trash">().notNull(),
    createdAt: timestamp("createdAt").notNull(),
    id: text("id").primaryKey(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    ownerUserId: text("ownerUserId").references(() => user.id, {
      onDelete: "cascade",
    }),
    sender: text("sender").notNull(),
  },
  (table) => [
    unique("gmail_sender_rule_mailbox_sender_unique").on(
      table.mailboxId,
      table.sender
    ),
    check(
      "gmail_sender_rule_action_check",
      sql`${table.action} in ('spam', 'trash')`
    ),
  ]
);

export const gmailMessageWork = pgTable(
  "gmailMessageWork",
  {
    actionsCompletedAt: timestamp("actionsCompletedAt"),
    attempts: integer("attempts").notNull().default(0),
    completedAt: timestamp("completedAt"),
    createdAt: timestamp("createdAt").notNull(),
    dueAt: timestamp("dueAt").notNull(),
    gmailMessageId: text("gmailMessageId").notNull(),
    id: text("id").primaryKey(),
    lastError: text("lastError"),
    leaseToken: text("leaseToken"),
    leaseUntil: timestamp("leaseUntil"),
    liveArrival: boolean("liveArrival"),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    newMailProcessedAt: timestamp("newMailProcessedAt"),
    notificationReceivedAt: timestamp("notificationReceivedAt"),
    position: integer("position").notNull().default(0),
    priorityAt: timestamp("priorityAt").notNull(),
    senderRuleAppliedAt: timestamp("senderRuleAppliedAt"),
    source: text("source").$type<"fresh" | "catchup">().notNull(),
    triggerActions: boolean("triggerActions").notNull().default(false),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    unique("gmail_message_work_mailbox_message_unique").on(
      table.mailboxId,
      table.gmailMessageId
    ),
    index("gmail_message_work_pending_mailbox_idx")
      .on(table.mailboxId, table.source, table.dueAt, table.priorityAt)
      .where(
        sql`${table.completedAt} is null or ${table.lastError} is not null or (${table.triggerActions} is true and ${table.actionsCompletedAt} is null)`
      ),
    index("gmail_message_work_finished_mailbox_idx")
      .on(table.mailboxId, table.updatedAt)
      .where(
        sql`${table.completedAt} is not null and ${table.lastError} is null and (${table.triggerActions} is false or ${table.actionsCompletedAt} is not null)`
      ),
    index("gmail_message_work_finished_idx")
      .on(table.updatedAt)
      .where(
        sql`${table.completedAt} is not null and ${table.lastError} is null and (${table.triggerActions} is false or ${table.actionsCompletedAt} is not null)`
      ),
    index("gmail_message_work_ready_idx").on(
      table.source,
      table.dueAt,
      table.priorityAt
    ),
    index("gmail_message_work_mailbox_lease_idx").on(
      table.mailboxId,
      table.leaseUntil
    ),
    check(
      "gmail_message_work_source_check",
      sql`${table.source} in ('fresh', 'catchup')`
    ),
  ]
);

export const gmailCaptureState = pgTable(
  "gmailCaptureState",
  {
    bootstrapCompletedAt: timestamp("bootstrapCompletedAt"),
    bootstrapMessageIds: jsonb("bootstrapMessageIds").$type<string[]>(),
    bootstrapOffset: integer("bootstrapOffset").notNull().default(0),
    coverageGapAt: timestamp("coverageGapAt"),
    createdAt: timestamp("createdAt").notNull(),
    historyChangeOffset: integer("historyChangeOffset").notNull().default(0),
    historyId: text("historyId"),
    historyPageToken: text("historyPageToken"),
    lastCapturedAt: timestamp("lastCapturedAt"),
    lastErrorAt: timestamp("lastErrorAt"),
    leaseExpiresAt: timestamp("leaseExpiresAt"),
    leaseId: text("leaseId"),
    mailboxId: text("mailboxId")
      .primaryKey()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    pendingHistoryPage:
      jsonb("pendingHistoryPage").$type<MailCaptureHistoryPage>(),
    pendingRecoveryPage: jsonb(
      "pendingRecoveryPage"
    ).$type<MailCaptureIdPage>(),
    phase: text("phase")
      .$type<"pending" | "bootstrap" | "history" | "recovery" | "reconcile">()
      .notNull()
      .default("pending"),
    reconcileAfterMessageId: text("reconcileAfterMessageId"),
    recoveryAfter: timestamp("recoveryAfter"),
    recoveryBefore: timestamp("recoveryBefore"),
    recoveryOffset: integer("recoveryOffset").notNull().default(0),
    recoveryPageToken: text("recoveryPageToken"),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    check(
      "gmail_capture_state_phase_check",
      sql`${table.phase} in ('pending', 'bootstrap', 'history', 'recovery', 'reconcile')`
    ),
    check(
      "gmail_capture_state_history_check",
      sql`${table.historyId} is null or ${table.historyId} ~ '^[0-9]+$'`
    ),
    index("gmail_capture_state_progress_idx").on(
      table.phase,
      table.lastCapturedAt
    ),
  ]
);

type GmailCapturedBodyObject = {
  bucket: string;
  htmlDigest: string | null;
  key: string;
  keyVersion: string;
  revision: string;
};

const tsvector = customType<{ data: string }>({
  dataType: () => "tsvector",
});

export const gmailCapturedMessage = pgTable(
  "gmailCapturedMessage",
  {
    analysis: jsonb("analysis").$type<MailMessageAnalysis>(),
    bodyBackfillAfter: timestamp("bodyBackfillAfter"),
    bodyObject: jsonb("bodyObject").$type<GmailCapturedBodyObject>(),
    bodySearchDocument: tsvector("bodySearchDocument").array(),
    bodySearchText: text("bodySearchText"),
    capturedAt: timestamp("capturedAt").notNull(),
    deletedAt: timestamp("deletedAt"),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    messageId: text("messageId").notNull(),
    providerRevision: text("providerRevision").notNull(),
    snapshot: jsonb("snapshot").$type<
      Omit<CapturedMailSnapshot, "bodyHtml" | "bodyText"> &
        Partial<Pick<CapturedMailSnapshot, "bodyHtml" | "bodyText">>
    >(),
    source: text("source")
      .$type<"bootstrap" | "history" | "on_demand" | "recovery" | "search">()
      .notNull(),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.mailboxId, table.messageId] }),
    check(
      "gmail_captured_message_revision_check",
      sql`${table.providerRevision} ~ '^[0-9]+$'`
    ),
    check(
      "gmail_captured_message_content_check",
      sql`(${table.deletedAt} is null and ${table.snapshot} is not null and ${table.analysis} is not null) or (${table.deletedAt} is not null and ${table.snapshot} is null and ${table.analysis} is null)`
    ),
    index("gmail_captured_message_mailbox_captured_idx").on(
      table.mailboxId,
      table.capturedAt
    ),
    index("gmail_captured_message_live_thread_idx")
      .on(table.mailboxId, sql`(${table.snapshot}->>'threadId')`)
      .where(sql`${table.deletedAt} is null`),
    index("gmail_captured_message_pending_body_idx")
      .on(
        sql`(coalesce(${table.bodyBackfillAfter}, '-infinity'::timestamp))`,
        table.mailboxId,
        table.messageId
      )
      .where(
        sql`${table.deletedAt} is null and ${table.bodyObject} is null and ${table.snapshot} is not null`
      ),
    index("gmail_captured_message_body_text_idx")
      .using(
        "gin",
        sql`(coalesce(coalesce(${table.bodySearchText}, ${table.snapshot}->>'bodyText'), '')) gin_trgm_ops`
      )
      .where(sql`${table.deletedAt} is null`),
    index("gmail_captured_message_body_search_idx")
      .using(
        "gin",
        sql`(coalesce(case when ${table.bodySearchDocument} is null then gmail_capture_search_full(${table.snapshot}) else (${table.bodySearchDocument})[1] end, ''::tsvector))`
      )
      .where(sql`${table.deletedAt} is null`),
  ]
);

export const mailMessageImportance = pgTable(
  "mailMessageImportance",
  {
    aiImportant: boolean("aiImportant"),
    attemptCount: integer("attemptCount").notNull().default(0),
    classifierVersion: text("classifierVersion").notNull(),
    contentHash: text("contentHash").notNull(),
    createdAt: timestamp("createdAt").notNull(),
    lastError: text("lastError"),
    leaseExpiresAt: timestamp("leaseExpiresAt"),
    leaseId: text("leaseId"),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    manualActorUserId: text("manualActorUserId").references(() => user.id, {
      onDelete: "set null",
    }),
    manualImportant: boolean("manualImportant"),
    manualUpdatedAt: timestamp("manualUpdatedAt"),
    messageId: text("messageId").notNull(),
    nextAttemptAt: timestamp("nextAttemptAt").notNull(),
    receivedAt: timestamp("receivedAt").notNull(),
    state: text("state")
      .$type<
        | "pending"
        | "processing"
        | "completed"
        | "paused"
        | "error"
        | "cancelled"
      >()
      .notNull()
      .default("pending"),
    threadId: text("threadId").notNull(),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.mailboxId, table.messageId] }),
    index("mail_importance_due_idx").on(table.state, table.nextAttemptAt),
    index("mail_importance_automation_due_idx")
      .on(
        sql`greatest(${table.nextAttemptAt}, ${table.leaseExpiresAt})`,
        table.mailboxId
      )
      .where(
        sql`${table.state} in ('pending', 'processing', 'paused', 'error')`
      ),
    index("mail_importance_thread_idx").on(table.mailboxId, table.threadId),
  ]
);

export const mailImportanceAttempt = pgTable(
  "mailImportanceAttempt",
  {
    completedAt: timestamp("completedAt"),
    createdAt: timestamp("createdAt").notNull(),
    id: text("id").primaryKey(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    messageId: text("messageId").notNull(),
    model: text("model").notNull(),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    usage: jsonb("usage").$type<{
      promptTokens: number;
      completionTokens: number;
      cachedTokens: number;
      cacheWriteTokens: number;
      costUsd?: number;
    }>(),
    usageReportAttemptedAt: timestamp("usageReportAttemptedAt"),
    usageReportedAt: timestamp("usageReportedAt"),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("mail_importance_attempt_unreported_idx").on(table.usageReportedAt),
    index("mail_importance_attempt_organization_created_idx").on(
      table.organizationId,
      table.createdAt
    ),
  ]
);

export const gmailAutoLabelSettings = pgTable("gmailAutoLabelSettings", {
  createdAt: timestamp("createdAt").notNull(),
  enabled: boolean("enabled").notNull().default(false),
  mailboxId: text("mailboxId")
    .primaryKey()
    .references(() => mailbox.id, { onDelete: "cascade" }),
  updatedAt: timestamp("updatedAt").notNull(),
});

export const gmailAutoLabelEvent = pgTable(
  "gmailAutoLabelEvent",
  {
    appliedAt: timestamp("appliedAt"),
    attemptCount: integer("attemptCount").notNull().default(0),
    cacheWriteTokens: integer("cacheWriteTokens"),
    cachedTokens: integer("cachedTokens"),
    completionTokens: integer("completionTokens"),
    costUsd: doublePrecision("costUsd"),
    createdAt: timestamp("createdAt").notNull(),
    gmailMessageId: text("gmailMessageId").notNull(),
    id: text("id").primaryKey(),
    labelIds: jsonb("labelIds").$type<string[]>(),
    lastError: text("lastError"),
    mailHistoryRunId: text("mailHistoryRunId"),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    model: text("model"),
    nextAttemptAt: timestamp("nextAttemptAt"),
    promptTokens: integer("promptTokens"),
    suggestedLabelIds: jsonb("suggestedLabelIds").$type<string[]>(),
    updatedAt: timestamp("updatedAt").notNull(),
    usageReportedAt: timestamp("usageReportedAt"),
  },
  (table) => [
    index("gmail_auto_label_event_mailbox_created_at_idx").on(
      table.mailboxId,
      table.createdAt
    ),
    index("gmail_auto_label_event_mailbox_retry_idx").on(
      table.mailboxId,
      table.appliedAt,
      table.nextAttemptAt
    ),
    unique("gmail_auto_label_event_mailbox_message_unique").on(
      table.mailboxId,
      table.gmailMessageId
    ),
  ]
);

export const mailboxLabelOrganization = pgTable("mailboxLabelOrganization", {
  gmailCatalogRevision: text("gmailCatalogRevision"),
  mailboxId: text("mailboxId")
    .primaryKey()
    .references(() => mailbox.id, { onDelete: "cascade" }),
  organization: jsonb("organization").$type<LabelOrganization>().notNull(),
});

export const gmailUsefulDetailSettings = pgTable("gmailUsefulDetailSettings", {
  createdAt: timestamp("createdAt").notNull(),
  enabled: boolean("enabled").notNull().default(false),
  mailboxId: text("mailboxId")
    .primaryKey()
    .references(() => mailbox.id, { onDelete: "cascade" }),
  updatedAt: timestamp("updatedAt").notNull(),
});

export const mailboxVerificationCode = pgTable(
  "mailboxVerificationCode",
  {
    attemptCount: integer("attemptCount"),
    cacheWriteTokens: integer("cacheWriteTokens"),
    cachedTokens: integer("cachedTokens"),
    completionTokens: integer("completionTokens"),
    costUsd: doublePrecision("costUsd"),
    createdAt: timestamp("createdAt").notNull(),
    encryptedCode: text("encryptedCode"),
    expiresAt: timestamp("expiresAt"),
    id: text("id").primaryKey(),
    leaseToken: text("leaseToken"),
    leaseUntil: timestamp("leaseUntil"),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    messageId: text("messageId").notNull(),
    model: text("model"),
    nextAttemptAt: timestamp("nextAttemptAt"),
    processedAt: timestamp("processedAt"),
    promptTokens: integer("promptTokens"),
    receivedAt: timestamp("receivedAt"),
    service: text("service"),
    threadId: text("threadId"),
    updatedAt: timestamp("updatedAt").notNull(),
    usageReportedAt: timestamp("usageReportedAt"),
  },
  (table) => [
    check(
      "mailbox_verification_code_payload_check",
      sql`${table.encryptedCode} is null or (${table.expiresAt} is not null and ${table.threadId} is not null)`
    ),
    index("mailbox_verification_code_mailbox_thread_idx").on(
      table.mailboxId,
      table.threadId,
      table.expiresAt
    ),
    index("mailbox_verification_code_expires_at_idx").on(table.expiresAt),
    index("mailbox_verification_code_created_at_idx").on(table.createdAt),
    index("mailbox_verification_code_mailbox_retry_idx").on(
      table.mailboxId,
      table.processedAt,
      table.nextAttemptAt
    ),
    unique("mailbox_verification_code_mailbox_message_unique").on(
      table.mailboxId,
      table.messageId
    ),
  ]
);

export const gmailUsefulDetailEvent = pgTable(
  "gmailUsefulDetailEvent",
  {
    attemptCount: integer("attemptCount").notNull().default(0),
    cacheWriteTokens: integer("cacheWriteTokens"),
    cachedTokens: integer("cachedTokens"),
    completionTokens: integer("completionTokens"),
    costUsd: doublePrecision("costUsd"),
    createdAt: timestamp("createdAt").notNull(),
    gmailMessageId: text("gmailMessageId").notNull(),
    id: text("id").primaryKey(),
    lastError: text("lastError"),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    model: text("model"),
    nextAttemptAt: timestamp("nextAttemptAt"),
    processedAt: timestamp("processedAt"),
    promptTokens: integer("promptTokens"),
    updatedAt: timestamp("updatedAt").notNull(),
    usageReportedAt: timestamp("usageReportedAt"),
  },
  (table) => [
    index("gmail_useful_detail_event_mailbox_created_at_idx").on(
      table.mailboxId,
      table.createdAt
    ),
    index("gmail_useful_detail_event_mailbox_retry_idx").on(
      table.mailboxId,
      table.processedAt,
      table.nextAttemptAt
    ),
    unique("gmail_useful_detail_event_mailbox_message_unique").on(
      table.mailboxId,
      table.gmailMessageId
    ),
  ]
);

export const gmailUsefulDetail = pgTable(
  "gmailUsefulDetail",
  {
    carrier: text("carrier"),
    createdAt: timestamp("createdAt").notNull(),
    dedupeKey: text("dedupeKey").notNull(),
    deliveryStatus: text("deliveryStatus").$type<GmailDeliveryStatus>(),
    dismissedAt: timestamp("dismissedAt"),
    encryptedCode: text("encryptedCode"),
    eventAt: timestamp("eventAt"),
    expectedAt: timestamp("expectedAt"),
    expiresAt: timestamp("expiresAt").notNull(),
    gmailMessageId: text("gmailMessageId").notNull(),
    gmailThreadId: text("gmailThreadId"),
    id: text("id").primaryKey(),
    kind: text("kind").$type<GmailUsefulDetailKind>().notNull(),
    location: text("location"),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    receivedAt: timestamp("receivedAt").notNull(),
    reference: text("reference"),
    relevanceSource: text("relevanceSource")
      .$type<GmailUsefulDetailRelevanceSource>()
      .notNull(),
    relevantFrom: timestamp("relevantFrom").notNull(),
    source: text("source"),
    summary: text("summary"),
    title: text("title").notNull(),
    trackingNumber: text("trackingNumber"),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    check(
      "gmail_useful_detail_kind_check",
      sql`${table.kind} in ('application', 'appointment', 'bill', 'delivery', 'document_expiry', 'reservation', 'return', 'security_alert', 'task', 'travel', 'verification_code')`
    ),
    check(
      "gmail_useful_detail_relevance_source_check",
      sql`${table.relevanceSource} in ('explicit', 'inferred')`
    ),
    check(
      "gmail_useful_detail_delivery_status_check",
      sql`${table.deliveryStatus} is null or ${table.deliveryStatus} in ('delayed', 'delivered', 'in_transit', 'ordered', 'out_for_delivery', 'ready_for_pickup', 'shipped', 'unknown')`
    ),
    check(
      "gmail_useful_detail_payload_check",
      sql`(
        (${table.kind} = 'verification_code' and ${table.encryptedCode} is not null and ${table.deliveryStatus} is null)
        or
        (${table.kind} = 'delivery' and ${table.encryptedCode} is null and ${table.deliveryStatus} is not null)
        or
        (${table.kind} not in ('delivery', 'verification_code') and ${table.encryptedCode} is null and ${table.deliveryStatus} is null)
      )`
    ),
    index("gmail_useful_detail_mailbox_active_idx").on(
      table.mailboxId,
      table.dismissedAt,
      table.expiresAt
    ),
    unique("gmail_useful_detail_mailbox_kind_dedupe_unique").on(
      table.mailboxId,
      table.kind,
      table.dedupeKey
    ),
  ]
);

export const gmailUsefulDetailFeedback = pgTable(
  "gmailUsefulDetailFeedback",
  {
    createdAt: timestamp("createdAt").notNull(),
    detailId: text("detailId").notNull(),
    id: text("id").primaryKey(),
    kind: text("kind").$type<GmailUsefulDetailKind>().notNull(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    signal: text("signal").$type<GmailUsefulDetailFeedbackSignal>().notNull(),
    source: text("source"),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    check(
      "gmail_useful_detail_feedback_signal_check",
      sql`${table.signal} in ('not_useful', 'useful')`
    ),
    index("gmail_useful_detail_feedback_profile_idx").on(
      table.mailboxId,
      table.source,
      table.kind,
      table.signal
    ),
    unique("gmail_useful_detail_feedback_mailbox_detail_unique").on(
      table.mailboxId,
      table.detailId
    ),
  ]
);

export const mailPlacementOperation = pgTable(
  "mailPlacementOperation",
  {
    actorUserId: text("actorUserId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    code: text("code"),
    createdAt: timestamp("createdAt", { withTimezone: true }).notNull(),
    id: text("id").primaryKey(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    message: text("message"),
    messageIds: jsonb("messageIds").$type<string[]>().notNull(),
    placement: text("placement").$type<"done" | "inbox">().notNull(),
    requestHash: text("requestHash").notNull(),
    requestId: text("requestId").notNull(),
    requestedMessageIds: jsonb("requestedMessageIds")
      .$type<string[]>()
      .notNull(),
    sequence: bigserial("sequence", { mode: "number" }).notNull().unique(),
    status: text("status")
      .$type<
        | "pending"
        | "submitting"
        | "applied"
        | "failed"
        | "uncertain"
        | "superseded"
      >()
      .notNull(),
    threadId: text("threadId").notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).notNull(),
  },
  (table) => [
    unique("mail_placement_operation_request_unique").on(
      table.actorUserId,
      table.mailboxId,
      table.requestId,
      table.threadId
    ),
    index("mail_placement_operation_thread_sequence_idx").on(
      table.mailboxId,
      table.threadId,
      table.sequence
    ),
    check(
      "mail_placement_operation_placement_check",
      sql`${table.placement} in ('done', 'inbox')`
    ),
    check(
      "mail_placement_operation_status_check",
      sql`${table.status} in ('pending', 'submitting', 'applied', 'failed', 'uncertain', 'superseded')`
    ),
  ]
);

export const mailSnooze = pgTable(
  "mailSnooze",
  {
    actorUserId: text("actorUserId").references(() => user.id, {
      onDelete: "set null",
    }),
    attempts: integer("attempts").notNull().default(0),
    code: text("code"),
    createdAt: timestamp("createdAt", { withTimezone: true }).notNull(),
    hiddenMessageIds: jsonb("hiddenMessageIds").$type<string[]>().notNull(),
    hideOperationId: text("hideOperationId").references(
      () => mailPlacementOperation.id,
      { onDelete: "set null" }
    ),
    hideRequestId: text("hideRequestId").notNull(),
    id: text("id").primaryKey(),
    knownIncomingMessageIds: jsonb("knownIncomingMessageIds")
      .$type<string[]>()
      .notNull(),
    leaseToken: text("leaseToken"),
    leaseUntil: timestamp("leaseUntil", { withTimezone: true }),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    message: text("message"),
    nextWakeAt: timestamp("nextWakeAt", { withTimezone: true }),
    returnAt: timestamp("returnAt", { withTimezone: true }).notNull(),
    returnOperationId: text("returnOperationId").references(
      () => mailPlacementOperation.id,
      { onDelete: "set null" }
    ),
    returnRequestId: text("returnRequestId"),
    status: text("status")
      .$type<
        | "preparing"
        | "active"
        | "returning"
        | "returned"
        | "cancelled"
        | "superseded"
        | "suspended"
        | "failed"
        | "uncertain"
      >()
      .notNull(),
    threadId: text("threadId").notNull(),
    timeZone: text("timeZone").notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).notNull(),
    version: integer("version").notNull(),
  },
  (table) => [
    unique("mail_snooze_mailbox_thread_unique").on(
      table.mailboxId,
      table.threadId
    ),
    index("mail_snooze_next_wake_idx")
      .on(table.nextWakeAt)
      .where(sql`${table.nextWakeAt} is not null`),
    index("mail_snooze_mailbox_status_return_idx").on(
      table.mailboxId,
      table.status,
      table.returnAt,
      table.id
    ),
    check("mail_snooze_version_check", sql`${table.version} >= 0`),
    check("mail_snooze_attempts_check", sql`${table.attempts} >= 0`),
    check(
      "mail_snooze_lease_pair_check",
      sql`(${table.leaseToken} is null) = (${table.leaseUntil} is null)`
    ),
    check(
      "mail_snooze_status_check",
      sql`${table.status} in ('preparing', 'active', 'returning', 'returned', 'cancelled', 'superseded', 'suspended', 'failed', 'uncertain')`
    ),
  ]
);

export const mailSnoozeOperation = pgTable(
  "mailSnoozeOperation",
  {
    actorUserId: text("actorUserId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    code: text("code"),
    createdAt: timestamp("createdAt", { withTimezone: true }).notNull(),
    expectedVersion: integer("expectedVersion"),
    id: text("id").primaryKey(),
    kind: text("kind")
      .$type<"snooze" | "reschedule" | "cancel" | "return-now">()
      .notNull(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    message: text("message"),
    requestHash: text("requestHash").notNull(),
    requestId: text("requestId").notNull(),
    resultingVersion: integer("resultingVersion"),
    snoozeId: text("snoozeId").references(() => mailSnooze.id, {
      onDelete: "set null",
    }),
    status: text("status")
      .$type<"pending" | "applied" | "failed" | "uncertain" | "superseded">()
      .notNull(),
    threadId: text("threadId").notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).notNull(),
  },
  (table) => [
    unique("mail_snooze_operation_request_unique").on(
      table.actorUserId,
      table.mailboxId,
      table.requestId,
      table.threadId
    ),
    index("mail_snooze_operation_mailbox_idx").on(table.mailboxId),
    index("mail_snooze_operation_snooze_status_idx").on(
      table.snoozeId,
      table.status
    ),
    check(
      "mail_snooze_operation_expected_version_check",
      sql`${table.expectedVersion} is null or ${table.expectedVersion} >= 0`
    ),
    check(
      "mail_snooze_operation_resulting_version_check",
      sql`${table.resultingVersion} is null or ${table.resultingVersion} >= 0`
    ),
    check(
      "mail_snooze_operation_kind_check",
      sql`${table.kind} in ('snooze', 'reschedule', 'cancel', 'return-now')`
    ),
    check(
      "mail_snooze_operation_status_check",
      sql`${table.status} in ('pending', 'applied', 'failed', 'uncertain', 'superseded')`
    ),
  ]
);

export const mailboxAutomationSettings = pgTable("mailboxAutomationSettings", {
  autoLabelEnabled: boolean("autoLabelEnabled").notNull().default(false),
  autoLabelOverride: boolean("autoLabelOverride"),
  createdAt: timestamp("createdAt").notNull(),
  importantMailEnabled: boolean("importantMailEnabled"),
  mailboxId: text("mailboxId")
    .primaryKey()
    .references(() => mailbox.id, { onDelete: "cascade" }),
  updatedAt: timestamp("updatedAt").notNull(),
  usefulDetailsEnabled: boolean("usefulDetailsEnabled")
    .notNull()
    .default(false),
  verificationCodeExtraction: boolean("verificationCodeExtraction")
    .notNull()
    .default(false),
  verificationCodeExtractionOverride: boolean(
    "verificationCodeExtractionOverride"
  ),
});

export const mailboxAgentSetting = pgTable("mailboxAgentSetting", {
  activatedAt: timestamp("activatedAt"),
  activatedByUserId: text("activatedByUserId").references(() => user.id, {
    onDelete: "set null",
  }),
  activationVersion: integer("activationVersion").notNull().default(0),
  activeRevisionId: text("activeRevisionId"),
  createdAt: timestamp("createdAt").notNull(),
  draftRevisionId: text("draftRevisionId"),
  enabled: boolean("enabled").notNull().default(false),
  mailboxId: text("mailboxId")
    .primaryKey()
    .references(() => mailbox.id, { onDelete: "cascade" }),
  updatedAt: timestamp("updatedAt").notNull(),
  version: integer("version").notNull().default(0),
});

export const mailboxPersonalAgentSetting = pgTable(
  "mailboxPersonalAgentSetting",
  {
    activatedAt: timestamp("activatedAt"),
    activationVersion: integer("activationVersion").notNull().default(0),
    activeRevisionId: text("activeRevisionId"),
    createdAt: timestamp("createdAt").notNull(),
    draftRevisionId: text("draftRevisionId"),
    enabled: boolean("enabled").notNull().default(false),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    memberId: text("memberId").references(() => member.id, {
      onDelete: "cascade",
    }),
    updatedAt: timestamp("updatedAt").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    version: integer("version").notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.mailboxId, table.userId] }),
    index("mailbox_personal_agent_setting_member_idx").on(table.memberId),
    index("mailbox_personal_agent_setting_user_idx").on(table.userId),
  ]
);

export const mailboxAgentRevision = pgTable(
  "mailboxAgentRevision",
  {
    createdAt: timestamp("createdAt").notNull(),
    createdByUserId: text("createdByUserId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    id: text("id").primaryKey(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    manifest: jsonb("manifest").$type<unknown>().notNull(),
    manifestDigest: text("manifestDigest").notNull(),
    specification: jsonb("specification").$type<unknown>().notNull(),
    usage: jsonb("usage").$type<MailboxAgentUsage | null>(),
    usageReportedAt: timestamp("usageReportedAt"),
  },
  (table) => [index("mailbox_agent_revision_mailbox_idx").on(table.mailboxId)]
);

export const mailboxQuickAction = pgTable(
  "mailboxQuickAction",
  {
    activatedAt: timestamp("activatedAt").notNull(),
    activeRevisionId: text("activeRevisionId")
      .notNull()
      .references(() => mailboxAgentRevision.id, { onDelete: "cascade" }),
    createdAt: timestamp("createdAt").notNull(),
    enabled: boolean("enabled").notNull(),
    id: text("id").primaryKey(),
    instructionValidated: boolean("instructionValidated")
      .notNull()
      .default(true),
    instructionVersion: integer("instructionVersion").notNull().default(1),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    memberId: text("memberId").references(() => member.id, {
      onDelete: "cascade",
    }),
    semanticRestriction: text("semanticRestriction").notNull().default(""),
    title: text("title"),
    titleInstruction: text("titleInstruction"),
    titleLeaseUntil: timestamp("titleLeaseUntil"),
    titlePending: boolean("titlePending").notNull().default(true),
    updatedAt: timestamp("updatedAt").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    version: integer("version").notNull().default(1),
  },
  (table) => [
    index("mailbox_quick_action_owner_idx").on(table.mailboxId, table.userId),
    index("mailbox_quick_action_member_idx").on(table.memberId),
    index("mailbox_quick_action_revision_idx").on(table.activeRevisionId),
    index("mailbox_quick_action_user_idx").on(table.userId),
  ]
);

export type MailboxAgentRunStatus =
  | "queued"
  | "running"
  | "succeeded"
  | "skipped"
  | "needs_attention";
export type MailboxAgentUsage = {
  cacheWriteTokens: number;
  cachedTokens: number;
  completionTokens: number;
  costUsd?: number;
  promptTokens: number;
  model: string;
};
export const mailboxAgentRun = pgTable(
  "mailboxAgentRun",
  {
    actionId: text("actionId"),
    actorUserId: text("actorUserId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    attempts: integer("attempts").notNull().default(0),
    createdAt: timestamp("createdAt").notNull(),
    draftId: text("draftId"),
    errorMessage: text("errorMessage"),
    finishedAt: timestamp("finishedAt"),
    id: text("id").primaryKey(),
    invocationKey: text("invocationKey").notNull(),
    leaseExpiresAt: timestamp("leaseExpiresAt"),
    leaseToken: text("leaseToken"),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    messageId: text("messageId"),
    privateResult: boolean("privateResult").notNull().default(true),
    revisionId: text("revisionId")
      .notNull()
      .references(() => mailboxAgentRevision.id, { onDelete: "cascade" }),
    settingVersion: integer("settingVersion").notNull(),
    status: text("status")
      .$type<MailboxAgentRunStatus>()
      .notNull()
      .default("queued"),
    summary: text("summary"),
    threadId: text("threadId").notNull(),
    triggerKind: text("triggerKind")
      .$type<"mail_received" | "quick_received" | "manual">()
      .notNull(),
    updatedAt: timestamp("updatedAt").notNull(),
    usage: jsonb("usage").$type<MailboxAgentUsage[]>(),
    usageReportedAt: timestamp("usageReportedAt"),
  },
  (table) => [
    unique("mailbox_agent_run_invocation_unique").on(
      table.mailboxId,
      table.invocationKey
    ),
    uniqueIndex("mailbox_agent_run_received_actor_message_unique")
      .on(table.mailboxId, table.actorUserId, table.messageId)
      .where(sql`${table.triggerKind} = 'mail_received'`),
    index("mailbox_agent_run_action_created_idx").on(
      table.mailboxId,
      table.actorUserId,
      table.actionId,
      table.createdAt
    ),
    index("mailbox_agent_run_pending_idx").on(
      table.status,
      table.leaseExpiresAt
    ),
    index("mailbox_agent_run_automation_due_idx")
      .on(
        sql`coalesce(${table.leaseExpiresAt}, ${table.createdAt})`,
        table.mailboxId
      )
      .where(
        sql`(${table.status} = 'queued' or (${table.status} = 'running' and ${table.leaseExpiresAt} is not null))`
      ),
    index("mailbox_agent_run_thread_idx").on(table.mailboxId, table.threadId),
    index("mailbox_agent_run_mailbox_created_idx").on(
      table.mailboxId,
      table.createdAt
    ),
    check(
      "mailbox_agent_run_status_check",
      sql`${table.status} in ('queued', 'running', 'succeeded', 'skipped', 'needs_attention')`
    ),
  ]
);

export const mailboxAgentEffect = pgTable(
  "mailboxAgentEffect",
  {
    createdAt: timestamp("createdAt").notNull(),
    id: text("id").primaryKey(),
    inputDigest: text("inputDigest").notNull(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    result: jsonb("result").$type<unknown>(),
    runId: text("runId")
      .notNull()
      .references(() => mailboxAgentRun.id, { onDelete: "cascade" }),
    status: text("status")
      .$type<"pending" | "completed" | "uncertain">()
      .notNull(),
    toolCallId: text("toolCallId").notNull(),
    toolId: text("toolId").notNull(),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    unique("mailbox_agent_effect_call_unique").on(
      table.runId,
      table.toolCallId
    ),
  ]
);

// Retained until the release removing custom actions has replaced all old workers.
export const mailboxAction = pgTable(
  "mailboxAction",
  {
    createdAt: timestamp("createdAt").notNull(),
    createdByUserId: text("createdByUserId").references(() => user.id, {
      onDelete: "set null",
    }),
    draftRevisionId: text("draftRevisionId"),
    enabled: boolean("enabled").notNull().default(false),
    id: text("id").primaryKey(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    publishedRevisionId: text("publishedRevisionId"),
    status: text("status")
      .$type<MailboxActionStatus>()
      .notNull()
      .default("ready"),
    statusReason: text("statusReason"),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    check(
      "mailbox_action_status_check",
      sql`${table.status} in ('ready', 'needs_attention')`
    ),
    index("mailbox_action_mailbox_id_idx").on(table.mailboxId),
    index("mailbox_action_organization_id_idx").on(table.organizationId),
    index("mailbox_action_published_enabled_idx").on(
      table.mailboxId,
      table.enabled,
      table.publishedRevisionId
    ),
  ]
);

export const mailboxActionRevision = pgTable(
  "mailboxActionRevision",
  {
    actionId: text("actionId")
      .notNull()
      .references(() => mailboxAction.id, { onDelete: "cascade" }),
    createdAt: timestamp("createdAt").notNull(),
    createdByUserId: text("createdByUserId").references(() => user.id, {
      onDelete: "set null",
    }),
    graph: jsonb("graph").$type<MailboxActionGraph>().notNull(),
    id: text("id").primaryKey(),
    revisionNumber: integer("revisionNumber").notNull(),
    validationErrors: jsonb("validationErrors")
      .$type<string[]>()
      .notNull()
      .default([]),
    validationStatus: text("validationStatus")
      .$type<MailboxActionRevisionValidationStatus>()
      .notNull()
      .default("invalid"),
  },
  (table) => [
    check(
      "mailbox_action_revision_validation_status_check",
      sql`${table.validationStatus} in ('valid', 'invalid')`
    ),
    index("mailbox_action_revision_action_id_idx").on(table.actionId),
    unique("mailbox_action_revision_action_number_unique").on(
      table.actionId,
      table.revisionNumber
    ),
  ]
);

export const mailboxActionRun = pgTable(
  "mailboxActionRun",
  {
    actionId: text("actionId")
      .notNull()
      .references(() => mailboxAction.id, { onDelete: "cascade" }),
    attempts: integer("attempts").notNull().default(0),
    completedAt: timestamp("completedAt"),
    createdAt: timestamp("createdAt").notNull(),
    dedupeKey: text("dedupeKey").notNull(),
    dispatchedAt: timestamp("dispatchedAt"),
    id: text("id").primaryKey(),
    lastError: text("lastError"),
    leasedUntil: timestamp("leasedUntil"),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    revisionId: text("revisionId")
      .notNull()
      .references(() => mailboxActionRevision.id, { onDelete: "cascade" }),
    sourceMessageId: text("sourceMessageId").notNull(),
    sourceThreadId: text("sourceThreadId"),
    startedAt: timestamp("startedAt"),
    status: text("status")
      .$type<MailboxActionRunStatus>()
      .notNull()
      .default("queued"),
    triggerNodeId: text("triggerNodeId").notNull(),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    check(
      "mailbox_action_run_status_check",
      sql`${table.status} in ('queued', 'running', 'succeeded', 'skipped', 'failed', 'needs_attention', 'needs_review')`
    ),
    index("mailbox_action_run_action_created_idx").on(
      table.actionId,
      table.createdAt
    ),
    index("mailbox_action_run_mailbox_created_idx").on(
      table.mailboxId,
      table.createdAt
    ),
    index("mailbox_action_run_status_lease_idx").on(
      table.status,
      table.leasedUntil
    ),
    unique("mailbox_action_run_dedupe_key_unique").on(table.dedupeKey),
  ]
);

export const mailboxActionRunFrame = pgTable(
  "mailboxActionRunFrame",
  {
    createdAt: timestamp("createdAt").notNull(),
    id: text("id").primaryKey(),
    mergeState: jsonb("mergeState").$type<Record<string, unknown>>(),
    parentFrameId: text("parentFrameId"),
    path: jsonb("path").$type<string[]>().notNull().default([]),
    runId: text("runId")
      .notNull()
      .references(() => mailboxActionRun.id, { onDelete: "cascade" }),
    status: text("status")
      .$type<MailboxActionRunStatus>()
      .notNull()
      .default("running"),
    updatedAt: timestamp("updatedAt").notNull(),
    variables: jsonb("variables")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
  },
  (table) => [
    check(
      "mailbox_action_run_frame_status_check",
      sql`${table.status} in ('queued', 'running', 'succeeded', 'skipped', 'failed', 'needs_attention', 'needs_review')`
    ),
    index("mailbox_action_run_frame_run_id_idx").on(table.runId),
  ]
);

export const mailboxActionStepRun = pgTable(
  "mailboxActionStepRun",
  {
    completedAt: timestamp("completedAt"),
    createdAt: timestamp("createdAt").notNull(),
    error: text("error"),
    frameId: text("frameId").references(() => mailboxActionRunFrame.id, {
      onDelete: "set null",
    }),
    id: text("id").primaryKey(),
    input: jsonb("input")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    model: text("model"),
    nodeId: text("nodeId").notNull(),
    nodeType: text("nodeType").notNull(),
    output: jsonb("output").$type<Record<string, unknown>>(),
    runId: text("runId")
      .notNull()
      .references(() => mailboxActionRun.id, { onDelete: "cascade" }),
    startedAt: timestamp("startedAt"),
    status: text("status")
      .$type<MailboxActionStepStatus>()
      .notNull()
      .default("queued"),
    toolCalls: jsonb("toolCalls").$type<Record<string, unknown>[]>(),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    check(
      "mailbox_action_step_run_status_check",
      sql`${table.status} in ('queued', 'running', 'succeeded', 'skipped', 'failed', 'needs_review')`
    ),
    index("mailbox_action_step_run_run_id_idx").on(table.runId),
    index("mailbox_action_step_run_frame_id_idx").on(table.frameId),
  ]
);

export const mailboxActionExternalEffect = pgTable(
  "mailboxActionExternalEffect",
  {
    actionId: text("actionId")
      .notNull()
      .references(() => mailboxAction.id, { onDelete: "cascade" }),
    connectorCredentialId: text("connectorCredentialId").references(
      () => connectorCredential.id,
      {
        onDelete: "set null",
      }
    ),
    createdAt: timestamp("createdAt").notNull(),
    externalId: text("externalId").notNull(),
    externalUrl: text("externalUrl"),
    id: text("id").primaryKey(),
    idempotencyKey: text("idempotencyKey").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    provider: text("provider").$type<MailboxActionExternalProvider>().notNull(),
    revisionId: text("revisionId")
      .notNull()
      .references(() => mailboxActionRevision.id, { onDelete: "cascade" }),
    runId: text("runId")
      .notNull()
      .references(() => mailboxActionRun.id, { onDelete: "cascade" }),
    stepRunId: text("stepRunId").references(() => mailboxActionStepRun.id, {
      onDelete: "set null",
    }),
  },
  (table) => [
    check(
      "mailbox_action_external_effect_provider_check",
      sql`${table.provider} in ('google_calendar', 'linear')`
    ),
    index("mailbox_action_external_effect_action_created_idx").on(
      table.actionId,
      table.createdAt
    ),
    index("mailbox_action_external_effect_run_id_idx").on(table.runId),
    unique("mailbox_action_external_effect_idempotency_unique").on(
      table.idempotencyKey
    ),
  ]
);

export const mailAutomationMemoryProfile = pgTable(
  "mailAutomationMemoryProfile",
  {
    agent: text("agent").$type<MailAutomationAgent>().notNull(),
    createdAt: timestamp("createdAt").notNull(),
    id: text("id").primaryKey(),
    lastMergedAt: timestamp("lastMergedAt").notNull(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    profile: jsonb("profile").$type<unknown>().notNull(),
    revision: integer("revision").notNull().default(1),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    check(
      "mail_automation_memory_profile_agent_check",
      sql`${table.agent} in ('auto_label', 'useful_detail')`
    ),
    index("mail_automation_memory_profile_mailbox_agent_idx").on(
      table.mailboxId,
      table.agent
    ),
    unique("mail_automation_memory_profile_mailbox_agent_unique").on(
      table.mailboxId,
      table.agent
    ),
  ]
);

export const mailAutoLabelFeedback = pgTable(
  "mailAutoLabelFeedback",
  {
    createdAt: timestamp("createdAt").notNull(),
    createdByUserId: text("createdByUserId").references(() => user.id, {
      onDelete: "set null",
    }),
    id: text("id").primaryKey(),
    labelId: text("labelId").notNull(),
    labelName: text("labelName"),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    provider: text("provider").$type<PersistedMailboxProvider>().notNull(),
    providerMessageId: text("providerMessageId").notNull(),
    signal: text("signal").$type<MailAutoLabelFeedbackSignal>().notNull(),
    source: text("source"),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    check(
      "mail_auto_label_feedback_provider_check",
      sql`${table.provider} in ('gmail', 'managed')`
    ),
    check(
      "mail_auto_label_feedback_signal_check",
      sql`${table.signal} in ('added', 'removed')`
    ),
    index("mail_auto_label_feedback_profile_idx").on(
      table.mailboxId,
      table.labelId,
      table.source,
      table.signal
    ),
    index("mail_auto_label_feedback_mailbox_updated_idx").on(
      table.mailboxId,
      table.updatedAt.desc()
    ),
    unique("mail_auto_label_feedback_message_label_unique").on(
      table.mailboxId,
      table.providerMessageId,
      table.labelId
    ),
  ]
);

export const gmailOAuthState = pgTable(
  "gmailOAuthState",
  {
    capability: text("capability").$type<"calendar">(),
    codeVerifier: text("codeVerifier").notNull(),
    createdAt: timestamp("createdAt").notNull(),
    expiresAt: timestamp("expiresAt").notNull(),
    id: text("id").primaryKey(),
    mailboxId: text("mailboxId").references(() => mailbox.id, {
      onDelete: "cascade",
    }),
    organizationId: text("organizationId").references(() => organization.id, {
      onDelete: "cascade",
    }),
    returnTo: text("returnTo").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("gmail_oauth_state_user_id_idx").on(table.userId),
    index("gmail_oauth_state_expires_at_idx").on(table.expiresAt),
  ]
);

export const connectorOAuthState = pgTable(
  "connectorOAuthState",
  {
    codeVerifier: text("codeVerifier").notNull(),
    connectionId: text("connectionId"),
    createdAt: timestamp("createdAt").notNull(),
    expiresAt: timestamp("expiresAt").notNull(),
    id: text("id").primaryKey(),
    provider: text("provider").$type<ConnectorProvider>().notNull(),
    returnTo: text("returnTo").notNull(),
    sessionHash: text("sessionHash"),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    check(
      "connector_oauth_state_provider_check",
      sql`${table.provider} in ('google_calendar', 'linear', 'notion', 'todoist', 'clickup', 'microsoft_calendar', 'microsoft_onedrive')`
    ),
    index("connector_oauth_state_user_id_idx").on(table.userId),
    index("connector_oauth_state_expires_at_idx").on(table.expiresAt),
  ]
);

export const mailboxGrant = pgTable(
  "mailboxGrant",
  {
    createdAt: timestamp("createdAt").notNull(),
    id: text("id").primaryKey(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    memberId: text("memberId").references(() => member.id, {
      onDelete: "cascade",
    }),
    role: text("role").$type<MailboxGrantRole>().notNull(),
    updatedAt: timestamp("updatedAt").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    check(
      "mailbox_grant_role_check",
      sql`${table.role} in ('reader', 'responder', 'manager')`
    ),
    index("mailbox_grant_mailbox_id_idx").on(table.mailboxId),
    index("mailbox_grant_member_id_idx").on(table.memberId),
    index("mailbox_grant_user_id_idx").on(table.userId),
    unique("mailbox_grant_mailbox_id_user_id_unique").on(
      table.mailboxId,
      table.userId
    ),
  ]
);

export const mailboxDivisionGrant = pgTable(
  "mailboxDivisionGrant",
  {
    createdAt: timestamp("createdAt").notNull(),
    divisionId: text("divisionId")
      .notNull()
      .references(() => organizationDivision.id, { onDelete: "cascade" }),
    id: text("id").primaryKey(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    role: text("role").$type<MailboxGrantRole>().notNull(),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    check(
      "mailbox_division_grant_role_check",
      sql`${table.role} in ('reader', 'responder', 'manager')`
    ),
    index("mailbox_division_grant_mailbox_id_idx").on(table.mailboxId),
    index("mailbox_division_grant_division_id_idx").on(table.divisionId),
    unique("mailbox_division_grant_mailbox_division_unique").on(
      table.mailboxId,
      table.divisionId
    ),
  ]
);

export const managedMailMessage = pgTable(
  "managedMailMessage",
  {
    analysis: jsonb("analysis").$type<MailMessageAnalysis>(),
    bcc: text("bcc"),
    bccNormalized: text("bccNormalized").notNull().default(""),
    bodyHtml: text("bodyHtml"),
    bodyText: text("bodyText"),
    cc: text("cc"),
    ccNormalized: text("ccNormalized").notNull().default(""),
    createdAt: timestamp("createdAt").notNull(),
    direction: text("direction").$type<ManagedMailDirection>().notNull(),
    /** When it moved to Trash or Spam. The database sets it. */
    discardedAt: timestamp("discardedAt"),
    from: text("from").notNull(),
    fromNormalized: text("fromNormalized").notNull().default(""),
    headers: jsonb("headers")
      .$type<ManagedMailHeader[]>()
      .notNull()
      .default([]),
    id: text("id").primaryKey(),
    inReplyTo: text("inReplyTo"),
    isRead: boolean("isRead").notNull().default(false),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    mailboxState: text("mailboxState")
      .$type<ManagedMailMailboxState>()
      .notNull()
      .default("active"),
    messageHeaderId: text("messageHeaderId"),
    providerMessageId: text("providerMessageId").notNull(),
    rawObjectBucket: text("rawObjectBucket"),
    rawObjectKey: text("rawObjectKey"),
    rawObjectProvider:
      text("rawObjectProvider").$type<ManagedMailRawObjectProvider>(),
    rawSizeBytes: integer("rawSizeBytes"),
    references: text("references"),
    renderedBodyText: text("renderedBodyText"),
    replyTo: text("replyTo"),
    s3Bucket: text("s3Bucket"),
    s3Key: text("s3Key"),
    searchText: text("searchText").notNull().default(""),
    senderRuleAppliedAt: timestamp("senderRuleAppliedAt"),
    sentAt: timestamp("sentAt").notNull(),
    snippet: text("snippet"),
    subject: text("subject"),
    threadId: text("threadId").notNull(),
    to: text("to"),
    toNormalized: text("toNormalized").notNull().default(""),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    check(
      "managed_mail_message_direction_check",
      sql`${table.direction} in ('inbound', 'outbound')`
    ),
    check(
      "managed_mail_message_mailbox_state_check",
      sql`${table.mailboxState} in ('active', 'done', 'draft', 'spam', 'trash')`
    ),
    check(
      "managed_mail_message_raw_object_provider_check",
      sql`${table.rawObjectProvider} is null or ${table.rawObjectProvider} in ('r2', 's3')`
    ),
    index("managed_mail_message_mailbox_direction_sent_at_idx").on(
      table.mailboxId,
      table.direction,
      table.sentAt
    ),
    index("managed_mail_message_mailbox_state_sent_at_idx").on(
      table.mailboxId,
      table.mailboxState,
      table.sentAt
    ),
    index("managed_mail_message_mailbox_thread_id_idx").on(
      table.mailboxId,
      table.threadId
    ),
    index("managed_mail_message_mailbox_state_direction_thread_sent_id_idx").on(
      table.mailboxId,
      table.mailboxState,
      table.direction,
      table.threadId,
      table.sentAt,
      table.id
    ),
    index("managed_mail_message_mailbox_unread_thread_sent_id_idx")
      .on(table.mailboxId, table.threadId, table.sentAt, table.id)
      .where(
        sql`${table.mailboxState} = 'active' and ${table.direction} = 'inbound' and ${table.isRead} = false`
      ),
    index("managed_mail_message_mailbox_from_normalized_idx").on(
      table.mailboxId,
      table.fromNormalized
    ),
    index("managed_mail_message_mailbox_sent_at_id_idx").on(
      table.mailboxId,
      table.sentAt,
      table.id
    ),
    index("managed_mail_message_discarded_idx")
      .on(table.discardedAt, table.id)
      .where(sql`${table.discardedAt} is not null`),
    index("managed_mail_message_outbound_header_idx")
      .on(table.messageHeaderId)
      .where(sql`${table.direction} = 'outbound'`),
    index("managed_mail_message_outbound_provider_idx")
      .on(table.providerMessageId)
      .where(sql`${table.direction} = 'outbound'`),
    index("managed_mail_message_raw_object_idx").on(
      table.rawObjectProvider,
      table.rawObjectBucket,
      table.rawObjectKey
    ),
    index("managed_mail_message_s3_bucket_key_idx").on(
      table.s3Bucket,
      table.s3Key
    ),
    unique("managed_mail_message_mailbox_provider_message_unique").on(
      table.mailboxId,
      table.providerMessageId
    ),
  ]
);

export const managedImapFolderName = pgEnum("managed_imap_folder_name", [
  "INBOX",
  "Sent",
  "Archive",
  "Spam",
  "Trash",
  "Drafts",
]);

export const managedImapFolder = pgTable(
  "managedImapFolder",
  {
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    name: managedImapFolderName("name").notNull(),
    nextUid: bigint("nextUid", { mode: "number" }).notNull().default(1),
    uidValidity: bigserial("uidValidity", { mode: "number" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.mailboxId, table.name] }),
    check(
      "managed_imap_folder_next_uid_check",
      sql`${table.nextUid} between 1 and 4294967295`
    ),
    check(
      "managed_imap_folder_uid_validity_check",
      sql`${table.uidValidity} between 1 and 4294967295`
    ),
  ]
);

export const managedImapEntry = pgTable(
  "managedImapEntry",
  {
    answered: boolean("answered").notNull().default(false),
    deleted: boolean("deleted").notNull().default(false),
    flagged: boolean("flagged").notNull().default(false),
    folder: managedImapFolderName("folder").notNull(),
    mailboxId: text("mailboxId").notNull(),
    messageId: text("messageId")
      .notNull()
      .references(() => managedMailMessage.id, { onDelete: "cascade" }),
    uid: bigint("uid", { mode: "number" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.mailboxId, table.folder, table.uid] }),
    unique("managed_imap_entry_message_unique").on(table.messageId),
    foreignKey({
      columns: [table.mailboxId, table.folder],
      foreignColumns: [managedImapFolder.mailboxId, managedImapFolder.name],
    }).onDelete("cascade"),
    check(
      "managed_imap_entry_uid_check",
      sql`${table.uid} between 1 and 4294967295`
    ),
  ]
);

export const managedImapSubscription = pgTable(
  "managedImapSubscription",
  {
    folder: managedImapFolderName("folder").notNull(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    subscribed: boolean("subscribed").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.mailboxId, table.userId, table.folder] }),
  ]
);

export type ManagedImapCredentialScope = "read_only" | "read_write";
export type ManagedImapRevocationReason =
  | "explicit_revoke"
  | "grant_lost"
  | "mailbox_opt_out"
  | "mailbox_renamed"
  | "member_removed"
  | "rotated";
export type ManagedImapAuditEventType =
  | "auth_failed"
  | "auth_succeeded"
  | "credential_created"
  | "credential_revoked"
  | "credential_rotated"
  | "session_denied"
  | "session_revoked"
  | "settings_disabled"
  | "settings_enabled";
export type ManagedImapAuditOutcome = "denied" | "failed" | "succeeded";

export const managedMailboxImapSettings = pgTable(
  "managedMailboxImapSettings",
  {
    createdAt: timestamp("createdAt", { withTimezone: true })
      .defaultNow()
      .notNull(),
    enabled: boolean("enabled").notNull().default(false),
    mailboxId: text("mailboxId")
      .primaryKey()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    updatedAt: timestamp("updatedAt", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedByUserId: text("updatedByUserId").references(() => user.id, {
      onDelete: "set null",
    }),
  }
);

export const managedImapCredential = pgTable(
  "managedImapCredential",
  {
    createdAt: timestamp("createdAt", { withTimezone: true })
      .defaultNow()
      .notNull(),
    expiresAt: timestamp("expiresAt", { withTimezone: true }).notNull(),
    id: text("id").primaryKey(),
    label: text("label").notNull(),
    lastUsedAt: timestamp("lastUsedAt", { withTimezone: true }),
    lookupId: text("lookupId").notNull(),
    mailboxEmailAddress: text("mailboxEmailAddress").notNull(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    memberId: text("memberId")
      .notNull()
      .references(() => member.id, { onDelete: "cascade" }),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    replacedByCredentialId: text("replacedByCredentialId"),
    revokedAt: timestamp("revokedAt", { withTimezone: true }),
    revokedByUserId: text("revokedByUserId").references(() => user.id, {
      onDelete: "set null",
    }),
    revokedReason: text("revokedReason").$type<ManagedImapRevocationReason>(),
    scope: text("scope")
      .$type<ManagedImapCredentialScope>()
      .notNull()
      .default("read_only"),
    secretVerifier: text("secretVerifier").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    check(
      "managed_imap_credential_scope_check",
      sql`${table.scope} in ('read_only', 'read_write')`
    ),
    check(
      "managed_imap_credential_expiry_check",
      sql`${table.expiresAt} > ${table.createdAt}`
    ),
    unique("managed_imap_credential_lookup_id_unique").on(table.lookupId),
    index("managed_imap_credential_mailbox_user_idx").on(
      table.mailboxId,
      table.userId
    ),
    index("managed_imap_credential_member_id_idx").on(table.memberId),
    index("managed_imap_credential_org_user_idx").on(
      table.organizationId,
      table.userId
    ),
    index("managed_imap_credential_expires_at_idx").on(table.expiresAt),
  ]
);

export const managedImapSession = pgTable(
  "managedImapSession",
  {
    createdAt: timestamp("createdAt", { withTimezone: true })
      .defaultNow()
      .notNull(),
    credentialId: text("credentialId")
      .notNull()
      .references(() => managedImapCredential.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expiresAt", { withTimezone: true }).notNull(),
    id: text("id").primaryKey(),
    lastUsedAt: timestamp("lastUsedAt", { withTimezone: true }),
    lookupId: text("lookupId").notNull(),
    mailboxEmailAddress: text("mailboxEmailAddress").notNull(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    revokedAt: timestamp("revokedAt", { withTimezone: true }),
    revokedReason: text("revokedReason").$type<ManagedImapRevocationReason>(),
    scope: text("scope").$type<ManagedImapCredentialScope>().notNull(),
    tokenVerifier: text("tokenVerifier").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    check(
      "managed_imap_session_scope_check",
      sql`${table.scope} in ('read_only', 'read_write')`
    ),
    check(
      "managed_imap_session_expiry_check",
      sql`${table.expiresAt} > ${table.createdAt}`
    ),
    unique("managed_imap_session_lookup_id_unique").on(table.lookupId),
    index("managed_imap_session_credential_id_idx").on(table.credentialId),
    index("managed_imap_session_mailbox_user_idx").on(
      table.mailboxId,
      table.userId
    ),
    index("managed_imap_session_expires_at_idx").on(table.expiresAt),
  ]
);

export const managedImapAuditEvent = pgTable(
  "managedImapAuditEvent",
  {
    actorUserId: text("actorUserId").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("createdAt", { withTimezone: true })
      .defaultNow()
      .notNull(),
    credentialId: text("credentialId"),
    eventType: text("eventType").$type<ManagedImapAuditEventType>().notNull(),
    id: text("id").primaryKey(),
    mailboxId: text("mailboxId").references(() => mailbox.id, {
      onDelete: "set null",
    }),
    organizationId: text("organizationId").references(() => organization.id, {
      onDelete: "set null",
    }),
    outcome: text("outcome").$type<ManagedImapAuditOutcome>().notNull(),
    reason: text("reason"),
    sessionId: text("sessionId"),
  },
  (table) => [
    check(
      "managed_imap_audit_outcome_check",
      sql`${table.outcome} in ('denied', 'failed', 'succeeded')`
    ),
    index("managed_imap_audit_mailbox_created_idx").on(
      table.mailboxId,
      table.createdAt
    ),
    index("managed_imap_audit_actor_created_idx").on(
      table.actorUserId,
      table.createdAt
    ),
    index("managed_imap_audit_credential_created_idx").on(
      table.credentialId,
      table.createdAt
    ),
  ]
);

/**
 * The size of all mail in a mailbox. A trigger on `managedMailMessage` keeps it,
 * and asks for a look at the bill each time it passes another 100 MB.
 */
export const mailboxStorage = pgTable("mailboxStorage", {
  bytes: bigint("bytes", { mode: "number" }).notNull(),
  mailboxId: text("mailboxId")
    .primaryKey()
    .references(() => mailbox.id, { onDelete: "cascade" }),
});

export const organizationApiMailMessage = pgTable(
  "organizationApiMailMessage",
  {
    bcc: text("bcc"),
    bccNormalized: text("bccNormalized").notNull().default(""),
    bodyHtml: text("bodyHtml"),
    bodyText: text("bodyText"),
    cc: text("cc"),
    ccNormalized: text("ccNormalized").notNull().default(""),
    createdAt: timestamp("createdAt").notNull(),
    from: text("from").notNull(),
    fromNormalized: text("fromNormalized").notNull().default(""),
    headers: jsonb("headers")
      .$type<OrganizationApiMailHeader[]>()
      .notNull()
      .default([]),
    id: text("id").primaryKey(),
    messageHeaderId: text("messageHeaderId"),
    metadata: jsonb("metadata").$type<MailCorrelationMetadata>(),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    providerMessageId: text("providerMessageId").notNull(),
    rawObjectBucket: text("rawObjectBucket"),
    rawObjectKey: text("rawObjectKey"),
    rawObjectProvider:
      text("rawObjectProvider").$type<ManagedMailRawObjectProvider>(),
    rawSizeBytes: integer("rawSizeBytes"),
    replyTo: text("replyTo"),
    searchText: text("searchText").notNull().default(""),
    senderAddress: text("senderAddress").notNull(),
    sentAt: timestamp("sentAt").notNull(),
    snippet: text("snippet"),
    subject: text("subject"),
    to: text("to"),
    toNormalized: text("toNormalized").notNull().default(""),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    index("organization_api_mail_raw_object_idx").on(
      table.rawObjectProvider,
      table.rawObjectBucket,
      table.rawObjectKey
    ),
    index("organization_api_mail_message_header_idx").on(table.messageHeaderId),
    index("organization_api_mail_message_provider_idx").on(
      table.providerMessageId
    ),
    index("organization_api_mail_message_org_sent_at_idx").on(
      table.organizationId,
      table.sentAt,
      table.id
    ),
    index("organization_api_mail_message_org_sender_idx").on(
      table.organizationId,
      table.senderAddress
    ),
    unique("organization_api_mail_message_org_provider_unique").on(
      table.organizationId,
      table.providerMessageId
    ),
  ]
);

export const organizationApiMailAttachment = pgTable(
  "organizationApiMailAttachment",
  {
    contentId: text("contentId"),
    createdAt: timestamp("createdAt").notNull(),
    fileName: text("fileName").notNull(),
    id: text("id").primaryKey(),
    inline: boolean("inline").notNull().default(false),
    messageId: text("messageId")
      .notNull()
      .references(() => organizationApiMailMessage.id, { onDelete: "cascade" }),
    mimeType: text("mimeType").notNull(),
    normalizedFileName: text("normalizedFileName").notNull().default(""),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    partIndex: integer("partIndex"),
    size: integer("size").notNull(),
  },
  (table) => [
    index("organization_api_mail_attachment_org_name_idx").on(
      table.organizationId,
      table.normalizedFileName
    ),
    index("organization_api_mail_attachment_message_idx").on(table.messageId),
  ]
);

export const organizationMailDeliveryEvent = pgTable(
  "organizationMailDeliveryEvent",
  {
    createdAt: timestamp("createdAt").notNull(),
    dedupeKey: text("dedupeKey").notNull(),
    diagnosticCode: text("diagnosticCode"),
    eventType: text("eventType")
      .$type<OrganizationMailDeliveryEventType>()
      .notNull(),
    id: text("id").primaryKey(),
    occurredAt: timestamp("occurredAt").notNull(),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    providerMessageId: text("providerMessageId").notNull(),
    providerStatus: text("providerStatus"),
    reason: text("reason"),
    recipient: text("recipient").notNull(),
  },
  (table) => [
    check(
      "organization_mail_delivery_event_type_check",
      sql`${table.eventType} in ('bounced', 'complained', 'delayed', 'delivered', 'opened', 'queued', 'rejected', 'sent', 'unsubscribed')`
    ),
    index("organization_mail_delivery_event_message_idx").on(
      table.organizationId,
      table.providerMessageId,
      table.occurredAt
    ),
    index("organization_mail_delivery_event_recipient_idx").on(
      table.organizationId,
      table.recipient,
      table.occurredAt
    ),
    unique("organization_mail_delivery_event_dedupe_key_unique").on(
      table.dedupeKey
    ),
  ]
);

export const organizationMailDeliveryRecipient = pgTable(
  "organizationMailDeliveryRecipient",
  {
    createdAt: timestamp("createdAt").notNull(),
    lastEventAt: timestamp("lastEventAt").notNull(),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    providerMessageId: text("providerMessageId").notNull(),
    recipient: text("recipient").notNull(),
    status: text("status").$type<OrganizationMailDeliveryStatus>().notNull(),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    check(
      "organization_mail_delivery_recipient_status_check",
      sql`${table.status} in ('bounced', 'complained', 'delayed', 'delivered', 'queued', 'rejected', 'sent')`
    ),
    index("organization_mail_delivery_recipient_message_idx").on(
      table.organizationId,
      table.providerMessageId
    ),
    index("organization_mail_delivery_recipient_status_idx").on(
      table.organizationId,
      table.status,
      table.updatedAt
    ),
    primaryKey({
      columns: [table.organizationId, table.providerMessageId, table.recipient],
      name: "organization_mail_delivery_recipient_pk",
    }),
  ]
);

export const organizationMailRecipientSuppression = pgTable(
  "organizationMailRecipientSuppression",
  {
    createdAt: timestamp("createdAt").notNull(),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    reason: text("reason").$type<OrganizationMailSuppressionReason>().notNull(),
    recipient: text("recipient").notNull(),
    revokedAt: timestamp("revokedAt"),
    sourceProviderMessageId: text("sourceProviderMessageId"),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    check(
      "organization_mail_recipient_suppression_reason_check",
      sql`${table.reason} in ('bounce', 'complaint', 'manual', 'unsubscribe')`
    ),
    index("organization_mail_recipient_suppression_active_idx")
      .on(table.organizationId, table.recipient)
      .where(sql`${table.revokedAt} is null`),
    primaryKey({
      columns: [table.organizationId, table.recipient],
      name: "organization_mail_recipient_suppression_pk",
    }),
  ]
);

export const organizationMailSuppressionAudit = pgTable(
  "organizationMailSuppressionAudit",
  {
    action: text("action").$type<OrganizationMailSuppressionAction>().notNull(),
    actorUserId: text("actorUserId"),
    // Plain text without a foreign key so audit history survives user deletion.
    createdAt: timestamp("createdAt").notNull(),
    id: text("id").primaryKey(),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    reason: text("reason").$type<OrganizationMailSuppressionReason>().notNull(),
    recipient: text("recipient").notNull(),
    sourceProviderMessageId: text("sourceProviderMessageId"),
  },
  (table) => [
    check(
      "organization_mail_suppression_audit_action_check",
      sql`${table.action} in ('suppressed', 'unsuppressed')`
    ),
    index("organization_mail_suppression_audit_recipient_idx").on(
      table.organizationId,
      table.recipient,
      table.createdAt
    ),
    index("organization_mail_suppression_audit_created_idx").on(
      table.organizationId,
      table.createdAt
    ),
  ]
);

export const managedMailLabel = pgTable(
  "managedMailLabel",
  {
    autoLabel: jsonb("autoLabel").$type<AutoLabelSettings>(),
    color: text("color").notNull().default("gray"),
    createdAt: timestamp("createdAt").notNull(),
    createdByUserId: text("createdByUserId").references(() => user.id, {
      onDelete: "set null",
    }),
    description: text("description"),
    id: text("id").primaryKey(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    normalizedName: text("normalizedName").notNull(),
    position: integer("position").notNull().default(0),
    updatedAt: timestamp("updatedAt").notNull(),
    updatedByUserId: text("updatedByUserId").references(() => user.id, {
      onDelete: "set null",
    }),
    visible: boolean("visible").notNull().default(true),
  },
  (table) => [
    index("managed_mail_label_mailbox_position_idx").on(
      table.mailboxId,
      table.position
    ),
    unique("managed_mail_label_mailbox_normalized_name_unique").on(
      table.mailboxId,
      table.normalizedName
    ),
  ]
);

export const managedMailRule = pgTable(
  "managedMailRule",
  {
    actions: jsonb("actions").$type<unknown[]>(),
    conditionGroups: jsonb("conditionGroups").$type<unknown[]>(),
    createdAt: timestamp("createdAt").notNull(),
    createdByUserId: text("createdByUserId").references(() => user.id, {
      onDelete: "set null",
    }),
    disabledReason: text("disabledReason"),
    effectActiveAt: timestamp("effectActiveAt"),
    enabled: boolean("enabled").notNull().default(true),
    id: text("id").primaryKey(),
    labelIds: jsonb("labelIds").$type<string[]>().notNull(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    matchMode: text("matchMode")
      .$type<ManagedMailRuleMatchMode>()
      .notNull()
      .default("all"),
    name: text("name").notNull(),
    normalizedName: text("normalizedName").notNull(),
    priority: integer("priority").notNull().default(0),
    search: jsonb("search").$type<unknown>().notNull(),
    updatedAt: timestamp("updatedAt").notNull(),
    updatedByUserId: text("updatedByUserId").references(() => user.id, {
      onDelete: "set null",
    }),
  },
  (table) => [
    check(
      "managed_mail_rule_match_mode_check",
      sql`${table.matchMode} in ('all', 'any')`
    ),
    check(
      "managed_mail_rule_archive_removed_check",
      sql`not (${table.actions} @> '[{"kind":"move","destination":"archive"}]'::jsonb)`
    ),
    index("managed_mail_rule_mailbox_enabled_priority_idx").on(
      table.mailboxId,
      table.enabled,
      table.priority
    ),
    unique("managed_mail_rule_mailbox_normalized_name_unique").on(
      table.mailboxId,
      table.normalizedName
    ),
  ]
);

export const managedMailMessageLabel = pgTable(
  "managedMailMessageLabel",
  {
    assignedByUserId: text("assignedByUserId").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("createdAt").notNull(),
    id: text("id").primaryKey(),
    labelId: text("labelId")
      .notNull()
      .references(() => managedMailLabel.id, { onDelete: "cascade" }),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    messageId: text("messageId")
      .notNull()
      .references(() => managedMailMessage.id, { onDelete: "cascade" }),
    ruleId: text("ruleId").references(() => managedMailRule.id, {
      onDelete: "set null",
    }),
    source: text("source").$type<ManagedMailLabelAssignmentSource>().notNull(),
  },
  (table) => [
    check(
      "managed_mail_message_label_source_check",
      sql`${table.source} in ('manual', 'rule', 'inherited', 'backfill', 'ai_auto_label')`
    ),
    index("managed_mail_message_label_mailbox_label_idx").on(
      table.mailboxId,
      table.labelId
    ),
    index("managed_mail_message_label_message_idx").on(table.messageId),
    unique("managed_mail_message_label_message_label_unique").on(
      table.messageId,
      table.labelId
    ),
  ]
);

export const managedMailAttachment = pgTable(
  "managedMailAttachment",
  {
    contentId: text("contentId"),
    createdAt: timestamp("createdAt").notNull(),
    fileName: text("fileName").notNull(),
    id: text("id").primaryKey(),
    inline: boolean("inline").notNull().default(false),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    messageId: text("messageId")
      .notNull()
      .references(() => managedMailMessage.id, { onDelete: "cascade" }),
    mimeType: text("mimeType").notNull(),
    normalizedFileName: text("normalizedFileName").notNull(),
    partIndex: integer("partIndex"),
    size: integer("size").notNull(),
  },
  (table) => [
    index("managed_mail_attachment_mailbox_name_idx").on(
      table.mailboxId,
      table.normalizedFileName
    ),
    index("managed_mail_attachment_message_idx").on(table.messageId),
  ]
);

export const managedMailRuleApplication = pgTable(
  "managedMailRuleApplication",
  {
    actionResults: jsonb("actionResults").$type<unknown[]>(),
    appliedAt: timestamp("appliedAt"),
    createdAt: timestamp("createdAt").notNull(),
    error: text("error"),
    explanation: text("explanation"),
    id: text("id").primaryKey(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    matched: boolean("matched").notNull(),
    messageId: text("messageId")
      .notNull()
      .references(() => managedMailMessage.id, { onDelete: "cascade" }),
    ruleId: text("ruleId")
      .notNull()
      .references(() => managedMailRule.id, { onDelete: "cascade" }),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    index("managed_mail_rule_application_mailbox_created_idx").on(
      table.mailboxId,
      table.createdAt
    ),
    unique("managed_mail_rule_application_rule_message_unique").on(
      table.ruleId,
      table.messageId
    ),
  ]
);

export const managedMailRuleRun = pgTable(
  "managedMailRuleRun",
  {
    actionResults: jsonb("actionResults").$type<unknown[]>().notNull(),
    completedAt: timestamp("completedAt"),
    createdAt: timestamp("createdAt").notNull(),
    definition: jsonb("definition").$type<unknown>().notNull(),
    error: text("error"),
    id: text("id").primaryKey(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    matched: boolean("matched").notNull(),
    messageId: text("messageId")
      .notNull()
      .references(() => managedMailMessage.id, { onDelete: "cascade" }),
    revision: text("revision").notNull(),
    ruleId: text("ruleId")
      .notNull()
      .references(() => managedMailRule.id, { onDelete: "cascade" }),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    check(
      "managed_mail_rule_run_archive_removed_check",
      sql`not (${table.definition}->'actions' @> '[{"kind":"move","destination":"archive"}]'::jsonb)`
    ),
    unique("managed_mail_rule_run_revision_unique").on(
      table.ruleId,
      table.messageId,
      table.revision
    ),
    index("managed_mail_rule_run_message_idx").on(
      table.mailboxId,
      table.messageId
    ),
  ]
);

export const gmailRuleRun = pgTable(
  "gmailRuleRun",
  {
    backfillId: text("backfillId"),
    completedAt: timestamp("completedAt"),
    error: text("error"),
    forwardOperationId: text("forwardOperationId"),
    id: text("id").primaryKey(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    messageId: text("messageId").notNull(),
    nextAction: integer("nextAction").notNull().default(0),
    revision: text("revision").notNull(),
    ruleId: text("ruleId")
      .notNull()
      .references(() => managedMailRule.id, { onDelete: "cascade" }),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    unique("gmail_rule_run_revision_unique").on(
      table.mailboxId,
      table.messageId,
      table.ruleId,
      table.revision
    ),
    index("gmail_rule_run_failures_idx")
      .on(table.mailboxId, table.updatedAt)
      .where(sql`${table.error} is not null`),
  ]
);

export const managedMailRuleBackfill = pgTable(
  "managedMailRuleBackfill",
  {
    cancelledAt: timestamp("cancelledAt"),
    completedAt: timestamp("completedAt"),
    createdAt: timestamp("createdAt").notNull(),
    cursor: text("cursor"),
    definition: jsonb("definition").$type<unknown>(),
    errorCount: integer("errorCount").notNull().default(0),
    id: text("id").primaryKey(),
    lastError: text("lastError"),
    leaseId: text("leaseId"),
    leasedUntil: timestamp("leasedUntil"),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    matchedCount: integer("matchedCount").notNull().default(0),
    processedCount: integer("processedCount").notNull().default(0),
    ruleId: text("ruleId")
      .notNull()
      .references(() => managedMailRule.id, { onDelete: "cascade" }),
    startedAt: timestamp("startedAt"),
    status: text("status")
      .$type<ManagedMailRuleBackfillStatus>()
      .notNull()
      .default("pending"),
    updatedAt: timestamp("updatedAt").notNull(),
    updatedCount: integer("updatedCount").notNull().default(0),
  },
  (table) => [
    check(
      "managed_mail_rule_backfill_status_check",
      sql`${table.status} in ('pending', 'running', 'completed', 'failed', 'cancelled')`
    ),
    check(
      "managed_mail_rule_backfill_archive_removed_check",
      sql`${table.status} in ('completed', 'cancelled') or not (${table.definition}->'actions' @> '[{"kind":"move","destination":"archive"}]'::jsonb)`
    ),
    index("managed_mail_rule_backfill_rule_status_idx").on(
      table.ruleId,
      table.status
    ),
  ]
);

export const bulkMailJob = pgTable(
  "bulkMailJob",
  {
    action: jsonb("action").$type<BulkMailAction>().notNull(),
    autoStart: boolean("autoStart").notNull(),
    autoStartLimit: integer("autoStartLimit"),
    batchCount: integer("batchCount").notNull().default(0),
    batchProgress: jsonb("batchProgress").$type<{
      offset: number;
      attemptCount?: number;
      restoreHistoryId?: string;
    }>(),
    changed: integer("changed").notNull().default(0),
    createdAt: timestamp("createdAt").notNull(),
    cursor: text("cursor"),
    emailAddress: text("emailAddress").notNull(),
    error: text("error"),
    failed: integer("failed").notNull().default(0),
    gmailHistoryId: text("gmailHistoryId"),
    id: text("id").primaryKey(),
    inFlight: boolean("inFlight").notNull().default(false),
    leaseId: text("leaseId"),
    leasedUntil: timestamp("leasedUntil"),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    matched: integer("matched").notNull().default(0),
    mcpClientId: text("mcpClientId"),
    mcpConsentId: text("mcpConsentId"),
    nextBatch: integer("nextBatch").notNull().default(0),
    nextRunAt: timestamp("nextRunAt").notNull(),
    processed: integer("processed").notNull().default(0),
    provider: text("provider").$type<PersistedMailboxProvider>().notNull(),
    retries: integer("retries").notNull().default(0),
    scope: jsonb("scope").$type<BulkMailScope>().notNull(),
    skipped: integer("skipped").notNull().default(0),
    status: text("status").$type<BulkMailJobStatus>().notNull(),
    uncertain: integer("uncertain").notNull().default(0),
    updatedAt: timestamp("updatedAt").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("bulk_mail_job_mailbox_created_idx").on(
      table.mailboxId,
      table.userId,
      table.createdAt
    ),
    index("bulk_mail_job_next_run_idx")
      .on(table.nextRunAt, table.mailboxId)
      .where(
        sql`${table.status} in ('preparing', 'queued', 'running', 'stopping')`
      ),
  ]
);

export const bulkMailBatch = pgTable(
  "bulkMailBatch",
  {
    jobId: text("jobId")
      .notNull()
      .references(() => bulkMailJob.id, { onDelete: "cascade" }),
    sequence: integer("sequence").notNull(),
    targets: jsonb("targets").$type<Record<string, string | null>>().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.jobId, table.sequence] }),
    index("bulk_mail_batch_targets_idx").using("gin", table.targets),
  ]
);

export const mailDomain = pgTable(
  "mailDomain",
  {
    catchAllMailboxId: text("catchAllMailboxId").references(() => mailbox.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("createdAt").notNull(),
    domain: text("domain").notNull(),
    id: text("id").primaryKey(),
    inboundRouteChangedAt: timestamp("inboundRouteChangedAt"),
    inboundStatus: text("inboundStatus").$type<MailDomainStatus>(),
    lastCheckResult: jsonb("lastCheckResult").$type<MailDomainCheckResult>(),
    mailFromDomain: text("mailFromDomain").notNull(),
    mode: text("mode")
      .$type<MailDomainMode>()
      .notNull()
      .default("send_and_receive"),
    modeUpdatedAt: timestamp("modeUpdatedAt"),
    modeUpdatedByUserId: text("modeUpdatedByUserId").references(() => user.id, {
      onDelete: "set null",
    }),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    outboundStatus: text("outboundStatus").$type<MailDomainStatus>(),
    ownershipVerifiedAt: timestamp("ownershipVerifiedAt"),
    requiredDnsRecords: jsonb("requiredDnsRecords")
      .$type<MailDomainDnsRecord[]>()
      .notNull(),
    status: text("status").$type<MailDomainStatus>().notNull(),
    updatedAt: timestamp("updatedAt").notNull(),
    verifiedAt: timestamp("verifiedAt"),
  },
  (table) => [
    check(
      "mail_domain_mode_check",
      sql`${table.mode} in ('send_only', 'send_and_receive')`
    ),
    index("mail_domain_organization_id_idx").on(table.organizationId),
    index("mail_domain_domain_idx").on(table.domain),
    index("mail_domain_catch_all_mailbox_idx").on(table.catchAllMailboxId),
    unique("mail_domain_catch_all_mailbox_unique").on(table.catchAllMailboxId),
    unique("mail_domain_organization_domain_unique").on(
      table.organizationId,
      table.domain
    ),
    uniqueIndex("mail_domain_owner_unique")
      .on(table.domain)
      .where(
        sql`${table.ownershipVerifiedAt} is not null or ${table.status} = 'verified'`
      ),
  ]
);

export const mailDomainCleanup = pgTable("mailDomainCleanup", {
  domain: text("domain").primaryKey(),
  notBefore: timestamp("notBefore").notNull(),
  removedOwner: boolean("removedOwner").notNull(),
});

/**
 * Domains whose mail the provider accepts, and the receipt rule that lists
 * each one. Only the route sync writes here.
 */
export const mailReceiptRoute = pgTable(
  "mailReceiptRoute",
  {
    domain: text("domain").primaryKey(),
    rule: integer("rule").notNull(),
  },
  (table) => [index("mail_receipt_route_rule_idx").on(table.rule)]
);

export type AccountDeadlineKind =
  | "autoTopUp"
  | "autoTopUpNotice"
  | "incomingMail"
  | "incomingMailNotice"
  | "plan"
  | "planNotice"
  | "storage"
  | "storageNotice"
  | "topUpCheck";

/**
 * When something about an account has to be looked at again. Written in the
 * transaction that creates the reason, and claimed once it is due.
 */
export const accountDeadline = pgTable(
  "accountDeadline",
  {
    attempts: integer("attempts").notNull().default(0),
    dueAt: timestamp("dueAt").notNull(),
    kind: text("kind").$type<AccountDeadlineKind>().notNull(),
    subjectId: text("subjectId").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.kind, table.subjectId] }),
    index("account_deadline_due_at_idx").on(table.dueAt),
  ]
);

/**
 * What mail cost that arrived for a bill without a plan. The next plan removes
 * the row. The subject is the payer, or `team:` and the team when nobody pays.
 */
export const unpaidIncomingMail = pgTable("unpaidIncomingMail", {
  costMicroCents: bigint("costMicroCents", { mode: "number" }).notNull(),
  subjectId: text("subjectId").primaryKey(),
});

export type InboundMailPauseReason = "plan" | "storage" | "usage";

/** Why a team's incoming mail is about to stop, or has stopped. */
export const inboundMailPause = pgTable(
  "inboundMailPause",
  {
    finalNoticeSentAt: timestamp("finalNoticeSentAt"),
    /** Set when the notice said that mail keeps arriving. */
    noticeOnly: boolean("noticeOnly"),
    noticeSentAt: timestamp("noticeSentAt").notNull(),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    pausedAt: timestamp("pausedAt"),
    reason: text("reason").$type<InboundMailPauseReason>().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.reason] }),
    check(
      "inbound_mail_pause_reason_check",
      sql`${table.reason} in ('plan', 'storage', 'usage')`
    ),
  ]
);

export const mailDomainConnectAttempt = pgTable(
  "mailDomainConnectAttempt",
  {
    callbackError: text("callbackError"),
    consumedAt: timestamp("consumedAt"),
    createdAt: timestamp("createdAt").notNull(),
    domainId: text("domainId")
      .notNull()
      .references(() => mailDomain.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expiresAt").notNull(),
    id: text("id").primaryKey(),
    mode: text("mode").$type<MailDomainMode>().notNull(),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    providerId: text("providerId").notNull(),
    providerName: text("providerName").notNull(),
    serviceId: text("serviceId").notNull(),
    status: text("status").$type<MailDomainConnectAttemptStatus>().notNull(),
    templateVersion: integer("templateVersion").notNull(),
    updatedAt: timestamp("updatedAt").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    check(
      "mail_domain_connect_attempt_mode_check",
      sql`${table.mode} in ('send_only', 'send_and_receive')`
    ),
    check(
      "mail_domain_connect_attempt_status_check",
      sql`${table.status} in ('pending', 'returned', 'canceled', 'failed', 'expired')`
    ),
    index("mail_domain_connect_attempt_domain_idx").on(
      table.domainId,
      table.createdAt
    ),
    index("mail_domain_connect_attempt_expiry_idx").on(table.expiresAt),
    index("mail_domain_connect_attempt_user_idx").on(table.userId),
  ]
);

export const billingSubscription = pgTable(
  "billingSubscription",
  {
    cancelAtPeriodEnd: boolean("cancelAtPeriodEnd").notNull().default(false),
    createdAt: timestamp("createdAt").notNull(),
    currentPeriodEnd: timestamp("currentPeriodEnd").notNull(),
    currentPeriodStart: timestamp("currentPeriodStart").notNull(),
    id: text("id").primaryKey(),
    lastReconciliationFailureAt: timestamp("lastReconciliationFailureAt"),
    metadata: jsonb("metadata").$type<Record<string, string>>(),
    organizationId: text("organizationId").references(() => organization.id, {
      onDelete: "set null",
    }),
    periodCreditAmountCents: integer("periodCreditAmountCents"),
    plan: text("plan").$type<BillingPlan>().notNull(),
    provider: text("provider").$type<BillingProvider>().notNull(),
    providerCustomerId: text("providerCustomerId"),
    providerModifiedAt: timestamp("providerModifiedAt"),
    providerProductId: text("providerProductId").notNull(),
    providerSubscriptionId: text("providerSubscriptionId").notNull(),
    scope: text("scope").$type<BillingScope>().notNull().default("team"),
    status: text("status").$type<BillingSubscriptionStatus>().notNull(),
    updatedAt: timestamp("updatedAt").notNull(),
    userId: text("userId").notNull(),
  },
  (table) => [
    index("billing_subscription_user_id_idx").on(table.userId),
    check(
      "billing_subscription_account_credit_check",
      sql`${table.scope} <> 'account' or (${table.periodCreditAmountCents} is not null and ${table.periodCreditAmountCents} >= 0)`
    ),
    index("billing_subscription_organization_id_idx").on(table.organizationId),
    index("billing_subscription_scope_target_idx").on(
      table.scope,
      table.userId,
      table.organizationId
    ),
    index("billing_subscription_provider_subscription_id_idx").on(
      table.providerSubscriptionId
    ),
    unique("billing_subscription_provider_subscription_unique").on(
      table.provider,
      table.providerSubscriptionId
    ),
  ]
);

export const billingAccountSettings = pgTable(
  "billingAccountSettings",
  {
    activatedAt: timestamp("activatedAt"),
    autoTopUpAmountCents: integer("autoTopUpAmountCents"),
    autoTopUpEnabled: boolean("autoTopUpEnabled"),
    autoTopUpMonthlyLimitCents: integer("autoTopUpMonthlyLimitCents"),
    autoTopUpThresholdCents: integer("autoTopUpThresholdCents"),
    checkoutAttemptId: text("checkoutAttemptId"),
    checkoutExpiresAt: timestamp("checkoutExpiresAt"),
    checkoutId: text("checkoutId"),
    checkoutProduct: text("checkoutProduct").$type<BillingPlan>(),
    checkoutProviderProductId: text("checkoutProviderProductId"),
    checkoutUrl: text("checkoutUrl"),
    deletionCleanupStartedAt: timestamp("deletionCleanupStartedAt"),
    deletionRequestedAt: timestamp("deletionRequestedAt"),
    /** What incoming mail may use of the balance each period. Nothing when null. */
    incomingMailLimitCents: integer("incomingMailLimitCents"),
    monthlyOverageLimitMicroCents: bigint("monthlyOverageLimitMicroCents", {
      mode: "number",
    }),
    overageEnabled: boolean("overageEnabled").notNull().default(false),
    selectedSubscriptionId: text("selectedSubscriptionId").references(
      () => billingSubscription.id,
      { onDelete: "set null" }
    ),
    topUpsBlockedAt: timestamp("topUpsBlockedAt"),
    updatedAt: timestamp("updatedAt").notNull(),
    userId: text("userId")
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    check(
      "billing_account_settings_limit_check",
      sql`${table.monthlyOverageLimitMicroCents} is null or ${table.monthlyOverageLimitMicroCents} >= 0`
    ),
  ]
);

export type BillingTopUpKind = "auto" | "manual";
export type BillingTopUpStatus = "failed" | "held" | "paid" | "pending";

/** Credits bought in advance. They roll over and are used after the plan balance. */
export const billingTopUp = pgTable(
  "billingTopUp",
  {
    amountCents: integer("amountCents").notNull(),
    checkoutId: text("checkoutId"),
    createdAt: timestamp("createdAt").notNull(),
    disputedAt: timestamp("disputedAt"),
    /** No longer written. `accountDeadline` holds these notices. */
    failureNoticeDueAt: timestamp("failureNoticeDueAt"),
    id: text("id").primaryKey(),
    kind: text("kind").$type<BillingTopUpKind>().notNull(),
    orderId: text("orderId"),
    paidAt: timestamp("paidAt"),
    reversedCents: integer("reversedCents").notNull().default(0),
    status: text("status").$type<BillingTopUpStatus>().notNull(),
    updatedAt: timestamp("updatedAt").notNull(),
    // Kept after the account is gone, like the rest of the ledger.
    userId: text("userId").notNull(),
  },
  (table) => [
    index("billing_top_up_user_created_idx").on(table.userId, table.createdAt),
    unique("billing_top_up_order_unique").on(table.orderId),
    uniqueIndex("billing_top_up_running_auto_unique")
      .on(table.userId)
      .where(sql`${table.kind} = 'auto' and ${table.status} = 'pending'`),
    check(
      "billing_top_up_amount_check",
      sql`${table.amountCents} > 0 and ${table.reversedCents} between 0 and ${table.amountCents}`
    ),
    check(
      "billing_top_up_kind_check",
      sql`${table.kind} in ('auto', 'manual')`
    ),
    check(
      "billing_top_up_status_check",
      sql`${table.status} in ('failed', 'held', 'paid', 'pending')`
    ),
  ]
);

export const billingCreditUsageEvent = pgTable(
  "billingCreditUsageEvent",
  {
    billableCostMicroCents: bigint("billableCostMicroCents", {
      mode: "number",
    }).notNull(),
    billingPeriodEnd: timestamp("billingPeriodEnd"),
    billingPeriodStart: timestamp("billingPeriodStart"),
    category: text("category").$type<BillingUsageCategory>().notNull(),
    chargeableCostMicroCents: bigint("chargeableCostMicroCents", {
      mode: "number",
    }),
    costMicroCents: bigint("costMicroCents", { mode: "number" }).notNull(),
    createdAt: timestamp("createdAt").notNull(),
    dedupeKey: text("dedupeKey").notNull(),
    externalCustomerId: text("externalCustomerId"),
    id: text("id").primaryKey(),
    liabilityWriteOff: jsonb("liabilityWriteOff").$type<{
      originalBillableCostMicroCents: number;
      originalChargeableCostMicroCents: number;
      reason: string;
      operator: string;
      runUrl: string;
      originalEvent?: Record<string, unknown>;
    }>(),
    liabilityWrittenOffAt: timestamp("liabilityWrittenOffAt"),
    metadata:
      jsonb("metadata").$type<Record<string, string | number | boolean>>(),
    organizationId: text("organizationId").references(() => organization.id, {
      onDelete: "set null",
    }),
    polarEventAttemptedAt: timestamp("polarEventAttemptedAt"),
    polarEventDeferredAt: timestamp("polarEventDeferredAt"),
    polarEventDeferredReason: text("polarEventDeferredReason").$type<
      "closed_period" | "unconfirmed_period"
    >(),
    polarEventReportedAt: timestamp("polarEventReportedAt"),
    providerSubscriptionId: text("providerSubscriptionId"),
    scope: text("scope").$type<BillingScope>().notNull().default("team"),
    sourceOrganizationId: text("sourceOrganizationId"),
    /** The part of the chargeable cost paid with top-up credits. Never invoiced. */
    topUpCostMicroCents: bigint("topUpCostMicroCents", { mode: "number" }),
    userId: text("userId"),
  },
  (table) => [
    check(
      "billing_credit_usage_event_target_check",
      sql`${table.scope} = 'team' or (${table.scope} = 'account' and ${table.userId} is not null)`
    ),
    check(
      "billing_credit_usage_event_cost_check",
      sql`${table.costMicroCents} >= 0`
    ),
    check(
      "billing_credit_usage_event_billable_cost_check",
      sql`${table.billableCostMicroCents} >= 0`
    ),
    check(
      "billing_credit_usage_event_write_off_check",
      sql`${table.liabilityWrittenOffAt} is null or (${table.liabilityWriteOff} is not null and ${table.billableCostMicroCents} = 0)`
    ),
    check(
      "billing_credit_usage_event_account_charge_check",
      sql`${table.scope} <> 'account' or (
        ${table.chargeableCostMicroCents} is not null and
        ${table.billableCostMicroCents} <= ${table.chargeableCostMicroCents} and
        ${table.chargeableCostMicroCents} <= ${table.costMicroCents} and
        ${table.costMicroCents} <= 9007199254740991 and
        ${table.billingPeriodStart} is not null and
        ${table.billingPeriodEnd} is not null and
        ${table.billingPeriodEnd} > ${table.billingPeriodStart} and
        ${table.providerSubscriptionId} is not null and
        ${table.externalCustomerId} is not null and
        ${table.sourceOrganizationId} is not null
      )`
    ),
    index("billing_credit_usage_event_personal_period_idx").on(
      table.userId,
      table.createdAt
    ),
    index("billing_credit_usage_event_team_period_idx").on(
      table.organizationId,
      table.createdAt
    ),
    index("billing_credit_usage_event_reporting_idx")
      .on(table.createdAt)
      .where(
        sql`${table.polarEventReportedAt} is null and ${table.polarEventDeferredAt} is null and ${table.billableCostMicroCents} > 0`
      ),
    unique("billing_credit_usage_event_dedupe_key_unique").on(table.dedupeKey),
  ]
);

/**
 * What a payer used in one billing period, split by team and kind of usage.
 * Triggers on `billingCreditUsageEvent` keep it in step with the ledger, so a
 * request never has to add up past usage.
 */
export const billingPeriodUsage = pgTable(
  "billingPeriodUsage",
  {
    /** The part of the chargeable cost that the plan balance did not pay. */
    beyondPlanMicroCents: bigint("beyondPlanMicroCents", {
      mode: "number",
    }).notNull(),
    billingPeriodStart: timestamp("billingPeriodStart").notNull(),
    category: text("category").$type<BillingUsageCategory>().notNull(),
    chargeableCostMicroCents: bigint("chargeableCostMicroCents", {
      mode: "number",
    }).notNull(),
    costMicroCents: bigint("costMicroCents", { mode: "number" }).notNull(),
    /** The event's `usageKind`, or the direction of a message. */
    kind: text("kind").notNull(),
    // Kept after the team is gone, like the rest of the ledger.
    organizationId: text("organizationId").notNull(),
    providerSubscriptionId: text("providerSubscriptionId").notNull(),
    userId: text("userId").notNull(),
  },
  (table) => [
    primaryKey({
      columns: [
        table.userId,
        table.providerSubscriptionId,
        table.billingPeriodStart,
        table.organizationId,
        table.category,
        table.kind,
      ],
    }),
  ]
);

/**
 * Paid top-up credits minus what was spent of them. Below zero when credits
 * were refunded after they were spent. Kept by triggers on `billingTopUp` and
 * `billingCreditUsageEvent`.
 */
export const billingCreditBalance = pgTable("billingCreditBalance", {
  microCents: bigint("microCents", { mode: "number" }).notNull(),
  userId: text("userId").primaryKey(),
});

export const aiCreditReservation = pgTable(
  "aiCreditReservation",
  {
    account: jsonb("account").$type<
      NonNullable<MailSendSnapshot["billingAccount"]> & {
        mailHistoryChunks?: string[];
      }
    >(),
    actualCostMicroCents: bigint("actualCostMicroCents", { mode: "number" }),
    billingUserId: text("billingUserId"),
    createdAt: timestamp("createdAt").notNull(),
    groupId: text("groupId").notNull(),
    id: text("id").primaryKey(),
    lastReconciledAt: timestamp("lastReconciledAt"),
    mailHistoryRunId: text("mailHistoryRunId"),
    mailboxId: text("mailboxId"),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    providerGenerationId: text("providerGenerationId"),
    reservedCostMicroCents: bigint("reservedCostMicroCents", {
      mode: "number",
    }).notNull(),
    status: text("status")
      .$type<"reserved" | "settled" | "released">()
      .notNull(),
    strictAiPrivacy: boolean("strictAiPrivacy"),
    usageKind: text("usageKind").notNull(),
  },
  (table) => [
    index("ai_credit_history_usage_idx")
      .on(table.organizationId, table.createdAt)
      .where(sql`${table.mailHistoryRunId} is not null`),
    index("ai_credit_reservation_group_idx").on(table.groupId),
    index("ai_credit_reservation_billing_user_idx").on(
      table.billingUserId,
      table.status
    ),
    index("ai_credit_reservation_organization_idx").on(
      table.organizationId,
      table.status
    ),
    check(
      "ai_credit_reservation_cost_check",
      sql`${table.reservedCostMicroCents} >= 0`
    ),
  ]
);

export const billingEntitlementOverride = pgTable(
  "billingEntitlementOverride",
  {
    createdAt: timestamp("createdAt").notNull(),
    createdByUserId: text("createdByUserId").references(() => user.id, {
      onDelete: "set null",
    }),
    expiresAt: timestamp("expiresAt"),
    id: text("id").primaryKey(),
    plan: text("plan").$type<BillingPlan>().notNull(),
    reason: text("reason").notNull(),
    revokedAt: timestamp("revokedAt"),
    updatedAt: timestamp("updatedAt").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("billing_entitlement_override_user_id_idx").on(table.userId),
    index("billing_entitlement_override_active_idx").on(
      table.userId,
      table.revokedAt,
      table.expiresAt
    ),
  ]
);

// Instance costs survive deletion of the team that incurred them.
export const selfHostMailSpend = pgTable("selfHostMailSpend", {
  periodStart: timestamp("periodStart", { withTimezone: true }).primaryKey(),
  sesCostMicroCents: bigint("sesCostMicroCents", { mode: "number" }).notNull(),
});

export const organizationMailUsageEvent = pgTable(
  "organizationMailUsageEvent",
  {
    attachmentSizeBytes: integer("attachmentSizeBytes").notNull(),
    billableCostMicroCents: bigint("billableCostMicroCents", {
      mode: "number",
    }).notNull(),
    createdAt: timestamp("createdAt").notNull(),
    dedupeKey: text("dedupeKey").notNull(),
    direction: text("direction")
      .$type<OrganizationMailUsageDirection>()
      .notNull(),
    id: text("id").primaryKey(),
    includedSesCostMicroCents: bigint("includedSesCostMicroCents", {
      mode: "number",
    }).notNull(),
    incomingChunkCount: integer("incomingChunkCount").notNull(),
    messageCount: integer("messageCount").notNull(),
    messageSizeBytes: integer("messageSizeBytes").notNull(),
    metadata:
      jsonb("metadata").$type<Record<string, string | number | boolean>>(),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    polarEventReportedAt: timestamp("polarEventReportedAt"),
    provider: text("provider").notNull(),
    providerMessageId: text("providerMessageId").notNull(),
    recipientCount: integer("recipientCount").notNull(),
    sesCostMicroCents: bigint("sesCostMicroCents", {
      mode: "number",
    }).notNull(),
  },
  (table) => [
    index("organization_mail_usage_event_organization_created_at_idx").on(
      table.organizationId,
      table.createdAt
    ),
    index("organization_mail_usage_event_inbound_provider_idx")
      .on(table.providerMessageId)
      .where(sql`${table.direction} = 'inbound'`),
    unique("organization_mail_usage_event_dedupe_key_unique").on(
      table.dedupeKey
    ),
  ]
);

export const mailReminder = pgTable(
  "mailReminder",
  {
    createdAt: timestamp("createdAt", { withTimezone: true }).notNull(),
    dueAt: timestamp("dueAt", { withTimezone: true }).notNull(),
    evaluationStatus: text("evaluationStatus")
      .$type<Reminder["evaluationStatus"]>()
      .notNull(),
    evaluationSummary: text("evaluationSummary"),
    evaluationVersion: integer("evaluationVersion").notNull().default(1),
    firedAt: timestamp("firedAt", { withTimezone: true }),
    id: text("id").primaryKey(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    requestId: text("requestId").notNull(),
    resolution: text("resolution"),
    scheduleVersion: integer("scheduleVersion").notNull(),
    source: jsonb("source").$type<ReminderSource>(),
    status: text("status").$type<Reminder["status"]>().notNull(),
    target: jsonb("target").$type<ReminderTarget>().notNull(),
    threadId: text("threadId"),
    timeZone: text("timeZone").notNull(),
    title: text("title").notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
  },
  (table) => [
    unique("mail_reminder_request_unique").on(
      table.mailboxId,
      table.userId,
      table.requestId
    ),
    index("mail_reminder_owner_due_idx").on(
      table.userId,
      table.mailboxId,
      table.status,
      table.dueAt,
      table.id
    ),
    index("mail_reminder_thread_idx").on(
      table.mailboxId,
      table.threadId,
      table.status
    ),
    check(
      "mail_reminder_status_check",
      sql`${table.status} in ('active', 'completed', 'cancelled', 'suspended')`
    ),
    check(
      "mail_reminder_target_check",
      sql`(${table.target}->>'kind' = 'standalone' and ${table.threadId} is null) or (${table.target}->>'kind' = 'thread' and ${table.threadId} = ${table.target}->>'threadId' and ${table.target}->>'anchorMessageId' is not null)`
    ),
  ]
);

export const mailReminderJob = pgTable(
  "mailReminderJob",
  {
    attempts: integer("attempts").notNull(),
    availableAt: timestamp("availableAt", { withTimezone: true }).notNull(),
    completedAt: timestamp("completedAt", { withTimezone: true }),
    createdAt: timestamp("createdAt", { withTimezone: true }).notNull(),
    evaluationFingerprint: text("evaluationFingerprint"),
    eventId: text("eventId").notNull(),
    id: text("id").primaryKey(),
    kind: text("kind").$type<"schedule" | "evaluate" | "notify">().notNull(),
    leaseToken: text("leaseToken"),
    leaseUntil: timestamp("leaseUntil", { withTimezone: true }),
    operationKey: text("operationKey").notNull().unique(),
    reminderId: text("reminderId")
      .notNull()
      .references(() => mailReminder.id, { onDelete: "cascade" }),
    reminderVersion: integer("reminderVersion").notNull(),
    scheduleVersion: integer("scheduleVersion").notNull(),
    usage: jsonb("usage").$type<{
      cacheWriteTokens: number;
      cachedTokens: number;
      completionTokens: number;
      costUsd?: number;
      promptTokens: number;
      result?: {
        kind: "fulfilled" | "unfulfilled" | "uncertain";
        evidenceMessageIds: string[];
        explanation: string;
      };
    }>(),
    usageModel: text("usageModel"),
    usageReportedAt: timestamp("usageReportedAt", { withTimezone: true }),
  },
  (table) => [
    index("mail_reminder_job_evaluation_fingerprint_idx")
      .on(table.reminderId, table.evaluationFingerprint)
      .where(sql`${table.evaluationFingerprint} is not null`),
    index("mail_reminder_job_evaluate_due_idx")
      .on(
        sql`greatest(${table.availableAt}, ${table.leaseUntil})`,
        table.reminderId
      )
      .where(sql`${table.kind} = 'evaluate' and ${table.completedAt} is null`),
    index("mail_reminder_job_ready_idx").on(
      table.kind,
      table.completedAt,
      table.availableAt,
      table.leaseUntil
    ),
  ]
);

export const mailReminderPreference = pgTable(
  "mailReminderPreference",
  {
    automatic: boolean("automatic").notNull().default(false),
    automaticEnabledAt: timestamp("automaticEnabledAt", { withTimezone: true }),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    suggestions: boolean("suggestions").notNull().default(true),
    suggestionsOptedIn: boolean("suggestionsOptedIn").notNull().default(false),
    timeZone: text("timeZone").notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.userId, table.mailboxId] })]
);

export const mailReminderSuggestion = pgTable(
  "mailReminderSuggestion",
  {
    attempts: integer("attempts").notNull().default(0),
    automatic: boolean("automatic").notNull(),
    availableAt: timestamp("availableAt", { withTimezone: true }).notNull(),
    createdAt: timestamp("createdAt", { withTimezone: true }).notNull(),
    fingerprint: text("fingerprint"),
    id: text("id").primaryKey(),
    leaseToken: text("leaseToken"),
    leaseUntil: timestamp("leaseUntil", { withTimezone: true }),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    messageId: text("messageId").notNull(),
    reminderId: text("reminderId").references(() => mailReminder.id, {
      onDelete: "set null",
    }),
    result: jsonb("result").$type<
      Pick<
        ReminderSuggestion,
        "title" | "dueAt" | "condition" | "reason" | "confidence"
      > & { automaticEligible: boolean }
    >(),
    status: text("status")
      .$type<
        "pending" | "deferred" | "none" | "suggested" | "accepted" | "dismissed"
      >()
      .notNull(),
    threadId: text("threadId").notNull(),
    timeZone: text("timeZone").notNull(),
    usage: jsonb("usage").$type<{
      cacheWriteTokens: number;
      cachedTokens: number;
      completionTokens: number;
      costUsd?: number;
      promptTokens: number;
    }>(),
    usageModel: text("usageModel"),
    usageReportedAt: timestamp("usageReportedAt", { withTimezone: true }),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    unique("mail_reminder_suggestion_source_unique").on(
      table.userId,
      table.mailboxId,
      table.messageId
    ),
    index("mail_reminder_suggestion_automation_due_idx")
      .on(
        sql`greatest(${table.availableAt}, ${table.leaseUntil})`,
        table.mailboxId
      )
      .where(sql`${table.status} = 'pending'`),
    index("mail_reminder_suggestion_work_idx").on(
      table.status,
      table.availableAt,
      table.leaseUntil
    ),
    check(
      "mail_reminder_suggestion_status_check",
      sql`${table.status} in ('pending', 'deferred', 'none', 'suggested', 'accepted', 'dismissed')`
    ),
  ]
);

export const gmailComposeOperation = pgTable(
  "gmailComposeOperation",
  {
    acceptedAt: timestamp("acceptedAt"),
    createdAt: timestamp("createdAt").notNull(),
    draftId: text("draftId"),
    followUpReminder: jsonb("followUpReminder").$type<{
      userId: string;
      intent: FollowUpReminderIntent;
    }>(),
    id: text("id").primaryKey(),
    kind: text("kind").$type<"save" | "send">().notNull(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    messageHeaderId: text("messageHeaderId").notNull(),
    operationKey: text("operationKey").notNull(),
    requestHash: text("requestHash").notNull(),
    response: jsonb("response").$type<{
      id: string;
      messageId?: string;
      sealedSnippetSource?: string;
      threadId?: string;
    }>(),
    status: text("status")
      .$type<"prepared" | "submitting" | "accepted" | "unknown" | "rejected">()
      .notNull(),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    unique("gmail_compose_operation_mailbox_key_unique").on(
      table.mailboxId,
      table.operationKey
    ),
    index("gmail_compose_operation_follow_up_due_idx")
      .on(table.updatedAt, table.mailboxId)
      .where(
        sql`${table.kind} = 'send' and ${table.status} = 'accepted' and ${table.followUpReminder} is not null`
      ),
    index("gmail_compose_operation_status_updated_idx").on(
      table.status,
      table.updatedAt
    ),
    uniqueIndex("gmail_compose_operation_active_draft_send_unique")
      .on(table.mailboxId, table.draftId)
      .where(
        sql`${table.kind} = 'send' and ${table.status} in ('submitting', 'unknown', 'accepted')`
      ),
  ]
);

export const gmailMessageOpenTracking = pgTable(
  "gmailMessageOpenTracking",
  {
    composeOperationId: text("composeOperationId")
      .primaryKey()
      .references(() => gmailComposeOperation.id, { onDelete: "cascade" }),
    createdAt: timestamp("createdAt").notNull(),
    firstLoadedAt: timestamp("firstLoadedAt"),
    lastLoadedAt: timestamp("lastLoadedAt"),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    messageHeaderId: text("messageHeaderId").notNull(),
    messageId: text("messageId"),
    recipient: text("recipient"),
    reportedLoadCount: integer("reportedLoadCount").notNull().default(0),
  },
  (table) => [
    unique("gmail_message_open_tracking_header_unique").on(
      table.messageHeaderId
    ),
    unique("gmail_message_open_tracking_mailbox_message_unique").on(
      table.mailboxId,
      table.messageId
    ),
  ]
);

export const organizationMailSendIdempotency = pgTable(
  "organizationMailSendIdempotency",
  {
    attemptedAt: timestamp("attemptedAt"),
    billingUserId: text("billingUserId"),
    createdAt: timestamp("createdAt").notNull(),
    estimatedCostMicroCents: bigint("estimatedCostMicroCents", {
      mode: "number",
    }),
    failureMessage: text("failureMessage"),
    id: text("id").primaryKey(),
    idempotencyKey: text("idempotencyKey").notNull(),
    messageHeaderId: text("messageHeaderId"),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    rawObjectBucket: text("rawObjectBucket"),
    rawObjectKey: text("rawObjectKey"),
    rawObjectProvider:
      text("rawObjectProvider").$type<ManagedMailRawObjectProvider>(),
    requestHash: text("requestHash").notNull(),
    response: jsonb("response").$type<{
      messageId: string | null;
      sent: true;
    }>(),
    snapshot: jsonb("snapshot").$type<MailSendSnapshot>(),
    status: text("status")
      .$type<
        | "pending"
        | "prepared"
        | "submitting"
        | "accepted"
        | "unknown"
        | "rejected"
        | "completed"
      >()
      .default("completed")
      .notNull(),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    index("organization_mail_send_billing_user_idx").on(
      table.billingUserId,
      table.status
    ),
    index("organization_mail_send_recovery_idx").on(
      table.status,
      table.updatedAt
    ),
    index("organization_mail_send_raw_object_idx").on(
      table.rawObjectProvider,
      table.rawObjectBucket,
      table.rawObjectKey
    ),
    index("organization_mail_send_idempotency_organization_created_idx").on(
      table.organizationId,
      table.createdAt
    ),
    index("organization_mail_send_agent_budget_idx")
      .on(table.organizationId, table.attemptedAt)
      .where(sql`${table.snapshot}->>'agentRecipientCount' is not null`),
    index("organization_mail_send_transactional_provider_idx")
      .on(table.organizationId, sql`(${table.response}->>'messageId')`)
      .where(
        sql`${table.snapshot}->>'kind' = 'api' and ${table.status} in ('accepted', 'completed')`
      ),
    unique("organization_mail_send_idempotency_organization_key_unique").on(
      table.organizationId,
      table.idempotencyKey
    ),
  ]
);

export const mailObjectCleanup = pgTable(
  "mailObjectCleanup",
  {
    bucket: text("bucket").notNull(),
    createdAt: timestamp("createdAt").notNull(),
    id: text("id").primaryKey(),
    key: text("key").notNull(),
    notBefore: timestamp("notBefore").notNull(),
    provider: text("provider").$type<ManagedMailRawObjectProvider>().notNull(),
  },
  (table) => [
    index("mail_object_cleanup_due_idx").on(table.notBefore),
    unique("mail_object_cleanup_reference_unique").on(
      table.provider,
      table.bucket,
      table.key
    ),
  ]
);

export const rateLimitBucket = pgTable(
  "rateLimitBucket",
  {
    count: integer("count").notNull(),
    expiresAt: timestamp("expiresAt").notNull(),
    key: text("key").primaryKey(),
    windowStart: timestamp("windowStart").notNull(),
  },
  (table) => [index("rate_limit_bucket_expires_at_idx").on(table.expiresAt)]
);

export const organizationMailboxPreferences = pgTable(
  "organizationMailboxPreferences",
  {
    autoLabelEnabled: boolean("autoLabelEnabled").notNull().default(false),
    createdAt: timestamp("createdAt").notNull(),
    importantMailEnabled: boolean("importantMailEnabled"),
    includeApiSentMessages: boolean("includeApiSentMessages")
      .notNull()
      .default(false),
    organizationId: text("organizationId")
      .primaryKey()
      .references(() => organization.id, { onDelete: "cascade" }),
    updatedAt: timestamp("updatedAt").notNull(),
    verificationCodeExtraction: boolean("verificationCodeExtraction")
      .notNull()
      .default(false),
  }
);

export const organizationMailTrackingSettings = pgTable(
  "organizationMailTrackingSettings",
  {
    allowPerSendOverride: boolean("allowPerSendOverride")
      .notNull()
      .default(false),
    createdAt: timestamp("createdAt").notNull(),
    openTrackingEnabled: boolean("openTrackingEnabled")
      .notNull()
      .default(false),
    organizationId: text("organizationId")
      .primaryKey()
      .references(() => organization.id, { onDelete: "cascade" }),
    updatedAt: timestamp("updatedAt").notNull(),
  }
);

export const organizationMailOpenEvent = pgTable(
  "organizationMailOpenEvent",
  {
    createdAt: timestamp("createdAt").notNull(),
    firstOpenedAt: timestamp("firstOpenedAt").notNull(),
    id: text("id").primaryKey(),
    lastOpenedAt: timestamp("lastOpenedAt").notNull(),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    providerMessageId: text("providerMessageId").notNull(),
    // Bounded engagement approximation: one row per message; loads only move
    // the capped counter and timestamps. Recipient-level opens need
    // per-recipient sends and are intentionally not claimed.
    recipient: text("recipient"),
    reportedOpenCount: integer("reportedOpenCount").notNull().default(1),
  },
  (table) => [
    unique("organization_mail_open_event_message_unique").on(
      table.organizationId,
      table.providerMessageId
    ),
    index("organization_mail_open_event_organization_time_idx").on(
      table.organizationId,
      table.firstOpenedAt
    ),
  ]
);

export const organizationMailUsageSettings = pgTable(
  "organizationMailUsageSettings",
  {
    alertMilestonePercents: jsonb("alertMilestonePercents")
      .$type<number[]>()
      .notNull()
      .default([50, 80, 100]),
    createdAt: timestamp("createdAt").notNull(),
    monthlyOverageLimitMicroCents: bigint("monthlyOverageLimitMicroCents", {
      mode: "number",
    }),
    organizationId: text("organizationId")
      .primaryKey()
      .references(() => organization.id, { onDelete: "cascade" }),
    overageEnabled: boolean("overageEnabled").notNull().default(true),
    updatedAt: timestamp("updatedAt").notNull(),
  }
);

export const organizationMailUsageAlertEvent = pgTable(
  "organizationMailUsageAlertEvent",
  {
    createdAt: timestamp("createdAt").notNull(),
    id: text("id").primaryKey(),
    milestonePercent: integer("milestonePercent").notNull(),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    periodEnd: timestamp("periodEnd").notNull(),
    periodStart: timestamp("periodStart").notNull(),
    target: text("target").$type<OrganizationMailUsageAlertTarget>().notNull(),
    thresholdMicroCents: bigint("thresholdMicroCents", {
      mode: "number",
    }).notNull(),
    usageMicroCents: bigint("usageMicroCents", { mode: "number" }).notNull(),
  },
  (table) => [
    index("organization_mail_usage_alert_event_organization_period_idx").on(
      table.organizationId,
      table.periodStart
    ),
    unique("organization_mail_usage_alert_event_period_milestone_unique").on(
      table.organizationId,
      table.periodStart,
      table.target,
      table.milestonePercent
    ),
  ]
);

export const chat = pgTable(
  "chat",
  {
    createdAt: timestamp("createdAt").notNull(),
    id: text("id").primaryKey(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    title: text("title"),
    updatedAt: timestamp("updatedAt").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("chat_mailbox_id_user_id_updated_at_idx").on(
      table.mailboxId,
      table.userId,
      table.updatedAt
    ),
    unique("chat_id_user_id_unique").on(table.id, table.userId),
    unique("chat_id_mailbox_id_user_id_unique").on(
      table.id,
      table.mailboxId,
      table.userId
    ),
  ]
);

export const chatMessage = pgTable(
  "chatMessage",
  {
    chatId: text("chatId").notNull(),
    createdAt: timestamp("createdAt").notNull(),
    id: text("id").primaryKey(),
    parts: jsonb("parts").$type<ChatMessagePart[]>().notNull(),
    position: integer("position").notNull(),
    role: text("role").$type<ChatMessageRole>().notNull(),
    userId: text("userId").notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.chatId, table.userId],
      foreignColumns: [chat.id, chat.userId],
      name: "chat_message_chat_id_user_id_fkey",
    }).onDelete("cascade"),
    index("chat_message_connector_parts_idx")
      .using("gin", table.parts.op("jsonb_path_ops"))
      .where(
        sql`${table.role} = 'assistant' AND (${table.parts} @> '[{"type":"tool-connector_write"}]'::jsonb OR ${table.parts} @> '[{"type":"tool-linear_write"}]'::jsonb)`
      ),
    unique("chat_message_id_chat_id_unique").on(table.id, table.chatId),
    unique("chat_message_chat_id_position_unique").on(
      table.chatId,
      table.position
    ),
  ]
);

export const waitlistSettingRevision = pgTable("waitlistSettingRevision", {
  actorName: text("actorName"),
  actorReference: text("actorReference"),
  actorUserId: text("actorUserId").references(() => user.id, {
    onDelete: "set null",
  }),
  changedAt: timestamp("changedAt", { withTimezone: true })
    .notNull()
    .defaultNow(),
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  waitlistOpen: boolean("waitlistOpen").notNull(),
});

export const waitlistSignup = pgTable(
  "waitlistSignup",
  {
    createdAt: timestamp("createdAt").notNull(),
    email: text("email").primaryKey(),
  },
  (table) => [
    index("waitlist_signup_canonical_email_idx").on(
      sql`lower(${table.email} collate "C")`,
      table.createdAt,
      table.email
    ),
  ]
);

export const waitlistAccessNotice = pgTable("waitlistAccessNotice", {
  approvedAt: timestamp("approvedAt", { withTimezone: true })
    .notNull()
    .defaultNow(),
  approvedByName: text("approvedByName").notNull(),
  approvedByReference: text("approvedByReference").notNull(),
  email: text("email").primaryKey(),
  recordedSentAt: timestamp("recordedSentAt", { withTimezone: true }),
  signupEmail: text("signupEmail")
    .notNull()
    .references(() => waitlistSignup.email, { onDelete: "cascade" }),
});

export const apikey = pgTable(
  "apikey",
  {
    configId: text("configId").notNull().default("default"),
    createdAt: timestamp("createdAt").notNull(),
    enabled: boolean("enabled").default(true),
    expiresAt: timestamp("expiresAt"),
    id: text("id").primaryKey(),
    key: text("key").notNull(),
    lastRefillAt: timestamp("lastRefillAt"),
    lastRequest: timestamp("lastRequest"),
    metadata: text("metadata"),
    name: text("name"),
    permissions: text("permissions"),
    prefix: text("prefix"),
    rateLimitEnabled: boolean("rateLimitEnabled").default(true),
    rateLimitMax: integer("rateLimitMax"),
    rateLimitTimeWindow: integer("rateLimitTimeWindow"),
    referenceId: text("referenceId").notNull(),
    refillAmount: integer("refillAmount"),
    refillInterval: integer("refillInterval"),
    remaining: integer("remaining"),
    requestCount: integer("requestCount").default(0),
    start: text("start"),
    updatedAt: timestamp("updatedAt").notNull(),
  },
  (table) => [
    index("apikey_config_id_idx").on(table.configId),
    index("apikey_reference_id_idx").on(table.referenceId),
    index("apikey_key_idx").on(table.key),
  ]
);

/** Better Auth OAuth provider models. Field names follow its schema. */
export const oauthClient = pgTable(
  "oauthClient",
  {
    applicationType: text("applicationType"),
    backchannelLogoutSessionRequired: boolean(
      "backchannelLogoutSessionRequired"
    ),
    backchannelLogoutUri: text("backchannelLogoutUri"),
    clientCredentialsScopes: jsonb("clientCredentialsScopes").$type<string[]>(),
    clientDiscoveryId: text("clientDiscoveryId"),
    clientId: text("clientId").notNull().unique(),
    clientSecret: text("clientSecret"),
    contacts: jsonb("contacts").$type<string[]>(),
    createdAt: timestamp("createdAt"),
    disabled: boolean("disabled").default(false),
    dpopBoundAccessTokens: boolean("dpopBoundAccessTokens").default(false),
    enableEndSession: boolean("enableEndSession"),
    grantTypes: jsonb("grantTypes").$type<string[]>(),
    icon: text("icon"),
    id: text("id").primaryKey(),
    jwks: text("jwks"),
    jwksUri: text("jwksUri"),
    metadata: jsonb("metadata"),
    name: text("name"),
    policy: text("policy"),
    postLogoutRedirectUris: jsonb("postLogoutRedirectUris").$type<string[]>(),
    redirectUris: jsonb("redirectUris").$type<string[]>().notNull(),
    referenceId: text("referenceId"),
    requirePKCE: boolean("requirePKCE"),
    responseTypes: jsonb("responseTypes").$type<string[]>(),
    scopes: jsonb("scopes").$type<string[]>(),
    skipConsent: boolean("skipConsent"),
    softwareId: text("softwareId"),
    softwareStatement: text("softwareStatement"),
    softwareVersion: text("softwareVersion"),
    subjectType: text("subjectType"),
    tokenEndpointAuthMethod: text("tokenEndpointAuthMethod"),
    tos: text("tos"),
    updatedAt: timestamp("updatedAt"),
    uri: text("uri"),
    userId: text("userId").references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("oauth_client_user_id_idx").on(table.userId),
    index("oauth_client_created_at_idx").on(table.createdAt),
  ]
);

export const oauthResource = pgTable("oauthResource", {
  accessTokenTtl: integer("accessTokenTtl"),
  allowedScopes: jsonb("allowedScopes").$type<string[]>(),
  createdAt: timestamp("createdAt"),
  customClaims: jsonb("customClaims"),
  disabled: boolean("disabled").default(false),
  dpopBoundAccessTokensRequired: boolean(
    "dpopBoundAccessTokensRequired"
  ).default(false),
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull().unique(),
  metadata: jsonb("metadata"),
  name: text("name").notNull(),
  policyVersion: integer("policyVersion").default(1),
  refreshTokenTtl: integer("refreshTokenTtl"),
  signingAlgorithm: text("signingAlgorithm"),
  signingKeyId: text("signingKeyId"),
  updatedAt: timestamp("updatedAt"),
});

export const oauthClientResource = pgTable(
  "oauthClientResource",
  {
    clientId: text("clientId")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    createdAt: timestamp("createdAt"),
    id: text("id").primaryKey(),
    metadata: jsonb("metadata"),
    resourceId: text("resourceId")
      .notNull()
      .references(() => oauthResource.identifier, { onDelete: "cascade" }),
  },
  (table) => [
    index("oauth_client_resource_resource_id_idx").on(table.resourceId),
    unique("oauth_client_resource_client_resource_unique").on(
      table.clientId,
      table.resourceId
    ),
  ]
);

export const oauthRefreshToken = pgTable(
  "oauthRefreshToken",
  {
    authTime: timestamp("authTime"),
    authorizationCodeId: text("authorizationCodeId"),
    clientId: text("clientId")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    confirmation: jsonb("confirmation"),
    createdAt: timestamp("createdAt").notNull(),
    expiresAt: timestamp("expiresAt").notNull(),
    id: text("id").primaryKey(),
    referenceId: text("referenceId"),
    requestedUserInfoClaims: jsonb("requestedUserInfoClaims").$type<string[]>(),
    resources: jsonb("resources").$type<string[]>(),
    revoked: timestamp("revoked"),
    rotatedAt: timestamp("rotatedAt"),
    rotationReplayExpiresAt: timestamp("rotationReplayExpiresAt"),
    rotationReplayResponse: text("rotationReplayResponse"),
    scopes: jsonb("scopes").$type<string[]>().notNull(),
    // Offline grants outlive their session. Others stop refreshing without it.
    sessionId: text("sessionId").references(() => session.id, {
      onDelete: "set null",
    }),
    token: text("token").notNull().unique(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("oauth_refresh_token_client_user_idx").on(
      table.clientId,
      table.userId
    ),
    index("oauth_refresh_token_session_id_idx").on(table.sessionId),
    index("oauth_refresh_token_user_id_idx").on(table.userId),
    index("oauth_refresh_token_expires_at_idx").on(table.expiresAt),
    index("oauth_refresh_token_authorization_code_id_idx").on(
      table.authorizationCodeId
    ),
  ]
);

export const oauthAccessToken = pgTable(
  "oauthAccessToken",
  {
    authorizationCodeId: text("authorizationCodeId"),
    clientId: text("clientId")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    confirmation: jsonb("confirmation"),
    createdAt: timestamp("createdAt").notNull(),
    expiresAt: timestamp("expiresAt").notNull(),
    id: text("id").primaryKey(),
    referenceId: text("referenceId"),
    refreshId: text("refreshId").references(() => oauthRefreshToken.id, {
      onDelete: "cascade",
    }),
    requestedUserInfoClaims: jsonb("requestedUserInfoClaims").$type<string[]>(),
    resources: jsonb("resources").$type<string[]>(),
    revoked: timestamp("revoked"),
    scopes: jsonb("scopes").$type<string[]>().notNull(),
    // Signing out ends access at once, whichever code path removes the session.
    sessionId: text("sessionId").references(() => session.id, {
      onDelete: "cascade",
    }),
    token: text("token").notNull().unique(),
    userId: text("userId").references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("oauth_access_token_client_user_idx").on(
      table.clientId,
      table.userId
    ),
    index("oauth_access_token_session_id_idx").on(table.sessionId),
    index("oauth_access_token_user_id_idx").on(table.userId),
    index("oauth_access_token_refresh_id_idx").on(table.refreshId),
    index("oauth_access_token_authorization_code_id_idx").on(
      table.authorizationCodeId
    ),
    index("oauth_access_token_expires_at_idx").on(table.expiresAt),
  ]
);

export const oauthConsent = pgTable(
  "oauthConsent",
  {
    clientId: text("clientId")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    createdAt: timestamp("createdAt").notNull(),
    id: text("id").primaryKey(),
    mcpAccess: jsonb("mcpAccess"),
    referenceId: text("referenceId"),
    requestedUserInfoClaims: jsonb("requestedUserInfoClaims").$type<string[]>(),
    resources: jsonb("resources").$type<string[]>(),
    scopes: jsonb("scopes").$type<string[]>().notNull(),
    updatedAt: timestamp("updatedAt").notNull(),
    userId: text("userId").references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("oauth_consent_client_user_idx").on(table.clientId, table.userId),
    index("oauth_consent_user_id_idx").on(table.userId),
  ]
);

export const oauthClientAssertion = pgTable("oauthClientAssertion", {
  expiresAt: timestamp("expiresAt").notNull(),
  id: text("id").primaryKey(),
});

export const semanticEmbedding = pgTable(
  "semanticEmbedding",
  {
    chatMessageId: text("chatMessageId").references(() => chatMessage.id, {
      onDelete: "cascade",
    }),
    chunkIndex: integer("chunkIndex").notNull(),
    createdAt: timestamp("createdAt").notNull(),
    embedding: vector("embedding", { dimensions: 1024 }).notNull(),
    gmailMailboxId: text("gmailMailboxId"),
    gmailMessageId: text("gmailMessageId"),
    managedMessageId: text("managedMessageId").references(
      () => managedMailMessage.id,
      { onDelete: "cascade" }
    ),
    memoryId: text("memoryId").references(() => aiMemory.id, {
      onDelete: "cascade",
    }),
    model: text("model").notNull(),
    searchText: text("searchText").notNull(),
    sourceKey: text("sourceKey").notNull(),
    sourceRevision: text("sourceRevision").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.sourceKey, table.model, table.chunkIndex] }),
    foreignKey({
      columns: [table.gmailMailboxId, table.gmailMessageId],
      foreignColumns: [
        gmailCapturedMessage.mailboxId,
        gmailCapturedMessage.messageId,
      ],
      name: "semantic_embedding_gmail_source_fkey",
    }).onDelete("cascade"),
    check(
      "semantic_embedding_source_check",
      sql`num_nonnulls(${table.memoryId}, ${table.chatMessageId}, ${table.gmailMessageId}, ${table.managedMessageId}) = 1 and ((${table.gmailMailboxId} is null) = (${table.gmailMessageId} is null))`
    ),
    check("semantic_embedding_chunk_check", sql`${table.chunkIndex} >= 0`),
    index("semantic_embedding_memory_idx").on(table.memoryId),
    index("semantic_embedding_chat_idx").on(table.chatMessageId),
    index("semantic_embedding_gmail_idx").on(
      table.gmailMailboxId,
      table.gmailMessageId
    ),
    index("semantic_embedding_managed_idx").on(table.managedMessageId),
    index("semantic_embedding_text_idx").using("tin", table.searchText),
  ]
);

export const semanticSearchLease = pgTable(
  "semanticSearchLease",
  {
    expiresAt: timestamp("expiresAt").notNull(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.userId, table.mailboxId] })]
);

export type MailHistoryFeature = "search" | "importance" | "autoLabel";

export type MailHistoryCursor =
  | { provider: "managed"; sentAt: string; id: string }
  | { provider: "gmail"; beforeSeconds: number; seen: string[] };

export const mailHistoryRun = pgTable(
  "mailHistoryRun",
  {
    attempts: integer("attempts").notNull().default(0),
    billingUserId: text("billingUserId"),
    count: integer("count").notNull(),
    cutoff: timestamp("cutoff").notNull(),
    days: integer("days").$type<7 | 30 | 90>().notNull(),
    features: jsonb("features").$type<MailHistoryFeature[]>().notNull(),
    id: text("id").primaryKey(),
    items: jsonb("items")
      .$type<{ id: string; features: MailHistoryFeature[] }[]>()
      .notNull(),
    leaseExpiresAt: timestamp("leaseExpiresAt"),
    leaseToken: text("leaseToken"),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    maxMicroCents: bigint("maxMicroCents", { mode: "number" }).notNull(),
    maxTopUpMicroCents: bigint("maxTopUpMicroCents", { mode: "number" }),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    page: jsonb("page").$type<{
      range: OlderMailRange;
      estimatedHigh?: number;
      next: MailHistoryCursor | null;
      scanned: number;
      completed: number;
      pending: number;
    }>(),
    periodStart: timestamp("periodStart"),
    processed: integer("processed").notNull().default(0),
    startedAt: timestamp("startedAt").notNull(),
    state: text("state")
      .$type<"running" | "paused" | "limit" | "done" | "stopped" | "failed">()
      .notNull(),
    truncated: boolean("truncated").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("mail_history_mailbox_idx").on(table.mailboxId, table.startedAt),
    uniqueIndex("mail_history_active_idx")
      .on(table.mailboxId)
      .where(sql`${table.state} not in ('done','stopped')`),
    check(
      "mail_history_limits_check",
      sql`${table.days} in (7,30,90) and ${table.maxMicroCents} > 0 and ${table.count} between 1 and 10000 and ${table.processed} between 0 and ${table.count}`
    ),
  ]
);

export const semanticIndexRequest = pgTable(
  "semanticIndexRequest",
  {
    attemptCount: integer("attemptCount").notNull().default(0),
    availableAt: timestamp("availableAt").notNull(),
    completedAt: timestamp("completedAt"),
    indexedSources: integer("indexedSources").notNull().default(0),
    kind: text("kind").$type<"memory" | "chat" | "mail">().notNull(),
    lastError: text("lastError"),
    leaseExpiresAt: timestamp("leaseExpiresAt"),
    leaseToken: text("leaseToken"),
    mailBackfillMessageIds: text("mailBackfillMessageIds").array(),
    mailBackfillStartedAt: timestamp("mailBackfillStartedAt"),
    mailImportPageToken: text("mailImportPageToken"),
    mailImportPendingIds: jsonb("mailImportPendingIds")
      .$type<string[]>()
      .notNull()
      .default([]),
    mailImportRequestedAt: timestamp("mailImportRequestedAt"),
    mailImportedAt: timestamp("mailImportedAt"),
    mailLiveSince: timestamp("mailLiveSince"),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    preparationPayer: text("preparationPayer").$type<
      "account" | "team" | "unlimited"
    >(),
    requestedAt: timestamp("requestedAt").notNull(),
    totalSources: integer("totalSources").notNull().default(0),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.mailboxId, table.kind] }),
    check(
      "semantic_index_request_kind_check",
      sql`${table.kind} in ('memory', 'chat', 'mail')`
    ),
    check(
      "semantic_index_request_count_check",
      sql`${table.attemptCount} >= 0 and ${table.indexedSources} >= 0 and ${table.totalSources} >= 0`
    ),
    check(
      "semantic_index_request_lease_check",
      sql`(${table.leaseToken} is null) = (${table.leaseExpiresAt} is null)`
    ),
    index("semantic_index_request_ready_mailbox_idx").on(
      sql`greatest(${table.availableAt}, ${table.leaseExpiresAt})`,
      table.mailboxId
    ),
    index("semantic_index_request_pending_idx").on(
      table.availableAt,
      table.leaseExpiresAt
    ),
    index("semantic_index_request_mailbox_kind_idx").on(
      table.mailboxId,
      table.kind
    ),
  ]
);

export const scheduledMailSend = pgTable(
  "scheduledMailSend",
  {
    createdAt: timestamp("createdAt", { withTimezone: true }).notNull(),
    deliveryKind: text("deliveryKind")
      .$type<"scheduled" | "undo">()
      .default("scheduled")
      .notNull(),
    draftRemovedAt: timestamp("draftRemovedAt", { withTimezone: true }),
    errorMessage: text("errorMessage"),
    id: text("id").primaryKey(),
    leaseToken: text("leaseToken"),
    leaseUntil: timestamp("leaseUntil", { withTimezone: true }),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    nextWakeAt: timestamp("nextWakeAt", { withTimezone: true }),
    payloadRetiredAt: timestamp("payloadRetiredAt", { withTimezone: true }),
    rawObjectBucket: text("rawObjectBucket").notNull(),
    rawObjectKey: text("rawObjectKey").notNull(),
    rawObjectProvider: text("rawObjectProvider").$type<"r2" | "s3">().notNull(),
    replySourceMessageId: text("replySourceMessageId"),
    requestHash: text("requestHash").notNull(),
    restoredDraftId: text("restoredDraftId"),
    sendAt: timestamp("sendAt", { withTimezone: true }).notNull(),
    sendOperationId: text("sendOperationId").notNull(),
    sentAt: timestamp("sentAt", { withTimezone: true }),
    sentMessageId: text("sentMessageId"),
    sourceDraftId: text("sourceDraftId"),
    sourceLocalId: text("sourceLocalId").notNull(),
    status: text("status").$type<ScheduledSendStatus>().notNull(),
    subject: text("subject").notNull(),
    timeZone: text("timeZone").notNull(),
    to: text("to").notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    unique("scheduled_mail_send_operation_unique").on(
      table.mailboxId,
      table.userId,
      table.sendOperationId
    ),
    index("scheduled_mail_send_owner_idx").on(
      table.userId,
      table.mailboxId,
      table.status,
      table.sendAt
    ),
    index("scheduled_mail_send_wake_idx").on(table.nextWakeAt),
    uniqueIndex("scheduled_mail_send_source_local_unique")
      .on(table.mailboxId, table.sourceLocalId)
      .where(
        sql`${table.status} in ('preparing', 'scheduled', 'sending', 'failed', 'uncertain')`
      ),
    uniqueIndex("scheduled_mail_send_source_draft_unique")
      .on(table.mailboxId, table.sourceDraftId)
      .where(
        sql`${table.status} in ('preparing', 'scheduled', 'sending', 'failed', 'uncertain')`
      ),
    check(
      "scheduled_mail_send_delivery_kind_check",
      sql`${table.deliveryKind} in ('scheduled', 'undo')`
    ),
    check(
      "scheduled_mail_send_status_check",
      sql`${table.status} in ('preparing', 'scheduled', 'sending', 'sent', 'failed', 'uncertain', 'cancelled')`
    ),
  ]
);

export const scheduledMailSendAbandonment = pgTable(
  "scheduledMailSendAbandonment",
  {
    createdAt: timestamp("createdAt", { withTimezone: true }).notNull(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    sendOperationId: text("sendOperationId").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({
      columns: [table.mailboxId, table.userId, table.sendOperationId],
    }),
  ]
);

export type CalendarBookingReservationStatus =
  | "reserved"
  | "creating"
  | "confirmed"
  | "failed"
  | "uncertain"
  | "cancelled";

export const calendarBookingLink = pgTable(
  "calendarBookingLink",
  {
    createdAt: timestamp("createdAt", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expiresAt", { withTimezone: true }).notNull(),
    id: text("id").primaryKey(),
    revokedAt: timestamp("revokedAt", { withTimezone: true }),
    scope: jsonb("scope").$type<unknown>().notNull(),
    title: text("title").notNull(),
    tokenHash: text("tokenHash").notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    unique("calendar_booking_link_token_unique").on(table.tokenHash),
    unique("calendar_booking_link_owner_unique").on(table.id, table.userId),
    index("calendar_booking_link_owner_created_idx").on(
      table.userId,
      table.createdAt
    ),
    index("calendar_booking_link_expiry_idx").on(table.expiresAt),
    check(
      "calendar_booking_link_token_hash_check",
      sql`${table.tokenHash} ~ '^[a-f0-9]{64}$'`
    ),
    check(
      "calendar_booking_link_scope_check",
      sql`jsonb_typeof(${table.scope}) = 'object'`
    ),
    check(
      "calendar_booking_link_title_check",
      sql`length(btrim(${table.title})) > 0 and length(${table.title}) <= 120`
    ),
    check(
      "calendar_booking_link_time_check",
      sql`${table.expiresAt} > ${table.createdAt}
        and ${table.updatedAt} >= ${table.createdAt}
        and (${table.revokedAt} is null or ${table.revokedAt} >= ${table.createdAt})`
    ),
  ]
);

export const calendarBookingReservation = pgTable(
  "calendarBookingReservation",
  {
    busyEnd: timestamp("busyEnd", { withTimezone: true }).notNull(),
    busyStart: timestamp("busyStart", { withTimezone: true }).notNull(),
    confirmedAt: timestamp("confirmedAt", { withTimezone: true }),
    createdAt: timestamp("createdAt", { withTimezone: true }).notNull(),
    effectStartedAt: timestamp("effectStartedAt", { withTimezone: true }),
    end: timestamp("end", { withTimezone: true }).notNull(),
    eventId: text("eventId"),
    id: text("id").primaryKey(),
    leaseToken: text("leaseToken"),
    leaseUntil: timestamp("leaseUntil", { withTimezone: true }),
    linkId: text("linkId").notNull(),
    requestHash: text("requestHash").notNull(),
    requestId: text("requestId").notNull(),
    start: timestamp("start", { withTimezone: true }).notNull(),
    status: text("status").$type<CalendarBookingReservationStatus>().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true }).notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    foreignKey({
      columns: [table.linkId, table.userId],
      foreignColumns: [calendarBookingLink.id, calendarBookingLink.userId],
      name: "calendar_booking_reservation_link_owner_fk",
    }).onDelete("no action"),
    unique("calendar_booking_reservation_request_unique").on(
      table.linkId,
      table.requestId
    ),
    index("calendar_booking_reservation_owner_busy_idx").on(
      table.userId,
      table.status,
      table.busyStart,
      table.busyEnd
    ),
    index("calendar_booking_reservation_link_created_idx").on(
      table.linkId,
      table.createdAt
    ),
    check(
      "calendar_booking_reservation_request_check",
      sql`${table.requestHash} ~ '^[a-f0-9]{64}$'
        and length(btrim(${table.requestId})) > 0
        and length(${table.requestId}) <= 255`
    ),
    check(
      "calendar_booking_reservation_bounds_check",
      sql`${table.start} < ${table.end}
        and ${table.busyStart} <= ${table.start}
        and ${table.busyEnd} >= ${table.end}`
    ),
    check(
      "calendar_booking_reservation_time_check",
      sql`${table.updatedAt} >= ${table.createdAt}
        and (${table.leaseUntil} is null or ${table.leaseUntil} > ${table.createdAt})
        and (${table.effectStartedAt} is null or ${table.effectStartedAt} >= ${table.createdAt})
        and (${table.confirmedAt} is null or ${table.confirmedAt} >= ${table.effectStartedAt})`
    ),
    check(
      "calendar_booking_reservation_state_check",
      sql`(
        ${table.status} = 'reserved'
        and ${table.leaseToken} is not null and length(btrim(${table.leaseToken})) > 0
        and ${table.leaseUntil} is not null
        and ${table.effectStartedAt} is null and ${table.confirmedAt} is null
        and ${table.eventId} is null
      ) or (
        ${table.status} in ('creating', 'uncertain')
        and ${table.leaseToken} is null and ${table.leaseUntil} is null
        and ${table.effectStartedAt} is not null and ${table.confirmedAt} is null
      ) or (
        ${table.status} = 'confirmed'
        and ${table.leaseToken} is null and ${table.leaseUntil} is null
        and ${table.effectStartedAt} is not null and ${table.confirmedAt} is not null
        and ${table.eventId} is not null and length(btrim(${table.eventId})) > 0
      ) or (
        ${table.status} in ('failed', 'cancelled')
        and ${table.leaseToken} is null and ${table.leaseUntil} is null
        and ${table.effectStartedAt} is null and ${table.confirmedAt} is null
        and ${table.eventId} is null
      )`
    ),
  ]
);

export const managementReadAuditEvent = pgTable(
  "managementReadAuditEvent",
  {
    actorUserId: text("actorUserId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    connectionId: text("connectionId"),
    createdAt: timestamp("createdAt", { withTimezone: true })
      .defaultNow()
      .notNull(),
    credentialId: text("credentialId").notNull(),
    id: text("id").primaryKey(),
    mailboxId: text("mailboxId"),
    operation: text("operation").notNull(),
    organizationId: text("organizationId"),
    outcome: text("outcome")
      .$type<"denied" | "failed" | "succeeded">()
      .notNull(),
  },
  (table) => [
    index("management_read_audit_actor_created_idx").on(
      table.actorUserId,
      table.createdAt
    ),
  ]
);

export const agentCredential = pgTable(
  "agentCredential",
  {
    allowPlatform: boolean("allowPlatform"),
    canSend: boolean("canSend").notNull().default(false),
    createdAt: timestamp("createdAt").notNull(),
    domainIds: jsonb("domainIds").$type<string[]>().notNull(),
    expiresAt: timestamp("expiresAt"),
    id: text("id").primaryKey(),
    keyHash: text("keyHash").unique(),
    memberId: text("memberId").references(() => member.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    operationId: text("operationId"),
    organizationId: text("organizationId")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    requestHash: text("requestHash"),
    revokedAt: timestamp("revokedAt"),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    uniqueIndex("agent_credential_operation_unique").on(
      table.organizationId,
      table.userId,
      table.operationId
    ),
    index("agent_credential_owner_idx").on(table.organizationId, table.userId),
    index("agent_credential_member_idx").on(table.memberId),
  ]
);

export const agentInbox = pgTable(
  "agentInbox",
  {
    createdAt: timestamp("createdAt").notNull(),
    credentialId: text("credentialId").notNull(),
    domainId: text("domainId"),
    emailAddress: text("emailAddress").unique(),
    expiresAt: timestamp("expiresAt"),
    id: text("id").primaryKey(),
    mailboxId: text("mailboxId")
      .unique()
      .references(() => mailbox.id, { onDelete: "set null" }),
    operationId: text("operationId").notNull(),
    organizationId: text("organizationId").notNull(),
    requestHash: text("requestHash").notNull(),
    retiredAt: timestamp("retiredAt"),
  },
  (table) => [
    check(
      "agent_inbox_reservation_check",
      sql`${table.emailAddress} is not null or (${table.mailboxId} is null and ${table.domainId} is not null)`
    ),
    unique("agent_inbox_operation_unique").on(
      table.credentialId,
      table.operationId
    ),
    index("agent_inbox_org_created_idx").on(
      table.organizationId,
      table.createdAt
    ),
  ]
);

export type MailWebhookFields = {
  attachments: boolean;
  body: boolean;
  link: boolean;
  sender: boolean;
  subject: boolean;
};

export const mailWebhook = pgTable(
  "mailWebhook",
  {
    createdAt: timestamp("createdAt").notNull(),
    encryptedUrl: text("encryptedUrl").notNull(),
    failed: boolean("failed").notNull().default(false),
    fields: jsonb("fields").$type<MailWebhookFields>().notNull(),
    id: text("id").primaryKey(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    provider: text("provider").$type<"discord" | "slack">().notNull(),
    userId: text("userId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    unique("mail_webhook_destination").on(table.mailboxId, table.provider),
    index("mail_webhook_user_idx").on(table.userId),
    check(
      "mail_webhook_provider_check",
      sql`${table.provider} in ('slack', 'discord')`
    ),
  ]
);

export const mailWebhookDelivery = pgTable(
  "mailWebhookDelivery",
  {
    attempts: integer("attempts").notNull().default(0),
    createdAt: timestamp("createdAt").notNull(),
    dueAt: timestamp("dueAt"),
    messageId: text("messageId").notNull(),
    webhookId: text("webhookId")
      .notNull()
      .references(() => mailWebhook.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.webhookId, table.messageId] }),
    index("mail_webhook_pending_idx")
      .on(table.webhookId, table.dueAt)
      .where(sql`${table.dueAt} is not null`),
    index("mail_webhook_retention_idx").on(table.createdAt),
  ]
);

export const agentWebhook = pgTable(
  "agentWebhook",
  {
    createdAt: timestamp("createdAt").notNull(),
    credentialId: text("credentialId")
      .notNull()
      .references(() => agentCredential.id, { onDelete: "cascade" }),
    encryptedEndpoint: text("encryptedEndpoint").notNull(),
    id: text("id").primaryKey(),
    mailboxId: text("mailboxId")
      .notNull()
      .unique()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    skippedEvents: integer("skippedEvents"),
  },
  (table) => [index("agent_webhook_credential_idx").on(table.credentialId)]
);

export const agentWebhookDelivery = pgTable(
  "agentWebhookDelivery",
  {
    attempts: integer("attempts").notNull().default(0),
    dueAt: timestamp("dueAt").notNull(),
    id: text("id").primaryKey(),
    messageId: text("messageId")
      .notNull()
      .references(() => managedMailMessage.id, { onDelete: "cascade" }),
    webhookId: text("webhookId")
      .notNull()
      .references(() => agentWebhook.id, { onDelete: "cascade" }),
  },
  (table) => [
    unique("agent_webhook_delivery_unique").on(
      table.webhookId,
      table.messageId
    ),
    index("agent_webhook_delivery_due_idx").on(table.dueAt),
    index("agent_webhook_delivery_head_idx").on(
      table.webhookId,
      table.dueAt,
      table.id
    ),
    index("agent_webhook_delivery_message_idx").on(table.messageId),
  ]
);

export const mcpEventSubscription = pgTable(
  "mcpEventSubscription",
  {
    consentId: text("consentId")
      .notNull()
      .references(() => oauthConsent.id, { onDelete: "cascade" }),
    createdAt: timestamp("createdAt").notNull(),
    encryptedEndpoint: text("encryptedEndpoint").notNull(),
    expiresAt: timestamp("expiresAt"),
    id: text("id").primaryKey(),
    lastFailureAt: timestamp("lastFailureAt"),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    verifiedAt: timestamp("verifiedAt").notNull(),
  },
  (table) => [
    index("mcp_event_consent_idx").on(table.consentId),
    index("mcp_event_mailbox_idx").on(table.mailboxId),
    index("mcp_event_expiry_idx").on(table.expiresAt),
  ]
);

export const mcpEventDelivery = pgTable(
  "mcpEventDelivery",
  {
    attempts: integer("attempts").notNull().default(0),
    dueAt: timestamp("dueAt").notNull(),
    id: text("id").primaryKey(),
    messageId: text("messageId").notNull(),
    queuedAt: timestamp("queuedAt"),
    receivedAt: timestamp("receivedAt").notNull(),
    subscriptionId: text("subscriptionId")
      .notNull()
      .references(() => mcpEventSubscription.id, { onDelete: "cascade" }),
    threadId: text("threadId").notNull(),
  },
  (table) => [
    unique("mcp_event_message_unique").on(
      table.subscriptionId,
      table.messageId
    ),
    index("mcp_event_head_idx").on(
      table.subscriptionId,
      table.attempts.desc(),
      table.dueAt,
      table.id
    ),
  ]
);

export const tables = {
  account,
  agentCredential,
  agentInbox,
  agentWebhook,
  agentWebhookDelivery,
  aiGeneratedMailBody,
  aiMemory,
  aiMemoryChangeSet,
  aiMemoryIndexJob,
  aiMemoryMailboxState,
  aiMemoryScopeConfig,
  apikey,
  billingAccountSettings,
  billingCreditUsageEvent,
  billingEntitlementOverride,
  billingSubscription,
  calendarBookingLink,
  calendarBookingReservation,
  chat,
  chatMessage,
  connectorCredential,
  connectorOAuthState,
  dailyBriefEdition,
  dailyBriefFeedback,
  dailyBriefSettings,
  gmailAutoLabelEvent,
  gmailAutoLabelSettings,
  gmailCaptureState,
  gmailCapturedMessage,
  gmailCredential,
  gmailLabel,
  gmailLive,
  gmailLivePermit,
  gmailMessageOpenTracking,
  gmailOAuthState,
  gmailUsefulDetail,
  gmailUsefulDetailEvent,
  gmailUsefulDetailFeedback,
  gmailUsefulDetailSettings,
  gmailWatchState,
  invitation,
  mailAutoLabelFeedback,
  mailAutomationMemoryProfile,
  mailDomain,
  mailDomainCleanup,
  mailDomainConnectAttempt,
  mailImportanceAttempt,
  mailMessageImportance,
  mailPlacementOperation,
  mailSnippet,
  mailSnooze,
  mailSnoozeOperation,
  mailWebhook,
  mailWebhookDelivery,
  mailbox,
  mailboxAction,
  mailboxActionExternalEffect,
  mailboxActionRevision,
  mailboxActionRun,
  mailboxActionRunFrame,
  mailboxActionStepRun,
  mailboxAgentEffect,
  mailboxAgentRevision,
  mailboxAgentRun,
  mailboxAgentSetting,
  mailboxAutomationSettings,
  mailboxDivisionGrant,
  mailboxGrant,
  mailboxPersonalAgentSetting,
  mailboxQuickAction,
  mailboxVerificationCode,
  managedImapAuditEvent,
  managedImapCredential,
  managedImapSession,
  managedMailAttachment,
  managedMailLabel,
  managedMailMessage,
  managedMailMessageLabel,
  managedMailRule,
  managedMailRuleApplication,
  managedMailRuleBackfill,
  managedMailRuleRun,
  managedMailboxImapSettings,
  managementReadAuditEvent,
  mcpEventDelivery,
  mcpEventSubscription,
  member,
  oauthAccessToken,
  oauthClient,
  oauthClientAssertion,
  oauthClientResource,
  oauthConsent,
  oauthRefreshToken,
  oauthResource,
  organization,
  organizationApiMailAttachment,
  organizationApiMailMessage,
  organizationDivision,
  organizationDivisionMember,
  organizationMailDeliveryEvent,
  organizationMailDeliveryRecipient,
  organizationMailOpenEvent,
  organizationMailRecipientSuppression,
  organizationMailSendIdempotency,
  organizationMailSuppressionAudit,
  organizationMailTrackingSettings,
  organizationMailUsageAlertEvent,
  organizationMailUsageEvent,
  organizationMailUsageSettings,
  passkey,
  personalGmailAdmission,
  personalGmailOwnership,
  personalGmailReconciliation,
  platformAdmin,
  rateLimitBucket,
  scheduledMailSend,
  scheduledMailSendAbandonment,
  semanticEmbedding,
  semanticIndexRequest,
  semanticSearchLease,
  session,
  stagingAccess,
  user,
  userAiContext,
  userAiContextEvent,
  verification,
  waitlistAccessNotice,
  waitlistSettingRevision,
  waitlistSignup,
};

export const authRelations = defineRelations(tables, (r) => ({
  account: {
    user: r.one.user({
      from: r.account.userId,
      optional: false,
      to: r.user.id,
    }),
  },
  aiMemory: {
    mailbox: r.one.mailbox({
      from: r.aiMemory.mailboxId,
      optional: true,
      to: r.mailbox.id,
    }),
    user: r.one.user({
      from: r.aiMemory.userId,
      optional: true,
      to: r.user.id,
    }),
  },
  aiMemoryChangeSet: {
    mailbox: r.one.mailbox({
      from: r.aiMemoryChangeSet.mailboxId,
      optional: true,
      to: r.mailbox.id,
    }),
    user: r.one.user({
      from: r.aiMemoryChangeSet.userId,
      optional: false,
      to: r.user.id,
    }),
  },
  aiMemoryScopeConfig: {
    mailbox: r.one.mailbox({
      from: r.aiMemoryScopeConfig.mailboxId,
      optional: true,
      to: r.mailbox.id,
    }),
    user: r.one.user({
      from: r.aiMemoryScopeConfig.userId,
      optional: true,
      to: r.user.id,
    }),
  },
  billingCreditUsageEvent: {
    organization: r.one.organization({
      from: r.billingCreditUsageEvent.organizationId,
      optional: false,
      to: r.organization.id,
    }),
    user: r.one.user({
      from: r.billingCreditUsageEvent.userId,
      optional: true,
      to: r.user.id,
    }),
  },
  billingSubscription: {
    organization: r.one.organization({
      from: r.billingSubscription.organizationId,
      optional: true,
      to: r.organization.id,
    }),
    user: r.one.user({
      from: r.billingSubscription.userId,
      optional: false,
      to: r.user.id,
    }),
  },
  chat: {
    mailbox: r.one.mailbox({
      from: r.chat.mailboxId,
      optional: false,
      to: r.mailbox.id,
    }),
    messages: r.many.chatMessage({ from: r.chat.id, to: r.chatMessage.chatId }),
    user: r.one.user({
      from: r.chat.userId,
      optional: false,
      to: r.user.id,
    }),
  },
  chatMessage: {
    chat: r.one.chat({
      from: r.chatMessage.chatId,
      optional: false,
      to: r.chat.id,
    }),
    user: r.one.user({
      from: r.chatMessage.userId,
      optional: false,
      to: r.user.id,
    }),
  },
  connectorCredential: {
    actionExternalEffects: r.many.mailboxActionExternalEffect({
      from: r.connectorCredential.id,
      to: r.mailboxActionExternalEffect.connectorCredentialId,
    }),
    user: r.one.user({
      from: r.connectorCredential.userId,
      optional: false,
      to: r.user.id,
    }),
  },
  connectorOAuthState: {
    user: r.one.user({
      from: r.connectorOAuthState.userId,
      optional: false,
      to: r.user.id,
    }),
  },
  gmailAutoLabelEvent: {
    mailbox: r.one.mailbox({
      from: r.gmailAutoLabelEvent.mailboxId,
      optional: false,
      to: r.mailbox.id,
    }),
  },
  gmailAutoLabelSettings: {
    mailbox: r.one.mailbox({
      from: r.gmailAutoLabelSettings.mailboxId,
      optional: false,
      to: r.mailbox.id,
    }),
  },
  gmailCredential: {
    mailbox: r.one.mailbox({
      from: r.gmailCredential.mailboxId,
      optional: false,
      to: r.mailbox.id,
    }),
  },
  gmailLabel: {
    mailbox: r.one.mailbox({
      from: r.gmailLabel.mailboxId,
      optional: false,
      to: r.mailbox.id,
    }),
  },
  gmailOAuthState: {
    mailbox: r.one.mailbox({
      from: r.gmailOAuthState.mailboxId,
      optional: true,
      to: r.mailbox.id,
    }),
    organization: r.one.organization({
      from: r.gmailOAuthState.organizationId,
      optional: false,
      to: r.organization.id,
    }),
    user: r.one.user({
      from: r.gmailOAuthState.userId,
      optional: false,
      to: r.user.id,
    }),
  },
  gmailUsefulDetail: {
    mailbox: r.one.mailbox({
      from: r.gmailUsefulDetail.mailboxId,
      optional: false,
      to: r.mailbox.id,
    }),
  },
  gmailUsefulDetailEvent: {
    mailbox: r.one.mailbox({
      from: r.gmailUsefulDetailEvent.mailboxId,
      optional: false,
      to: r.mailbox.id,
    }),
  },
  gmailUsefulDetailFeedback: {
    mailbox: r.one.mailbox({
      from: r.gmailUsefulDetailFeedback.mailboxId,
      optional: false,
      to: r.mailbox.id,
    }),
  },
  gmailUsefulDetailSettings: {
    mailbox: r.one.mailbox({
      from: r.gmailUsefulDetailSettings.mailboxId,
      optional: false,
      to: r.mailbox.id,
    }),
  },
  gmailWatchState: {
    mailbox: r.one.mailbox({
      from: r.gmailWatchState.mailboxId,
      optional: false,
      to: r.mailbox.id,
    }),
  },
  invitation: {
    inviter: r.one.user({
      from: r.invitation.inviterId,
      optional: false,
      to: r.user.id,
    }),
    organization: r.one.organization({
      from: r.invitation.organizationId,
      optional: false,
      to: r.organization.id,
    }),
  },
  mailAutoLabelFeedback: {
    mailbox: r.one.mailbox({
      from: r.mailAutoLabelFeedback.mailboxId,
      optional: false,
      to: r.mailbox.id,
    }),
    user: r.one.user({
      from: r.mailAutoLabelFeedback.createdByUserId,
      optional: true,
      to: r.user.id,
    }),
  },
  mailAutomationMemoryProfile: {
    mailbox: r.one.mailbox({
      from: r.mailAutomationMemoryProfile.mailboxId,
      optional: false,
      to: r.mailbox.id,
    }),
  },
  mailDomain: {
    connectAttempts: r.many.mailDomainConnectAttempt({
      from: r.mailDomain.id,
      to: r.mailDomainConnectAttempt.domainId,
    }),
    modeUpdatedBy: r.one.user({
      from: r.mailDomain.modeUpdatedByUserId,
      optional: true,
      to: r.user.id,
    }),
    organization: r.one.organization({
      from: r.mailDomain.organizationId,
      optional: false,
      to: r.organization.id,
    }),
  },
  mailDomainConnectAttempt: {
    domain: r.one.mailDomain({
      from: r.mailDomainConnectAttempt.domainId,
      optional: false,
      to: r.mailDomain.id,
    }),
    organization: r.one.organization({
      from: r.mailDomainConnectAttempt.organizationId,
      optional: false,
      to: r.organization.id,
    }),
    user: r.one.user({
      from: r.mailDomainConnectAttempt.userId,
      optional: false,
      to: r.user.id,
    }),
  },
  mailSnippet: {
    mailbox: r.one.mailbox({
      from: r.mailSnippet.mailboxId,
      optional: false,
      to: r.mailbox.id,
    }),
  },
  mailbox: {
    actionRuns: r.many.mailboxActionRun({
      from: r.mailbox.id,
      to: r.mailboxActionRun.mailboxId,
    }),
    actions: r.many.mailboxAction({
      from: r.mailbox.id,
      to: r.mailboxAction.mailboxId,
    }),
    aiMemories: r.many.aiMemory({
      from: r.mailbox.id,
      to: r.aiMemory.mailboxId,
    }),
    aiMemoryChangeSets: r.many.aiMemoryChangeSet({
      from: r.mailbox.id,
      to: r.aiMemoryChangeSet.mailboxId,
    }),
    aiMemoryScopeConfigs: r.many.aiMemoryScopeConfig({
      from: r.mailbox.id,
      to: r.aiMemoryScopeConfig.mailboxId,
    }),
    autoLabelFeedback: r.many.mailAutoLabelFeedback({
      from: r.mailbox.id,
      to: r.mailAutoLabelFeedback.mailboxId,
    }),
    automationMemoryProfiles: r.many.mailAutomationMemoryProfile({
      from: r.mailbox.id,
      to: r.mailAutomationMemoryProfile.mailboxId,
    }),
    automationSettings: r.one.mailboxAutomationSettings({
      from: r.mailbox.id,
      optional: true,
      to: r.mailboxAutomationSettings.mailboxId,
    }),
    chats: r.many.chat({ from: r.mailbox.id, to: r.chat.mailboxId }),
    division: r.one.organizationDivision({
      from: r.mailbox.divisionId,
      optional: true,
      to: r.organizationDivision.id,
    }),
    divisionGrants: r.many.mailboxDivisionGrant({
      from: r.mailbox.id,
      to: r.mailboxDivisionGrant.mailboxId,
    }),
    gmailAutoLabelEvents: r.many.gmailAutoLabelEvent({
      from: r.mailbox.id,
      to: r.gmailAutoLabelEvent.mailboxId,
    }),
    gmailAutoLabelSettings: r.one.gmailAutoLabelSettings({
      from: r.mailbox.id,
      optional: true,
      to: r.gmailAutoLabelSettings.mailboxId,
    }),
    gmailCredential: r.one.gmailCredential({
      from: r.mailbox.id,
      optional: true,
      to: r.gmailCredential.mailboxId,
    }),
    gmailLabels: r.many.gmailLabel({
      from: r.mailbox.id,
      to: r.gmailLabel.mailboxId,
    }),
    gmailUsefulDetailEvents: r.many.gmailUsefulDetailEvent({
      from: r.mailbox.id,
      to: r.gmailUsefulDetailEvent.mailboxId,
    }),
    gmailUsefulDetailFeedback: r.many.gmailUsefulDetailFeedback({
      from: r.mailbox.id,
      to: r.gmailUsefulDetailFeedback.mailboxId,
    }),
    gmailUsefulDetailSettings: r.one.gmailUsefulDetailSettings({
      from: r.mailbox.id,
      optional: true,
      to: r.gmailUsefulDetailSettings.mailboxId,
    }),
    gmailUsefulDetails: r.many.gmailUsefulDetail({
      from: r.mailbox.id,
      to: r.gmailUsefulDetail.mailboxId,
    }),
    gmailWatchState: r.one.gmailWatchState({
      from: r.mailbox.id,
      optional: true,
      to: r.gmailWatchState.mailboxId,
    }),
    grants: r.many.mailboxGrant({
      from: r.mailbox.id,
      to: r.mailboxGrant.mailboxId,
    }),
    managedAttachments: r.many.managedMailAttachment({
      from: r.mailbox.id,
      to: r.managedMailAttachment.mailboxId,
    }),
    managedLabels: r.many.managedMailLabel({
      from: r.mailbox.id,
      to: r.managedMailLabel.mailboxId,
    }),
    managedMessages: r.many.managedMailMessage({
      from: r.mailbox.id,
      to: r.managedMailMessage.mailboxId,
    }),
    managedRules: r.many.managedMailRule({
      from: r.mailbox.id,
      to: r.managedMailRule.mailboxId,
    }),
    organization: r.one.organization({
      from: r.mailbox.organizationId,
      optional: true,
      to: r.organization.id,
    }),
    owner: r.one.user({
      from: r.mailbox.ownerUserId,
      optional: true,
      to: r.user.id,
    }),
    snippets: r.many.mailSnippet({
      from: r.mailbox.id,
      to: r.mailSnippet.mailboxId,
    }),
    userAiContextEvents: r.many.userAiContextEvent({
      from: r.mailbox.id,
      to: r.userAiContextEvent.mailboxId,
    }),
    verificationCodes: r.many.mailboxVerificationCode({
      from: r.mailbox.id,
      to: r.mailboxVerificationCode.mailboxId,
    }),
  },
  mailboxAction: {
    creator: r.one.user({
      from: r.mailboxAction.createdByUserId,
      optional: true,
      to: r.user.id,
    }),
    externalEffects: r.many.mailboxActionExternalEffect({
      from: r.mailboxAction.id,
      to: r.mailboxActionExternalEffect.actionId,
    }),
    mailbox: r.one.mailbox({
      from: r.mailboxAction.mailboxId,
      optional: false,
      to: r.mailbox.id,
    }),
    organization: r.one.organization({
      from: r.mailboxAction.organizationId,
      optional: false,
      to: r.organization.id,
    }),
    revisions: r.many.mailboxActionRevision({
      from: r.mailboxAction.id,
      to: r.mailboxActionRevision.actionId,
    }),
    runs: r.many.mailboxActionRun({
      from: r.mailboxAction.id,
      to: r.mailboxActionRun.actionId,
    }),
  },
  mailboxActionExternalEffect: {
    action: r.one.mailboxAction({
      from: r.mailboxActionExternalEffect.actionId,
      optional: false,
      to: r.mailboxAction.id,
    }),
    connectorCredential: r.one.connectorCredential({
      from: r.mailboxActionExternalEffect.connectorCredentialId,
      optional: true,
      to: r.connectorCredential.id,
    }),
    revision: r.one.mailboxActionRevision({
      from: r.mailboxActionExternalEffect.revisionId,
      optional: false,
      to: r.mailboxActionRevision.id,
    }),
    run: r.one.mailboxActionRun({
      from: r.mailboxActionExternalEffect.runId,
      optional: false,
      to: r.mailboxActionRun.id,
    }),
    step: r.one.mailboxActionStepRun({
      from: r.mailboxActionExternalEffect.stepRunId,
      optional: true,
      to: r.mailboxActionStepRun.id,
    }),
  },
  mailboxActionRevision: {
    action: r.one.mailboxAction({
      from: r.mailboxActionRevision.actionId,
      optional: false,
      to: r.mailboxAction.id,
    }),
    creator: r.one.user({
      from: r.mailboxActionRevision.createdByUserId,
      optional: true,
      to: r.user.id,
    }),
    runs: r.many.mailboxActionRun({
      from: r.mailboxActionRevision.id,
      to: r.mailboxActionRun.revisionId,
    }),
  },
  mailboxActionRun: {
    action: r.one.mailboxAction({
      from: r.mailboxActionRun.actionId,
      optional: false,
      to: r.mailboxAction.id,
    }),
    frames: r.many.mailboxActionRunFrame({
      from: r.mailboxActionRun.id,
      to: r.mailboxActionRunFrame.runId,
    }),
    mailbox: r.one.mailbox({
      from: r.mailboxActionRun.mailboxId,
      optional: false,
      to: r.mailbox.id,
    }),
    organization: r.one.organization({
      from: r.mailboxActionRun.organizationId,
      optional: false,
      to: r.organization.id,
    }),
    revision: r.one.mailboxActionRevision({
      from: r.mailboxActionRun.revisionId,
      optional: false,
      to: r.mailboxActionRevision.id,
    }),
    steps: r.many.mailboxActionStepRun({
      from: r.mailboxActionRun.id,
      to: r.mailboxActionStepRun.runId,
    }),
  },
  mailboxActionRunFrame: {
    run: r.one.mailboxActionRun({
      from: r.mailboxActionRunFrame.runId,
      optional: false,
      to: r.mailboxActionRun.id,
    }),
    steps: r.many.mailboxActionStepRun({
      from: r.mailboxActionRunFrame.id,
      to: r.mailboxActionStepRun.frameId,
    }),
  },
  mailboxActionStepRun: {
    externalEffects: r.many.mailboxActionExternalEffect({
      from: r.mailboxActionStepRun.id,
      to: r.mailboxActionExternalEffect.stepRunId,
    }),
    frame: r.one.mailboxActionRunFrame({
      from: r.mailboxActionStepRun.frameId,
      optional: true,
      to: r.mailboxActionRunFrame.id,
    }),
    run: r.one.mailboxActionRun({
      from: r.mailboxActionStepRun.runId,
      optional: false,
      to: r.mailboxActionRun.id,
    }),
  },
  mailboxAutomationSettings: {
    mailbox: r.one.mailbox({
      from: r.mailboxAutomationSettings.mailboxId,
      optional: false,
      to: r.mailbox.id,
    }),
  },
  mailboxDivisionGrant: {
    division: r.one.organizationDivision({
      from: r.mailboxDivisionGrant.divisionId,
      optional: false,
      to: r.organizationDivision.id,
    }),
    mailbox: r.one.mailbox({
      from: r.mailboxDivisionGrant.mailboxId,
      optional: false,
      to: r.mailbox.id,
    }),
  },
  mailboxGrant: {
    mailbox: r.one.mailbox({
      from: r.mailboxGrant.mailboxId,
      optional: false,
      to: r.mailbox.id,
    }),
    user: r.one.user({
      from: r.mailboxGrant.userId,
      optional: false,
      to: r.user.id,
    }),
  },
  mailboxVerificationCode: {
    mailbox: r.one.mailbox({
      from: r.mailboxVerificationCode.mailboxId,
      optional: false,
      to: r.mailbox.id,
    }),
  },
  managedMailAttachment: {
    mailbox: r.one.mailbox({
      from: r.managedMailAttachment.mailboxId,
      optional: false,
      to: r.mailbox.id,
    }),
    message: r.one.managedMailMessage({
      from: r.managedMailAttachment.messageId,
      optional: false,
      to: r.managedMailMessage.id,
    }),
  },
  managedMailLabel: {
    assignments: r.many.managedMailMessageLabel({
      from: r.managedMailLabel.id,
      to: r.managedMailMessageLabel.labelId,
    }),
    mailbox: r.one.mailbox({
      from: r.managedMailLabel.mailboxId,
      optional: false,
      to: r.mailbox.id,
    }),
  },
  managedMailMessage: {
    attachments: r.many.managedMailAttachment({
      from: r.managedMailMessage.id,
      to: r.managedMailAttachment.messageId,
    }),
    labels: r.many.managedMailMessageLabel({
      from: r.managedMailMessage.id,
      to: r.managedMailMessageLabel.messageId,
    }),
    mailbox: r.one.mailbox({
      from: r.managedMailMessage.mailboxId,
      optional: false,
      to: r.mailbox.id,
    }),
  },
  managedMailMessageLabel: {
    label: r.one.managedMailLabel({
      from: r.managedMailMessageLabel.labelId,
      optional: false,
      to: r.managedMailLabel.id,
    }),
    message: r.one.managedMailMessage({
      from: r.managedMailMessageLabel.messageId,
      optional: false,
      to: r.managedMailMessage.id,
    }),
    rule: r.one.managedMailRule({
      from: r.managedMailMessageLabel.ruleId,
      optional: true,
      to: r.managedMailRule.id,
    }),
  },
  managedMailRule: {
    applications: r.many.managedMailRuleApplication({
      from: r.managedMailRule.id,
      to: r.managedMailRuleApplication.ruleId,
    }),
    backfills: r.many.managedMailRuleBackfill({
      from: r.managedMailRule.id,
      to: r.managedMailRuleBackfill.ruleId,
    }),
    mailbox: r.one.mailbox({
      from: r.managedMailRule.mailboxId,
      optional: false,
      to: r.mailbox.id,
    }),
  },
  member: {
    divisionMemberships: r.many.organizationDivisionMember({
      from: r.member.id,
      to: r.organizationDivisionMember.memberId,
    }),
    organization: r.one.organization({
      from: r.member.organizationId,
      optional: false,
      to: r.organization.id,
    }),
    user: r.one.user({
      from: r.member.userId,
      optional: false,
      to: r.user.id,
    }),
  },
  organization: {
    billingCreditUsageEvents: r.many.billingCreditUsageEvent({
      from: r.organization.id,
      to: r.billingCreditUsageEvent.organizationId,
    }),
    billingSubscriptions: r.many.billingSubscription({
      from: r.organization.id,
      to: r.billingSubscription.organizationId,
    }),
    divisions: r.many.organizationDivision({
      from: r.organization.id,
      to: r.organizationDivision.organizationId,
    }),
    gmailOAuthStates: r.many.gmailOAuthState({
      from: r.organization.id,
      to: r.gmailOAuthState.organizationId,
    }),
    invitations: r.many.invitation({
      from: r.organization.id,
      to: r.invitation.organizationId,
    }),
    mailDomainConnectAttempts: r.many.mailDomainConnectAttempt({
      from: r.organization.id,
      to: r.mailDomainConnectAttempt.organizationId,
    }),
    mailDomains: r.many.mailDomain({
      from: r.organization.id,
      to: r.mailDomain.organizationId,
    }),
    mailboxActionRuns: r.many.mailboxActionRun({
      from: r.organization.id,
      to: r.mailboxActionRun.organizationId,
    }),
    mailboxActions: r.many.mailboxAction({
      from: r.organization.id,
      to: r.mailboxAction.organizationId,
    }),
    mailboxes: r.many.mailbox({
      from: r.organization.id,
      to: r.mailbox.organizationId,
    }),
    members: r.many.member({
      from: r.organization.id,
      to: r.member.organizationId,
    }),
    organizationApiMailAttachments: r.many.organizationApiMailAttachment({
      from: r.organization.id,
      to: r.organizationApiMailAttachment.organizationId,
    }),
    organizationApiMailMessages: r.many.organizationApiMailMessage({
      from: r.organization.id,
      to: r.organizationApiMailMessage.organizationId,
    }),
    organizationMailDeliveryEvents: r.many.organizationMailDeliveryEvent({
      from: r.organization.id,
      to: r.organizationMailDeliveryEvent.organizationId,
    }),
    organizationMailDeliveryRecipients:
      r.many.organizationMailDeliveryRecipient({
        from: r.organization.id,
        to: r.organizationMailDeliveryRecipient.organizationId,
      }),
    organizationMailOpenEvents: r.many.organizationMailOpenEvent({
      from: r.organization.id,
      to: r.organizationMailOpenEvent.organizationId,
    }),
    organizationMailRecipientSuppressions:
      r.many.organizationMailRecipientSuppression({
        from: r.organization.id,
        to: r.organizationMailRecipientSuppression.organizationId,
      }),
    organizationMailSendIdempotency: r.many.organizationMailSendIdempotency({
      from: r.organization.id,
      to: r.organizationMailSendIdempotency.organizationId,
    }),
    organizationMailSuppressionAudits: r.many.organizationMailSuppressionAudit({
      from: r.organization.id,
      to: r.organizationMailSuppressionAudit.organizationId,
    }),
    organizationMailTrackingSettings: r.one.organizationMailTrackingSettings({
      from: r.organization.id,
      optional: true,
      to: r.organizationMailTrackingSettings.organizationId,
    }),
    organizationMailUsageAlertEvents: r.many.organizationMailUsageAlertEvent({
      from: r.organization.id,
      to: r.organizationMailUsageAlertEvent.organizationId,
    }),
    organizationMailUsageEvents: r.many.organizationMailUsageEvent({
      from: r.organization.id,
      to: r.organizationMailUsageEvent.organizationId,
    }),
    organizationMailUsageSettings: r.one.organizationMailUsageSettings({
      from: r.organization.id,
      optional: true,
      to: r.organizationMailUsageSettings.organizationId,
    }),
    userAiContextEvents: r.many.userAiContextEvent({
      from: r.organization.id,
      to: r.userAiContextEvent.organizationId,
    }),
  },
  organizationApiMailAttachment: {
    message: r.one.organizationApiMailMessage({
      from: r.organizationApiMailAttachment.messageId,
      optional: false,
      to: r.organizationApiMailMessage.id,
    }),
    organization: r.one.organization({
      from: r.organizationApiMailAttachment.organizationId,
      optional: false,
      to: r.organization.id,
    }),
  },
  organizationApiMailMessage: {
    attachments: r.many.organizationApiMailAttachment({
      from: r.organizationApiMailMessage.id,
      to: r.organizationApiMailAttachment.messageId,
    }),
    organization: r.one.organization({
      from: r.organizationApiMailMessage.organizationId,
      optional: false,
      to: r.organization.id,
    }),
  },
  organizationDivision: {
    mailboxGrants: r.many.mailboxDivisionGrant({
      from: r.organizationDivision.id,
      to: r.mailboxDivisionGrant.divisionId,
    }),
    mailboxes: r.many.mailbox({
      from: r.organizationDivision.id,
      to: r.mailbox.divisionId,
    }),
    members: r.many.organizationDivisionMember({
      from: r.organizationDivision.id,
      to: r.organizationDivisionMember.divisionId,
    }),
    organization: r.one.organization({
      from: r.organizationDivision.organizationId,
      optional: false,
      to: r.organization.id,
    }),
  },
  organizationDivisionMember: {
    division: r.one.organizationDivision({
      from: r.organizationDivisionMember.divisionId,
      optional: false,
      to: r.organizationDivision.id,
    }),
    member: r.one.member({
      from: r.organizationDivisionMember.memberId,
      optional: false,
      to: r.member.id,
    }),
  },
  organizationMailDeliveryEvent: {
    organization: r.one.organization({
      from: r.organizationMailDeliveryEvent.organizationId,
      optional: false,
      to: r.organization.id,
    }),
  },
  organizationMailDeliveryRecipient: {
    organization: r.one.organization({
      from: r.organizationMailDeliveryRecipient.organizationId,
      optional: false,
      to: r.organization.id,
    }),
  },
  organizationMailOpenEvent: {
    organization: r.one.organization({
      from: r.organizationMailOpenEvent.organizationId,
      optional: false,
      to: r.organization.id,
    }),
  },
  organizationMailRecipientSuppression: {
    organization: r.one.organization({
      from: r.organizationMailRecipientSuppression.organizationId,
      optional: false,
      to: r.organization.id,
    }),
  },
  organizationMailSendIdempotency: {
    organization: r.one.organization({
      from: r.organizationMailSendIdempotency.organizationId,
      optional: false,
      to: r.organization.id,
    }),
  },
  organizationMailSuppressionAudit: {
    organization: r.one.organization({
      from: r.organizationMailSuppressionAudit.organizationId,
      optional: false,
      to: r.organization.id,
    }),
  },
  organizationMailTrackingSettings: {
    organization: r.one.organization({
      from: r.organizationMailTrackingSettings.organizationId,
      optional: false,
      to: r.organization.id,
    }),
  },
  organizationMailUsageAlertEvent: {
    organization: r.one.organization({
      from: r.organizationMailUsageAlertEvent.organizationId,
      optional: false,
      to: r.organization.id,
    }),
  },
  organizationMailUsageEvent: {
    organization: r.one.organization({
      from: r.organizationMailUsageEvent.organizationId,
      optional: false,
      to: r.organization.id,
    }),
  },
  organizationMailUsageSettings: {
    organization: r.one.organization({
      from: r.organizationMailUsageSettings.organizationId,
      optional: false,
      to: r.organization.id,
    }),
  },
  passkey: {
    user: r.one.user({
      from: r.passkey.userId,
      optional: false,
      to: r.user.id,
    }),
  },
  session: {
    activeOrganization: r.one.organization({
      from: r.session.activeOrganizationId,
      optional: true,
      to: r.organization.id,
    }),
    user: r.one.user({
      from: r.session.userId,
      optional: false,
      to: r.user.id,
    }),
  },
  user: {
    accounts: r.many.account({ from: r.user.id, to: r.account.userId }),
    aiContext: r.one.userAiContext({
      from: r.user.id,
      to: r.userAiContext.userId,
    }),
    aiContextEvents: r.many.userAiContextEvent({
      from: r.user.id,
      to: r.userAiContextEvent.userId,
    }),
    aiMemories: r.many.aiMemory({ from: r.user.id, to: r.aiMemory.userId }),
    aiMemoryChangeSets: r.many.aiMemoryChangeSet({
      from: r.user.id,
      to: r.aiMemoryChangeSet.userId,
    }),
    aiMemoryScopeConfigs: r.many.aiMemoryScopeConfig({
      from: r.user.id,
      to: r.aiMemoryScopeConfig.userId,
    }),
    billingCreditUsageEvents: r.many.billingCreditUsageEvent({
      from: r.user.id,
      to: r.billingCreditUsageEvent.userId,
    }),
    billingSubscriptions: r.many.billingSubscription({
      from: r.user.id,
      to: r.billingSubscription.userId,
    }),
    chats: r.many.chat({ from: r.user.id, to: r.chat.userId }),
    connectorCredentials: r.many.connectorCredential({
      from: r.user.id,
      to: r.connectorCredential.userId,
    }),
    connectorOAuthStates: r.many.connectorOAuthState({
      from: r.user.id,
      to: r.connectorOAuthState.userId,
    }),
    createdMailboxActionRevisions: r.many.mailboxActionRevision({
      from: r.user.id,
      to: r.mailboxActionRevision.createdByUserId,
    }),
    createdMailboxActions: r.many.mailboxAction({
      from: r.user.id,
      to: r.mailboxAction.createdByUserId,
    }),
    gmailOAuthStates: r.many.gmailOAuthState({
      from: r.user.id,
      to: r.gmailOAuthState.userId,
    }),
    invitations: r.many.invitation({
      from: r.user.id,
      to: r.invitation.inviterId,
    }),
    mailDomainConnectAttempts: r.many.mailDomainConnectAttempt({
      from: r.user.id,
      to: r.mailDomainConnectAttempt.userId,
    }),
    mailboxGrants: r.many.mailboxGrant({
      from: r.user.id,
      to: r.mailboxGrant.userId,
    }),
    memberships: r.many.member({ from: r.user.id, to: r.member.userId }),
    ownedMailboxes: r.many.mailbox({
      from: r.user.id,
      to: r.mailbox.ownerUserId,
    }),
    passkeys: r.many.passkey({ from: r.user.id, to: r.passkey.userId }),
    sessions: r.many.session({ from: r.user.id, to: r.session.userId }),
  },
}));

export type MailCommandSnoozeVersion = {
  id: string;
  threadId: string;
  version: number;
};

export type MailPlacementUndoEffect = {
  id: string;
  threadId: string;
  operationId?: string;
} & (
  | {
      kind: "managed";
      before: ManagedMailMailboxState;
      after: ManagedMailMailboxState;
      updatedAt: string;
    }
  | {
      kind: "gmail";
      before: ("INBOX" | "SPAM" | "TRASH")[];
      after: ("INBOX" | "SPAM" | "TRASH")[];
      historyId?: string;
    }
);

export type MailCommandResult = MailMutationResult & {
  undoEffects?: MailPlacementUndoEffect[];
};

export type MailCommandFollowUp = {
  result: MailCommandResult;
  snoozes: MailCommandSnoozeVersion[];
} & (
  | { kind: "retire-snoozes" }
  | {
      kind: "restore-inbox";
      messages: { id: string; wasSpam: boolean }[];
      validTargetIndexes: number[];
    }
);

export type MailCommandExecutionState =
  | { phase: "preparing"; owner: string }
  | { phase: "dispatched"; owner: string; partial?: MailCommandResult }
  | { phase: "follow-up"; owner: string | null; work: MailCommandFollowUp };

export const mailCommandReceipt = pgTable(
  "mailCommandReceipt",
  {
    actorUserId: text("actorUserId")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    claimedAt: timestamp("claimedAt", { withTimezone: true }),
    createdAt: timestamp("createdAt", { withTimezone: true }),
    executionState: jsonb("executionState").$type<MailCommandExecutionState>(),
    mailboxId: text("mailboxId")
      .notNull()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    requestHash: text("requestHash").notNull(),
    requestId: text("requestId").notNull(),
    result: jsonb("result").$type<MailCommandResult>(),
  },
  (table) => [
    primaryKey({
      columns: [table.actorUserId, table.mailboxId, table.requestId],
    }),
    index("mail_command_receipt_mailbox_idx").on(table.mailboxId),
    index("mail_command_receipt_created_at_idx").on(table.createdAt),
  ]
);

export const gmailReplayMetadata = pgTable(
  "gmailReplayMetadata",
  {
    coverageKey: text("coverageKey").notNull(),
    expiresAt: timestamp("expiresAt", { withTimezone: true }).notNull(),
    headVersion: bigint("headVersion", { mode: "bigint" }).notNull(),
    leaseToken: text("leaseToken"),
    mailboxId: text("mailboxId")
      .primaryKey()
      .references(() => mailbox.id, { onDelete: "cascade" }),
    sealedFacts: text("sealedFacts"),
  },
  (table) => [
    check(
      "gmail_replay_metadata_payload_size",
      sql`octet_length(${table.sealedFacts}) <= 524288`
    ),
    check(
      "gmail_replay_metadata_lease_or_payload",
      sql`(${table.leaseToken} is null) <> (${table.sealedFacts} is null)`
    ),
  ]
);
