import type {
  MailboxGrantRole,
  PersistedMailboxProvider,
} from "@quieter/database/schema";
import type { MailboxCapabilities } from "@quieter/mail/data-plane";

import type { TeamEnvironmentStatus } from "../gmail-live/team";

export type MailboxGroupMetadata = {
  groupId: string;
  groupKind: "division" | "organization" | "unassigned";
  groupName: string;
};

export type MailboxDivisionGrantSummary = {
  divisionId: string;
  divisionName: string;
  role: MailboxGrantRole;
};

export type MailboxListItem = MailboxGroupMetadata & {
  archived: boolean;
  hasOtherAccess: boolean;
  capabilities: MailboxCapabilities;
  connectionStatus: "connected" | "needs_reconnect";
  directGrantRole: MailboxGrantRole | null;
  displayName: string | null;
  divisionGrantRoles: MailboxDivisionGrantSummary[];
  divisionId: string | null;
  divisionName: string | null;
  emailAddress: string;
  grantRole: MailboxGrantRole | null;
  autoLabelEnabled: boolean;
  id: string;
  importantMailEnabled: boolean;
  includeApiSentMessages: boolean;
  organizationId: string;
  ownerUserId: string | null;
  pictureId?: string;
  provider: "api" | PersistedMailboxProvider;
  senderDomain: string | null;
  unreadNonSpamCount: number;
  usefulDetailsEnabled: boolean;
};

export type MailboxGroup = {
  environment?: TeamEnvironmentStatus;
  id: string;
  kind: "division" | "organization" | "unassigned";
  mailboxes: MailboxListItem[];
  name: string;
  organizationId: string;
  slug: string | null;
};
