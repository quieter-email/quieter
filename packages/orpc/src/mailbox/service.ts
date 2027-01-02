import { createHash, randomBytes, randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { filterMcpMailboxes } from "@quieter/auth/mcp";
import type { McpAccess } from "@quieter/auth/mcp";
import { assertPlanHasRoom } from "@quieter/billing/plan-capacity";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import { managedMailboxSoleOwner } from "@quieter/database/mailbox-ownership";
import type {
  MailboxConnectionStatus,
  MailboxGrantRole,
  PersistedMailboxProvider,
} from "@quieter/database/schema";
import {
  agentInbox,
  gmailCaptureState,
  gmailWatchState,
  gmailCredential,
  gmailOAuthState,
  mailbox,
  mailboxChangeHead,
  mailboxAutomationSettings,
  mailboxDivisionGrant,
  mailboxGrant,
  mailDomain,
  mailHistoryRun,
  managedMailMessage,
  member,
  organization,
  organizationApiMailMessage,
  organizationMailboxPreferences,
  organizationDivision,
  organizationDivisionMember,
  user,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { getGmailProfile, listGmailThreadIds } from "@quieter/gmail";
import { getMailboxCapabilities } from "@quieter/mail/data-plane";
import { getOrganizationApiMailboxId } from "@quieter/mail/messages";
import { reportError } from "@quieter/observability";
import {
  and,
  asc,
  count,
  countDistinct,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  or,
  lt,
  lte,
  ne,
  notInArray,
  sql,
} from "drizzle-orm";
import { z } from "zod";

import { activeInbox } from "../agent-inboxes/access";
import { releaseGmailLiveOnStagingDisconnect } from "../gmail-live";
import { lockGmailLiveSubject } from "../gmail-live/authority";
import { assertTeamActive, readTeamEnvironment } from "../gmail-live/team";
import {
  assertGmailAccessAllowed,
  CALENDAR_SCOPES,
  encryptGmailToken,
  getGmailOAuthConfig,
  GMAIL_SCOPES,
  REQUIRED_GMAIL_SCOPES,
  runAuthorizedGmailMailbox,
} from "../gmail-mailbox-access";
import { pausePersonalAgentConnections } from "../mail-agent/authority";
import {
  assertOwnedGmailMailbox,
  filterActiveTeamMailboxes,
  getAuthorizedManagedMailbox,
  getStrongestMailboxGrantRole,
  listAuthorizedManagedMailboxIds,
  MAILBOX_PROVIDER_GMAIL,
  MAILBOX_PROVIDER_MANAGED,
} from "./access";
import {
  DEFAULT_GMAIL_MAILBOX_NAME,
  getGmailMailboxDisplayName,
} from "./display-name";
import { withGmailMailboxCapacity } from "./gmail-capacity";
import { signalGmailMailbox } from "./gmail-mailbox-signal";
import {
  effectiveMailboxPreference,
  mailboxAutomationPreferenceDefaultsJoin,
  managedMailboxPreferenceDefaultsJoin,
} from "./preference-values";
import { lockMailboxAddress, mailboxSenderDomainJoin } from "./sender";
import type {
  MailboxGroup,
  MailboxGroupMetadata,
  MailboxListItem,
} from "./types";

export {
  GMAIL_SCOPES,
  getAuthorizedGmailMailbox,
  markGmailMailboxNeedsReconnect,
  refreshAuthorizedGmailAccessToken,
  runAuthorizedGmailMailbox,
} from "../gmail-mailbox-access";

export {
  getAuthorizedManagedMailbox,
  MAILBOX_PROVIDER_GMAIL,
  MAILBOX_PROVIDER_MANAGED,
} from "./access";

const GMAIL_OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const GOOGLE_AUTHORIZATION_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

export type { MailboxGroup, MailboxListItem } from "./types";

const googleTokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive(),
  id_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().min(1),
  token_type: z.string().min(1),
});

const normalizeEmailAddress = (emailAddress: string) =>
  emailAddress.trim().toLowerCase();

const DEFAULT_RETURN_TO = "/?settings=mailboxes";

const normalizeReturnTo = (returnTo: string | undefined) => {
  const normalized = returnTo?.trim();
  if (
    normalized === undefined ||
    !normalized.startsWith("/") ||
    normalized.startsWith("//") ||
    // oxlint-disable-next-line eslint/no-control-regex -- Reject control characters before URL normalization can discard them.
    /[\\\u0000-\u001F\u007F]/u.test(returnTo ?? "")
  ) {
    return DEFAULT_RETURN_TO;
  }
  const origin = "https://quieter.invalid";
  const returnUrl = new URL(normalized, origin);
  if (returnUrl.origin !== origin || returnUrl.pathname.startsWith("//")) {
    return DEFAULT_RETURN_TO;
  }
  return `${returnUrl.pathname}${returnUrl.search}${returnUrl.hash}`;
};

const createCodeVerifier = () => randomBytes(48).toString("base64url");
const createCodeChallenge = (verifier: string) =>
  createHash("sha256").update(verifier).digest("base64url");

const listUserOrganizations = async (userId: string) =>
  await db
    .select({
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
    })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(eq(member.userId, userId))
    .orderBy(asc(organization.name));

const assertOrganizationMembership = async (
  userId: string,
  organizationId: string
) => {
  const [membership] = await db
    .select({ id: member.id })
    .from(member)
    .where(
      and(eq(member.userId, userId), eq(member.organizationId, organizationId))
    )
    .limit(1);

  if (membership === undefined) {
    throw new ORPCError("FORBIDDEN", {
      message: "You are not a member of that team.",
    });
  }
  await assertTeamActive(organizationId);
};

const toMailboxListItem = (
  record: {
    archived?: boolean;
    hasOtherAccess?: boolean;
    directGrantRole?: MailboxGrantRole | null;
    displayName: string | null;
    divisionGrantRoles?: {
      divisionId: string;
      divisionName: string;
      role: MailboxGrantRole;
    }[];
    divisionId?: string | null;
    divisionName?: string | null;
    emailAddress: string;
    grantRole: MailboxGrantRole | null;
    autoLabelEnabled?: boolean | null;
    gmailCredentialMailboxId?: string | null;
    id: string;
    importantMailEnabled?: boolean | null;
    includeApiSentMessages?: boolean | null;
    organizationId: string | null;
    ownerUserId: string | null;
    provider: "api" | "gmail" | "managed";
    senderDomain?: string | null;
    status: "connected" | "needs_reconnect";
    unreadNonSpamCount?: number | null;
  },
  group: MailboxGroupMetadata
): MailboxListItem => ({
  archived: record.archived ?? false,
  autoLabelEnabled: record.autoLabelEnabled ?? false,
  capabilities: getMailboxCapabilities({
    provider: record.provider,
    role: record.grantRole,
  }),
  connectionStatus:
    record.provider === MAILBOX_PROVIDER_GMAIL &&
    !record.gmailCredentialMailboxId
      ? "needs_reconnect"
      : record.status,
  directGrantRole: record.directGrantRole ?? null,
  displayName:
    record.provider === MAILBOX_PROVIDER_GMAIL
      ? getGmailMailboxDisplayName(record.displayName, record.emailAddress)
      : record.displayName,
  divisionGrantRoles: record.divisionGrantRoles ?? [],
  divisionId: record.divisionId ?? null,
  divisionName: record.divisionName ?? null,
  emailAddress: record.emailAddress,
  grantRole: record.grantRole,
  groupId: group.groupId,
  groupKind: group.groupKind,
  groupName: group.groupName,
  hasOtherAccess: record.hasOtherAccess ?? false,
  id: record.id,
  importantMailEnabled:
    record.provider !== "api" && (record.importantMailEnabled ?? true),
  includeApiSentMessages: record.includeApiSentMessages ?? false,
  organizationId: record.organizationId ?? "",
  ownerUserId: record.ownerUserId,
  provider: record.provider,
  senderDomain: record.senderDomain ?? null,
  unreadNonSpamCount: record.unreadNonSpamCount ?? 0,
  usefulDetailsEnabled: false,
});

const isManagedUnreadInboxMessage = (mailboxIds: string[]) =>
  and(
    inArray(managedMailMessage.mailboxId, mailboxIds),
    eq(managedMailMessage.direction, "inbound"),
    eq(managedMailMessage.isRead, false),
    eq(managedMailMessage.mailboxState, "active")
  );

const listManagedUnreadInboxCounts = async (mailboxIds: string[]) => {
  if (mailboxIds.length === 0) {
    return new Map<string, number>();
  }

  const rows = await db
    .select({
      count: countDistinct(managedMailMessage.threadId),
      mailboxId: managedMailMessage.mailboxId,
    })
    .from(managedMailMessage)
    .where(isManagedUnreadInboxMessage(mailboxIds))
    .groupBy(managedMailMessage.mailboxId);

  return new Map(rows.map((record) => [record.mailboxId, record.count]));
};

const agentMailboxState = {
  archived: sql<boolean>`${agentInbox.id} is not null and not (${activeInbox})`,
  expiresAt: agentInbox.expiresAt,
};

export const listAccessibleMailboxState = async (input: { userId: string }) => {
  const organizations = await listUserOrganizations(input.userId);
  const environments = new Map(
    await Promise.all(
      organizations.map(
        async ({ id }) =>
          [
            id,
            await readTeamEnvironment({
              organizationId: id,
              userId: input.userId,
            }),
          ] as const
      )
    )
  );
  const activeTeamIds: string[] = [];
  const lockedTeamIds: string[] = [];
  for (const [id, environment] of environments) {
    if (
      environment === null ||
      (environment.kind === "linked" && environment.here === environment.holder)
    ) {
      activeTeamIds.push(id);
    } else {
      lockedTeamIds.push(id);
    }
  }

  const [
    gmailMailboxes,
    directManagedMailboxes,
    divisionManagedMailboxes,
    ownedManagedMailboxes,
    apiMessageCounts,
  ] = await Promise.all([
    db
      .select({
        autoLabelEnabled: effectiveMailboxPreference("autoLabelEnabled"),
        displayName: mailbox.displayName,
        divisionId: mailbox.divisionId,
        divisionName: organizationDivision.name,
        emailAddress: mailbox.emailAddress,
        gmailCredentialMailboxId: gmailCredential.mailboxId,
        id: mailbox.id,
        importantMailEnabled: effectiveMailboxPreference(
          "importantMailEnabled"
        ),
        includeApiSentMessages: mailbox.includeApiSentMessages,
        organizationId: mailbox.organizationId,
        ownerUserId: mailbox.ownerUserId,
        provider: mailbox.provider,
        status: mailbox.status,
      })
      .from(mailbox)
      .leftJoin(gmailCredential, eq(gmailCredential.mailboxId, mailbox.id))
      .leftJoin(
        mailboxAutomationSettings,
        eq(mailboxAutomationSettings.mailboxId, mailbox.id)
      )
      .leftJoin(
        organizationMailboxPreferences,
        mailboxAutomationPreferenceDefaultsJoin
      )
      .leftJoin(
        organizationDivision,
        eq(organizationDivision.id, mailbox.divisionId)
      )
      .where(
        and(
          eq(mailbox.ownerUserId, input.userId),
          or(
            isNull(mailbox.organizationId),
            notInArray(mailbox.organizationId, lockedTeamIds)
          ),
          eq(mailbox.provider, MAILBOX_PROVIDER_GMAIL)
        )
      )
      .orderBy(asc(mailbox.emailAddress)),
    db
      .select({
        ...agentMailboxState,
        autoLabelEnabled: effectiveMailboxPreference("autoLabelEnabled"),
        directGrantRole: mailboxGrant.role,
        displayName: mailbox.displayName,
        divisionId: mailbox.divisionId,
        divisionName: organizationDivision.name,
        emailAddress: mailbox.emailAddress,
        everyoneRole: mailbox.everyoneRole,
        hasOtherAccess: sql<boolean>`${managedMailboxSoleOwner} is null`,
        id: mailbox.id,
        importantMailEnabled: effectiveMailboxPreference(
          "importantMailEnabled"
        ),
        includeApiSentMessages: effectiveMailboxPreference(
          "includeApiSentMessages"
        ),
        organizationId: mailbox.organizationId,
        ownerUserId: mailbox.managedOwnerUserId,
        provider: mailbox.provider,
        senderDomain: mailDomain.domain,
        status: mailbox.status,
      })
      .from(mailbox)
      .leftJoin(agentInbox, eq(agentInbox.mailboxId, mailbox.id))
      .leftJoin(mailDomain, mailboxSenderDomainJoin)
      .leftJoin(
        organizationMailboxPreferences,
        managedMailboxPreferenceDefaultsJoin
      )
      .leftJoin(
        mailboxAutomationSettings,
        eq(mailboxAutomationSettings.mailboxId, mailbox.id)
      )
      .leftJoin(
        organizationDivision,
        eq(organizationDivision.id, mailbox.divisionId)
      )
      .innerJoin(
        member,
        and(
          eq(member.userId, input.userId),
          eq(member.organizationId, mailbox.organizationId)
        )
      )
      .leftJoin(
        mailboxGrant,
        and(
          eq(mailboxGrant.mailboxId, mailbox.id),
          eq(mailboxGrant.memberId, member.id),
          eq(mailboxGrant.userId, member.userId)
        )
      )
      .where(
        and(
          or(
            isNotNull(mailboxGrant.role),
            and(
              isNull(mailbox.managedOwnerUserId),
              isNotNull(mailbox.everyoneRole)
            )
          ),
          inArray(mailbox.organizationId, activeTeamIds),
          eq(mailbox.provider, MAILBOX_PROVIDER_MANAGED)
        )
      )
      .orderBy(asc(mailbox.emailAddress)),
    db
      .select({
        accessDivisionId: organizationDivision.id,
        accessDivisionName: organizationDivision.name,
        ...agentMailboxState,
        autoLabelEnabled: effectiveMailboxPreference("autoLabelEnabled"),
        directGrantRole: mailboxGrant.role,
        displayName: mailbox.displayName,
        divisionGrantRole: mailboxDivisionGrant.role,
        divisionId: mailbox.divisionId,
        divisionName: organizationDivision.name,
        emailAddress: mailbox.emailAddress,
        grantRole: mailboxDivisionGrant.role,
        hasOtherAccess: sql<boolean>`${managedMailboxSoleOwner} is null`,
        id: mailbox.id,
        importantMailEnabled: effectiveMailboxPreference(
          "importantMailEnabled"
        ),
        includeApiSentMessages: effectiveMailboxPreference(
          "includeApiSentMessages"
        ),
        organizationId: mailbox.organizationId,
        ownerUserId: mailbox.managedOwnerUserId,
        provider: mailbox.provider,
        senderDomain: mailDomain.domain,
        status: mailbox.status,
      })
      .from(mailboxDivisionGrant)
      .innerJoin(mailbox, eq(mailbox.id, mailboxDivisionGrant.mailboxId))
      .leftJoin(
        organizationMailboxPreferences,
        managedMailboxPreferenceDefaultsJoin
      )
      .innerJoin(
        organizationDivision,
        eq(organizationDivision.id, mailboxDivisionGrant.divisionId)
      )
      .innerJoin(
        organizationDivisionMember,
        eq(organizationDivisionMember.divisionId, organizationDivision.id)
      )
      .innerJoin(
        member,
        and(
          eq(member.id, organizationDivisionMember.memberId),
          eq(member.userId, input.userId),
          eq(member.organizationId, mailbox.organizationId)
        )
      )
      .leftJoin(
        mailboxGrant,
        and(
          eq(mailboxGrant.memberId, member.id),
          eq(mailboxGrant.mailboxId, mailbox.id),
          eq(mailboxGrant.userId, input.userId)
        )
      )
      .leftJoin(agentInbox, eq(agentInbox.mailboxId, mailbox.id))
      .leftJoin(mailDomain, mailboxSenderDomainJoin)
      .leftJoin(
        mailboxAutomationSettings,
        eq(mailboxAutomationSettings.mailboxId, mailbox.id)
      )
      .where(
        and(
          eq(mailbox.provider, MAILBOX_PROVIDER_MANAGED),
          inArray(mailbox.organizationId, activeTeamIds),
          // Private managed mailboxes are never reachable through divisions.
          isNull(mailbox.managedOwnerUserId),
          eq(organizationDivision.organizationId, mailbox.organizationId)
        )
      )
      .orderBy(asc(mailbox.emailAddress)),
    db
      .select({
        ...agentMailboxState,
        autoLabelEnabled: effectiveMailboxPreference("autoLabelEnabled"),
        displayName: mailbox.displayName,
        divisionId: mailbox.divisionId,
        divisionName: organizationDivision.name,
        emailAddress: mailbox.emailAddress,
        hasOtherAccess: sql<boolean>`${managedMailboxSoleOwner} is null`,
        id: mailbox.id,
        importantMailEnabled: effectiveMailboxPreference(
          "importantMailEnabled"
        ),
        includeApiSentMessages: effectiveMailboxPreference(
          "includeApiSentMessages"
        ),
        organizationId: mailbox.organizationId,
        ownerUserId: mailbox.managedOwnerUserId,
        provider: mailbox.provider,
        senderDomain: mailDomain.domain,
        status: mailbox.status,
      })
      .from(mailbox)
      .leftJoin(
        organizationMailboxPreferences,
        managedMailboxPreferenceDefaultsJoin
      )
      .innerJoin(
        member,
        and(
          eq(member.userId, input.userId),
          eq(member.organizationId, mailbox.organizationId)
        )
      )
      .leftJoin(agentInbox, eq(agentInbox.mailboxId, mailbox.id))
      .leftJoin(mailDomain, mailboxSenderDomainJoin)
      .leftJoin(
        mailboxAutomationSettings,
        eq(mailboxAutomationSettings.mailboxId, mailbox.id)
      )
      .leftJoin(
        organizationDivision,
        eq(organizationDivision.id, mailbox.divisionId)
      )
      .where(
        and(
          eq(mailbox.managedOwnerUserId, input.userId),
          inArray(mailbox.organizationId, activeTeamIds),
          eq(mailbox.provider, MAILBOX_PROVIDER_MANAGED)
        )
      )
      .orderBy(asc(mailbox.emailAddress)),
    db
      .select({
        count: count(),
        organizationId: organizationApiMailMessage.organizationId,
      })
      .from(organizationApiMailMessage)
      .where(inArray(organizationApiMailMessage.organizationId, activeTeamIds))
      .groupBy(organizationApiMailMessage.organizationId),
  ]);
  const apiMessageCountsByOrganizationId = new Map(
    apiMessageCounts.map((record) => [record.organizationId, record.count])
  );
  const divisions =
    activeTeamIds.length === 0
      ? []
      : await db
          .select({
            id: organizationDivision.id,
            name: organizationDivision.name,
          })
          .from(organizationDivision)
          .where(inArray(organizationDivision.organizationId, activeTeamIds));
  const divisionNamesById = new Map(
    divisions.map((division) => [division.id, division.name])
  );

  type ManagedMailboxRecord = {
    archived: boolean;
    expiresAt: Date | null;
    hasOtherAccess: boolean;
    directGrantRole: MailboxGrantRole | null;
    displayName: string | null;
    divisionGrantRoles: {
      divisionId: string;
      divisionName: string;
      role: MailboxGrantRole;
    }[];
    divisionId: string | null;
    divisionName: string | null;
    emailAddress: string;
    grantRole: MailboxGrantRole | null;
    autoLabelEnabled: boolean | null;
    id: string;
    importantMailEnabled: boolean | null;
    includeApiSentMessages: boolean | null;
    organizationId: string | null;
    ownerUserId: string | null;
    provider: PersistedMailboxProvider;
    senderDomain: string | null;
    status: MailboxConnectionStatus;
  };
  const managedMailboxRecords = new Map<string, ManagedMailboxRecord>();

  for (const record of directManagedMailboxes) {
    managedMailboxRecords.set(record.id, {
      ...record,
      divisionGrantRoles: [],
      grantRole: getStrongestMailboxGrantRole([
        record.directGrantRole,
        record.ownerUserId === null ? record.everyoneRole : null,
      ]),
    });
  }

  for (const record of divisionManagedMailboxes) {
    const normalizedRecord = {
      ...record,
      divisionName: record.divisionId
        ? (divisionNamesById.get(record.divisionId) ?? null)
        : null,
    };
    const divisionGrant = {
      divisionId: normalizedRecord.accessDivisionId,
      divisionName: normalizedRecord.accessDivisionName,
      role: normalizedRecord.divisionGrantRole,
    };
    const existing = managedMailboxRecords.get(normalizedRecord.id);
    if (existing) {
      existing.divisionGrantRoles.push(divisionGrant);
      existing.grantRole =
        getStrongestMailboxGrantRole([
          existing.grantRole,
          normalizedRecord.divisionGrantRole,
        ]) ?? normalizedRecord.divisionGrantRole;
      continue;
    }
    managedMailboxRecords.set(normalizedRecord.id, {
      ...normalizedRecord,
      divisionGrantRoles: [divisionGrant],
      grantRole:
        getStrongestMailboxGrantRole([
          normalizedRecord.directGrantRole,
          normalizedRecord.divisionGrantRole,
        ]) ?? normalizedRecord.divisionGrantRole,
    });
  }

  for (const record of ownedManagedMailboxes) {
    const existing = managedMailboxRecords.get(record.id);
    if (existing) {
      // Owning a private managed mailbox implies manager-level access.
      existing.grantRole =
        getStrongestMailboxGrantRole([existing.grantRole, "manager"]) ??
        "manager";
      continue;
    }
    managedMailboxRecords.set(record.id, {
      ...record,
      directGrantRole: null,
      divisionGrantRoles: [],
      grantRole: "manager",
    });
  }

  const managedMailboxes = [...managedMailboxRecords.values()].toSorted(
    (left, right) => left.emailAddress.localeCompare(right.emailAddress)
  );

  const managedUnreadCountsByMailboxId = await listManagedUnreadInboxCounts(
    managedMailboxes
      .filter((record) => !record.archived)
      .map((record) => record.id)
  );
  const groups: MailboxGroup[] = organizations.map((organizationRecord) => {
    const group = {
      groupId: organizationRecord.id,
      groupKind: "organization" as const,
      groupName: organizationRecord.name,
    };
    const organizationGmailMailboxes = gmailMailboxes
      .filter((record) => record.organizationId === organizationRecord.id)
      .map((record) =>
        toMailboxListItem(
          {
            ...record,
            directGrantRole: null,
            grantRole: null,
            unreadNonSpamCount: 0,
          },
          group
        )
      );
    const organizationManagedMailboxes = managedMailboxes
      .filter((record) => record.organizationId === organizationRecord.id)
      .map((record) =>
        toMailboxListItem(
          {
            ...record,
            unreadNonSpamCount:
              managedUnreadCountsByMailboxId.get(record.id) ?? 0,
          },
          group
        )
      );
    const apiMailboxes =
      (apiMessageCountsByOrganizationId.get(organizationRecord.id) ?? 0) > 0
        ? [
            toMailboxListItem(
              {
                displayName: "API messages",
                emailAddress: "API messages",
                grantRole: null,
                id: getOrganizationApiMailboxId(organizationRecord.id),
                includeApiSentMessages: false,
                organizationId: organizationRecord.id,
                ownerUserId: null,
                provider: "api",
                status: "connected",
              },
              group
            ),
          ]
        : [];

    const environment = environments.get(organizationRecord.id);
    return {
      ...(environment ? { environment } : {}),
      id: organizationRecord.id,
      kind: "organization",
      mailboxes: [
        ...apiMailboxes,
        ...organizationGmailMailboxes,
        ...organizationManagedMailboxes,
      ],
      name: organizationRecord.name,
      organizationId: organizationRecord.id,
      slug: organizationRecord.slug,
    };
  });

  const recoveredMailboxes = await filterActiveTeamMailboxes(
    gmailMailboxes.filter(
      (record) =>
        record.organizationId === null ||
        !environments.has(record.organizationId)
    )
  );
  if (recoveredMailboxes.length > 0) {
    const group = {
      groupId: "personal-mailboxes",
      groupKind: "unassigned" as const,
      groupName: "Personal mailboxes",
    };
    groups.push({
      id: group.groupId,
      kind: group.groupKind,
      mailboxes: recoveredMailboxes.map((record) =>
        toMailboxListItem(
          {
            ...record,
            autoLabelEnabled: false,
            divisionId: null,
            divisionName: null,
            grantRole: null,
            organizationId: null,
          },
          group
        )
      ),
      name: group.groupName,
      organizationId: "",
      slug: null,
    });
  }

  let nextExpiry: number | undefined;
  for (const record of managedMailboxes) {
    if (!record.archived && record.expiresAt) {
      nextExpiry = Math.min(nextExpiry ?? Infinity, record.expiresAt.getTime());
    }
  }
  return { groups, nextExpiry };
};

type UnreadInboxThreads = { ids: string[]; more: boolean };

const UNREAD_INBOX_THREAD_LIMIT = 100;

/** Null marks a mailbox whose provider could not answer in time. */
const listGmailUnreadInboxThreads = async (input: {
  mailboxIds?: readonly string[];
  mcpAccess?: McpAccess;
  signal?: AbortSignal;
  userId: string;
}): Promise<{ mailboxId: string; unread: UnreadInboxThreads | null }[]> => {
  input.signal?.throwIfAborted();
  const gmailMailboxes = await db
    .select({
      gmailCredentialMailboxId: gmailCredential.mailboxId,
      id: mailbox.id,
      organizationId: mailbox.organizationId,
      status: mailbox.status,
    })
    .from(mailbox)
    .leftJoin(gmailCredential, eq(gmailCredential.mailboxId, mailbox.id))
    .where(
      and(
        eq(mailbox.ownerUserId, input.userId),
        eq(mailbox.provider, MAILBOX_PROVIDER_GMAIL),
        input.mailboxIds === undefined
          ? undefined
          : inArray(mailbox.id, [...input.mailboxIds])
      )
    );

  const deadline = AbortSignal.timeout(5000);
  const signal = input.signal
    ? AbortSignal.any([input.signal, deadline])
    : deadline;
  const allowed = await filterActiveTeamMailboxes(
    input.mcpAccess === undefined
      ? gmailMailboxes
      : filterMcpMailboxes(input.mcpAccess, gmailMailboxes)
  );
  const results = await Promise.all(
    allowed.map(async (record) => {
      let unread: UnreadInboxThreads | null = { ids: [], more: false };
      if (record.status === "connected" && record.gmailCredentialMailboxId) {
        try {
          unread =
            (await runAuthorizedGmailMailbox(
              { mailboxId: record.id, signal, userId: input.userId },
              async (accessToken) =>
                await listGmailThreadIds(accessToken, {
                  limit: UNREAD_INBOX_THREAD_LIMIT,
                  mailbox: "inbox",
                  query: "is:unread -in:spam -in:trash",
                  signal,
                })
            )) ?? unread;
        } catch (error) {
          if (
            error instanceof ORPCError &&
            (error.code === "FORBIDDEN" || error.code === "SERVICE_UNAVAILABLE")
          ) {
            return null;
          }
          unread = null;
        }
      }
      return { mailboxId: record.id, unread };
    })
  );
  input.signal?.throwIfAborted();
  return results.filter((result) => result !== null);
};

export const listAccessibleGmailUnreadCounts = async (input: {
  mcpAccess?: McpAccess;
  signal?: AbortSignal;
  userId: string;
}) => {
  const results = await listGmailUnreadInboxThreads(input);
  return results.map(({ mailboxId, unread }) => ({
    mailboxId,
    unreadNonSpamCount: unread === null ? null : unread.ids.length,
  }));
};

const listManagedUnreadInboxThreads = async (input: {
  mailboxIds: readonly string[];
  userId: string;
}): Promise<{ mailboxId: string; unread: UnreadInboxThreads }[]> => {
  const mailboxIds = await listAuthorizedManagedMailboxIds(input);
  if (mailboxIds.length === 0) {
    return [];
  }
  const ranked = db
    .selectDistinct({
      mailboxId: managedMailMessage.mailboxId,
      rank: sql<number>`dense_rank() over (partition by ${managedMailMessage.mailboxId} order by ${managedMailMessage.threadId})`.as(
        "rank"
      ),
      threadId: managedMailMessage.threadId,
    })
    .from(managedMailMessage)
    .where(isManagedUnreadInboxMessage(mailboxIds))
    .as("ranked");
  const rows = await db
    .select({ mailboxId: ranked.mailboxId, threadId: ranked.threadId })
    .from(ranked)
    .where(lte(ranked.rank, UNREAD_INBOX_THREAD_LIMIT + 1));
  const idsByMailbox = new Map<string, string[]>(
    mailboxIds.map((id) => [id, []])
  );
  for (const { mailboxId, threadId } of rows) {
    idsByMailbox.get(mailboxId)?.push(threadId);
  }
  return Array.from(idsByMailbox, ([mailboxId, ids]) => ({
    mailboxId,
    unread: {
      ids: ids.slice(0, UNREAD_INBOX_THREAD_LIMIT),
      more: ids.length > UNREAD_INBOX_THREAD_LIMIT,
    },
  }));
};

/** Mailboxes the user cannot read are left out of the result. */
export const listAccessibleUnreadInboxThreads = async (input: {
  mailboxIds: readonly string[];
  signal?: AbortSignal;
  userId: string;
}) => {
  const [gmail, managed] = await Promise.all([
    listGmailUnreadInboxThreads(input),
    listManagedUnreadInboxThreads(input),
  ]);
  return [...gmail, ...managed];
};

export const assertAccessibleMailbox = async (input: {
  includeChangeVersion?: boolean;
  mailboxId: string;
  userId: string;
}): Promise<
  Pick<
    typeof mailbox.$inferSelect,
    "contentRevision" | "emailAddress" | "id" | "organizationId" | "provider"
  > & {
    capabilities: ReturnType<typeof getMailboxCapabilities>;
    mailChangeVersion?: bigint;
  }
> => {
  const includeChangeVersion = input.includeChangeVersion === true;
  const ownedMailbox = db
    .select({
      contentRevision: mailbox.contentRevision,
      emailAddress: mailbox.emailAddress,
      id: mailbox.id,
      mailChangeVersion: includeChangeVersion
        ? mailboxChangeHead.version
        : sql<null>`null`,
      organizationId: mailbox.organizationId,
      provider: mailbox.provider,
    })
    .from(mailbox);
  const [ownedGmailMailbox] = await (
    includeChangeVersion
      ? ownedMailbox.leftJoin(
          mailboxChangeHead,
          eq(mailbox.id, mailboxChangeHead.mailboxId)
        )
      : ownedMailbox
  )
    .where(
      and(
        eq(mailbox.id, input.mailboxId),
        eq(mailbox.ownerUserId, input.userId),
        eq(mailbox.provider, MAILBOX_PROVIDER_GMAIL)
      )
    )
    .limit(1);

  if (ownedGmailMailbox !== undefined) {
    await assertTeamActive(ownedGmailMailbox.organizationId);
    return {
      ...ownedGmailMailbox,
      capabilities: getMailboxCapabilities({
        provider: ownedGmailMailbox.provider,
      }),
      mailChangeVersion: includeChangeVersion
        ? (ownedGmailMailbox.mailChangeVersion ?? 0n)
        : undefined,
    };
  }

  try {
    const grantedManagedMailbox = await getAuthorizedManagedMailbox(input);
    return {
      capabilities: getMailboxCapabilities({
        provider: grantedManagedMailbox.provider,
        role: grantedManagedMailbox.role,
      }),
      contentRevision: grantedManagedMailbox.contentRevision,
      emailAddress: grantedManagedMailbox.emailAddress,
      id: grantedManagedMailbox.id,
      mailChangeVersion: includeChangeVersion
        ? (grantedManagedMailbox.mailChangeVersion ?? 0n)
        : undefined,
      organizationId: grantedManagedMailbox.organizationId,
      provider: grantedManagedMailbox.provider,
    };
  } catch (error) {
    if (!(error instanceof ORPCError) || error.code !== "NOT_FOUND") {
      throw error;
    }
    throw new ORPCError("NOT_FOUND", {
      data: { resource: "mailbox" },
      message: "Mailbox not found.",
    });
  }
};

export const getGmailAuthorizationUrl = (input: {
  capability?: "calendar";
  codeVerifier: string;
  loginHint?: string;
  nonce?: string;
  state: string;
}) => {
  const config = getGmailOAuthConfig();
  const authorizationUrl = new URL(GOOGLE_AUTHORIZATION_URL);
  authorizationUrl.searchParams.set("access_type", "offline");
  authorizationUrl.searchParams.set("client_id", config.clientId);
  authorizationUrl.searchParams.set(
    "code_challenge",
    createCodeChallenge(input.codeVerifier)
  );
  authorizationUrl.searchParams.set("code_challenge_method", "S256");
  authorizationUrl.searchParams.set("include_granted_scopes", "true");
  authorizationUrl.searchParams.set(
    "prompt",
    input.loginHint ? "consent" : "consent select_account"
  );
  authorizationUrl.searchParams.set("redirect_uri", config.redirectUri);
  authorizationUrl.searchParams.set("response_type", "code");
  const scopes =
    serverEnv.QUIETER_SELF_HOSTED === true && input.capability !== "calendar"
      ? REQUIRED_GMAIL_SCOPES
      : GMAIL_SCOPES;
  authorizationUrl.searchParams.set("scope", scopes.join(" "));
  authorizationUrl.searchParams.set("state", input.state);
  if (input.loginHint) {
    authorizationUrl.searchParams.set("login_hint", input.loginHint);
  }
  if (input.nonce) {
    authorizationUrl.searchParams.set("nonce", input.nonce);
  }

  return authorizationUrl.toString();
};

const gmailStateId = (state: string, browserSessionId: string) =>
  state.startsWith("desktop_")
    ? createHash("sha256").update(`${browserSessionId}:${state}`).digest("hex")
    : state;

export const startGmailOAuth = async (input: {
  capability?: "calendar";
  browserSessionId?: string;
  loginHint?: string;
  mailboxId?: string;
  organizationId?: string | null;
  returnTo?: string;
  userId: string;
}) => {
  if (serverEnv.QUIETER_SELF_HOSTED === true) {
    await assertGmailAccessAllowed(input.userId);
  }
  if (input.capability === "calendar" && !input.mailboxId) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Choose a Gmail mailbox before enabling calendar access.",
    });
  }

  await db
    .delete(gmailOAuthState)
    .where(lt(gmailOAuthState.expiresAt, new Date()));

  let loginHint: string | null = input.loginHint || null;
  let organizationId: string | null = null;
  if (input.mailboxId) {
    const existingMailbox = await assertOwnedGmailMailbox({
      mailboxId: input.mailboxId,
      userId: input.userId,
    });
    loginHint = existingMailbox.emailAddress;
  } else {
    organizationId = input.organizationId ?? null;
    if (!organizationId) {
      const [team] = await listUserOrganizations(input.userId);
      organizationId = team?.id ?? null;
    }
    if (!organizationId) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Create a team before connecting Gmail.",
      });
    }
    await assertOrganizationMembership(input.userId, organizationId);
    await assertPlanHasRoom(organizationId, "gmailAccounts", db);
  }

  const state = `${input.browserSessionId === undefined ? "" : "desktop_"}${randomBytes(32).toString("base64url")}`;
  const codeVerifier = createCodeVerifier();
  const returnTo = normalizeReturnTo(input.returnTo);
  const now = new Date();
  await db.insert(gmailOAuthState).values({
    capability: input.capability,
    codeVerifier,
    createdAt: now,
    expiresAt: new Date(now.getTime() + GMAIL_OAUTH_STATE_TTL_MS),
    id: gmailStateId(state, input.browserSessionId ?? ""),
    mailboxId: input.mailboxId ?? null,
    organizationId,
    returnTo:
      input.browserSessionId !== undefined ||
      !returnTo.startsWith("/desktop/setup?")
        ? returnTo
        : DEFAULT_RETURN_TO,
    userId: input.userId,
  });

  return {
    authorizationUrl: getGmailAuthorizationUrl({
      capability: input.capability,
      codeVerifier,
      loginHint: loginHint ?? undefined,
      state,
    }),
  };
};

const exchangeGoogleAuthorizationCode = async (
  code: string,
  codeVerifier: string
) => {
  const config = getGmailOAuthConfig();
  const response = await fetch(GOOGLE_TOKEN_URL, {
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code,
      code_verifier: codeVerifier,
      grant_type: "authorization_code",
      redirect_uri: config.redirectUri,
    }),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    method: "POST",
  });

  if (!response.ok) {
    throw new Error("Google rejected the Gmail authorization code.");
  }
  return googleTokenResponseSchema.parse(await response.json());
};

export const exchangeGmailOAuthGrant = async (input: {
  code: string;
  codeVerifier: string;
  nonce?: string;
}) => {
  const { verifyGoogleIdentity } =
    await import("@quieter/auth/google-identity");
  const tokenResponse = await exchangeGoogleAuthorizationCode(
    input.code,
    input.codeVerifier
  );
  const tokenInfo = await verifyGoogleIdentity({
    audience: getGmailOAuthConfig().clientId,
    nonce: input.nonce,
    token: tokenResponse.id_token,
  });
  return { tokenInfo, tokenResponse };
};

const loadGmailOAuthMailboxConflicts = async (input: {
  emailAddress: string;
  mailboxId: string | null;
  tokenSubject: string;
}) =>
  await Promise.all([
    input.mailboxId
      ? db
          .select({
            encryptedRefreshToken: gmailCredential.encryptedRefreshToken,
            googleSubject: gmailCredential.googleSubject,
            mailboxId: mailbox.id,
            organizationId: mailbox.organizationId,
            ownerUserId: mailbox.ownerUserId,
            scopes: gmailCredential.scopes,
          })
          .from(mailbox)
          .innerJoin(gmailCredential, eq(gmailCredential.mailboxId, mailbox.id))
          .where(eq(mailbox.id, input.mailboxId))
          .limit(1)
          .then((rows) => rows[0] ?? null)
      : Promise.resolve(null),
    db
      .select({
        encryptedRefreshToken: gmailCredential.encryptedRefreshToken,
        mailboxId: gmailCredential.mailboxId,
        organizationId: mailbox.organizationId,
        ownerUserId: mailbox.ownerUserId,
        scopes: gmailCredential.scopes,
      })
      .from(gmailCredential)
      .innerJoin(mailbox, eq(mailbox.id, gmailCredential.mailboxId))
      .where(eq(gmailCredential.googleSubject, input.tokenSubject))
      .limit(1)
      .then((rows) => rows[0] ?? null),
    db
      .select({
        encryptedRefreshToken: gmailCredential.encryptedRefreshToken,
        googleSubject: gmailCredential.googleSubject,
        mailboxId: mailbox.id,
        organizationId: mailbox.organizationId,
        ownerUserId: mailbox.ownerUserId,
        scopes: gmailCredential.scopes,
      })
      .from(mailbox)
      .leftJoin(gmailCredential, eq(gmailCredential.mailboxId, mailbox.id))
      .where(eq(mailbox.emailAddress, input.emailAddress))
      .limit(1)
      .then((rows) => rows[0] ?? null),
  ]);

const assertGmailOAuthMailboxAvailability = (input: {
  duplicateAddress: {
    googleSubject: string | null;
    ownerUserId: string | null;
  } | null;
  duplicateCredential: { ownerUserId: string | null } | null;
  sessionUserId: string;
  targetMailbox: {
    googleSubject: string;
    ownerUserId: string | null;
  } | null;
  tokenSubject: string;
}) => {
  if (
    input.targetMailbox !== null &&
    (input.targetMailbox.ownerUserId !== input.sessionUserId ||
      input.targetMailbox.googleSubject !== input.tokenSubject)
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Reconnect by selecting the same Google account used by this mailbox.",
    });
  }

  if (
    input.duplicateAddress?.ownerUserId === input.sessionUserId &&
    input.duplicateAddress.googleSubject !== input.tokenSubject
  ) {
    throw new ORPCError("CONFLICT", {
      message:
        "That address is already connected through a different Google identity.",
    });
  }

  if (
    (input.duplicateCredential !== null &&
      input.duplicateCredential.ownerUserId !== input.sessionUserId) ||
    (input.duplicateAddress !== null &&
      input.duplicateAddress.ownerUserId !== input.sessionUserId)
  ) {
    throw new ORPCError("CONFLICT", {
      message:
        "That Gmail mailbox is already connected to another quieter user.",
    });
  }
};

type GmailOAuthRefreshToken =
  | { kind: "new"; encrypted: string }
  | { kind: "reuse"; encrypted: string; scopes: string };

const persistGmailOAuthMailbox = async (input: {
  emailAddress: string;
  existingMailboxId: string | null;
  historyId: string;
  mailboxId: string;
  organizationId: string | null;
  ownerUserId: string;
  refreshToken: GmailOAuthRefreshToken;
  tokenInfo: { sub: string };
  tokenResponse: z.infer<typeof googleTokenResponseSchema>;
}) => {
  const { existingMailboxId, refreshToken } = input;
  const persist = async (database: DatabaseTransaction) => {
    const now = new Date();
    if (
      serverEnv.QUIETER_DEPLOYMENT_ENV === "production" &&
      serverEnv.QUIETER_SELF_HOSTED !== true
    ) {
      await lockGmailLiveSubject(database, input.tokenInfo.sub);
    }
    await lockMailboxAddress(database, input.emailAddress);
    const [addressConflict] = await database
      .select({ id: mailbox.id })
      .from(mailbox)
      .where(
        and(
          eq(mailbox.emailAddress, input.emailAddress),
          ne(mailbox.id, input.mailboxId)
        )
      )
      .limit(1);
    if (addressConflict !== undefined) {
      throw new ORPCError("CONFLICT", {
        message: "That address is already connected to another mailbox.",
      });
    }
    const [existing] =
      existingMailboxId === null
        ? []
        : await database
            .select({ status: mailbox.status })
            .from(mailbox)
            .innerJoin(
              gmailCredential,
              eq(gmailCredential.mailboxId, mailbox.id)
            )
            .where(
              and(
                eq(mailbox.id, existingMailboxId),
                eq(mailbox.ownerUserId, input.ownerUserId),
                input.organizationId === null
                  ? isNull(mailbox.organizationId)
                  : eq(mailbox.organizationId, input.organizationId),
                eq(mailbox.provider, MAILBOX_PROVIDER_GMAIL),
                eq(gmailCredential.googleSubject, input.tokenInfo.sub)
              )
            )
            .for("update", { of: mailbox });
    if (existingMailboxId !== null && existing === undefined) {
      throw new ORPCError("NOT_FOUND", { message: "Gmail mailbox not found." });
    }
    if (refreshToken.kind === "reuse") {
      const [currentCredential] = await database
        .select({ mailboxId: gmailCredential.mailboxId })
        .from(gmailCredential)
        .where(
          and(
            eq(gmailCredential.mailboxId, input.mailboxId),
            eq(gmailCredential.encryptedRefreshToken, refreshToken.encrypted),
            eq(gmailCredential.scopes, refreshToken.scopes)
          )
        )
        .for("update");
      if (existing?.status !== "connected" || currentCredential === undefined) {
        throw new ORPCError("CONFLICT", {
          message:
            "Gmail access changed while connecting. Reconnect Gmail to try again.",
        });
      }
    }
    const mailboxWrite = existingMailboxId
      ? database
          .update(mailbox)
          .set({
            emailAddress: input.emailAddress,
            status: "connected",
            updatedAt: now,
          })
          .where(
            and(
              eq(mailbox.id, existingMailboxId),
              eq(mailbox.ownerUserId, input.ownerUserId)
            )
          )
      : database.insert(mailbox).values({
          createdAt: now,
          displayName: DEFAULT_GMAIL_MAILBOX_NAME,
          emailAddress: input.emailAddress,
          id: input.mailboxId,
          organizationId: input.organizationId,
          ownerUserId: input.ownerUserId,
          provider: MAILBOX_PROVIDER_GMAIL,
          status: "connected",
          updatedAt: now,
        });
    const encryptedAccessToken = encryptGmailToken(
      input.tokenResponse.access_token,
      { mailboxId: input.mailboxId, userId: input.ownerUserId },
      "access"
    );
    await mailboxWrite;
    await database
      .insert(gmailCaptureState)
      .values({
        createdAt: now,
        historyId: input.historyId,
        mailboxId: input.mailboxId,
        updatedAt: now,
      })
      .onConflictDoNothing();
    await database
      .insert(gmailWatchState)
      .values({
        createdAt: now,
        historyId: input.historyId,
        mailboxId: input.mailboxId,
        schedulerRepairAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        set: { schedulerRepairAt: now },
        target: gmailWatchState.mailboxId,
      });
    await database
      .insert(gmailCredential)
      .values({
        accessTokenExpiresAt: new Date(
          now.getTime() + input.tokenResponse.expires_in * 1000
        ),
        createdAt: now,
        encryptedAccessToken,
        encryptedRefreshToken: refreshToken.encrypted,
        googleSubject: input.tokenInfo.sub,
        mailboxId: input.mailboxId,
        scopes: input.tokenResponse.scope,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        set: {
          accessTokenExpiresAt: new Date(
            now.getTime() + input.tokenResponse.expires_in * 1000
          ),
          encryptedAccessToken,
          encryptedRefreshToken: refreshToken.encrypted,
          googleSubject: input.tokenInfo.sub,
          scopes: input.tokenResponse.scope,
          updatedAt: now,
        },
        target: gmailCredential.mailboxId,
      });
  };
  if (existingMailboxId === null) {
    if (input.organizationId === null) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Create a team before connecting Gmail.",
      });
    }
    await withGmailMailboxCapacity(
      {
        mailboxId: null,
        organizationId: input.organizationId,
        userId: input.ownerUserId,
      },
      persist
    );
  } else {
    await db.transaction(persist);
  }
};

export const connectGmailOAuthGrant = async (
  input: Awaited<ReturnType<typeof exchangeGmailOAuthGrant>> & {
    target:
      | { kind: "sign-in" }
      | {
          capability?: "calendar";
          kind: "connect";
          mailboxId: string | null;
          organizationId: string | null;
        };
    userId: string;
  }
) => {
  const { target, tokenInfo, tokenResponse, userId } = input;
  await assertGmailAccessAllowed(userId);
  const grantedScopes = new Set(tokenResponse.scope.trim().split(/\s+/u));
  const wantsCalendar =
    target.kind === "connect" && target.capability === "calendar";
  const calendarGranted = CALENDAR_SCOPES.every((scope) =>
    grantedScopes.has(scope)
  );
  if (wantsCalendar && !calendarGranted && target.mailboxId !== null) {
    const [targetMailbox] = await loadGmailOAuthMailboxConflicts({
      emailAddress: normalizeEmailAddress(tokenInfo.email),
      mailboxId: target.mailboxId,
      tokenSubject: tokenInfo.sub,
    });
    if (
      targetMailbox?.ownerUserId !== userId ||
      targetMailbox.googleSubject !== tokenInfo.sub
    ) {
      throw new ORPCError("BAD_REQUEST", {
        message:
          "Reconnect by selecting the same Google account used by this mailbox.",
      });
    }
    await assertTeamActive(targetMailbox.organizationId);
    return {
      mailboxId: target.mailboxId,
      status: "calendar_permission_required" as const,
    };
  }
  if (!REQUIRED_GMAIL_SCOPES.every((scope) => grantedScopes.has(scope))) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Grant Gmail access to connect this mailbox.",
    });
  }
  const emailAddress = normalizeEmailAddress(tokenInfo.email);
  const targetMailboxId = target.kind === "connect" ? target.mailboxId : null;
  const [targetMailbox, duplicateCredential, duplicateAddress] =
    await loadGmailOAuthMailboxConflicts({
      emailAddress,
      mailboxId: targetMailboxId,
      tokenSubject: tokenInfo.sub,
    });
  if (targetMailboxId !== null && targetMailbox === null) {
    throw new ORPCError("BAD_REQUEST", {
      message: "This Gmail mailbox is no longer available to reconnect.",
    });
  }
  assertGmailOAuthMailboxAvailability({
    duplicateAddress,
    duplicateCredential,
    sessionUserId: userId,
    targetMailbox,
    tokenSubject: tokenInfo.sub,
  });

  const existing = targetMailbox ?? duplicateCredential ?? duplicateAddress;
  const existingMailboxId = existing?.mailboxId ?? null;
  let organizationId: string | null;
  if (existing !== null) {
    ({ organizationId } = existing);
  } else if (target.kind === "connect") {
    ({ organizationId } = target);
  } else {
    const [team] = await listUserOrganizations(userId);
    organizationId = team?.id ?? null;
  }
  if (target.kind === "connect" && target.organizationId !== organizationId) {
    await assertTeamActive(target.organizationId);
  }
  await assertTeamActive(organizationId);
  const profile = await getGmailProfile(tokenResponse.access_token);
  if (emailAddress !== normalizeEmailAddress(profile.emailAddress)) {
    throw new Error("The Google identity and Gmail mailbox do not match.");
  }
  if (!profile.historyId || !/^\d+$/u.test(profile.historyId)) {
    throw new Error("Mailbox has no reliable capture baseline.");
  }

  const mailboxId = existingMailboxId ?? randomUUID();
  let refreshToken: GmailOAuthRefreshToken | null = null;
  if (tokenResponse.refresh_token !== undefined) {
    refreshToken = {
      encrypted: encryptGmailToken(
        tokenResponse.refresh_token,
        { mailboxId, userId },
        "refresh"
      ),
      kind: "new",
    };
  } else if (existing?.encryptedRefreshToken && existing.scopes) {
    const currentScopes = new Set(existing.scopes.trim().split(/\s+/u));
    if (
      currentScopes.size === grantedScopes.size &&
      [...grantedScopes].every((scope) => currentScopes.has(scope))
    ) {
      refreshToken = {
        encrypted: existing.encryptedRefreshToken,
        kind: "reuse",
        scopes: existing.scopes,
      };
    }
  }
  if (refreshToken === null) {
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Google did not grant ongoing access. Reconnect Gmail and grant access.",
    });
  }

  await persistGmailOAuthMailbox({
    emailAddress,
    existingMailboxId,
    historyId: profile.historyId,
    mailboxId,
    organizationId,
    ownerUserId: userId,
    refreshToken,
    tokenInfo,
    tokenResponse,
  });
  await signalGmailMailbox({ kind: "sync", mailboxId });
  try {
    const { queueMailboxMemoryBootstrap } =
      await import("../ai-memory-capture");
    await queueMailboxMemoryBootstrap({ mailboxId, userId });
  } catch (error) {
    if (
      !(error instanceof ORPCError) ||
      (error.code !== "NOT_FOUND" && error.code !== "FORBIDDEN")
    ) {
      reportError(new Error("Recent mail learning could not be queued."), {
        operation: "mailbox:queue-mail-memory",
      });
    }
  }
  let status: "connected" | "already_connected" | "calendar_connected" =
    "connected";
  if (wantsCalendar) {
    status = "calendar_connected";
  } else if (
    target.kind === "connect" &&
    target.mailboxId === null &&
    existingMailboxId !== null
  ) {
    status = "already_connected";
  }
  return { mailboxId, status };
};

export const getGmailOAuthCallbackContext = async (input: {
  headers: Headers;
  state: string;
}) => {
  const { getSessionWithOrganization } = await import("@quieter/auth/session");
  const session = await getSessionWithOrganization(input.headers);
  if (session?.user === undefined || session.session === undefined) {
    return null;
  }
  const [context] = await db
    .select({
      capability: gmailOAuthState.capability,
      mailboxId: gmailOAuthState.mailboxId,
      returnTo: gmailOAuthState.returnTo,
    })
    .from(gmailOAuthState)
    .where(
      and(
        eq(gmailOAuthState.id, gmailStateId(input.state, session.session.id)),
        eq(gmailOAuthState.userId, session.user.id)
      )
    )
    .limit(1);
  return context === undefined
    ? null
    : { ...context, returnTo: normalizeReturnTo(context.returnTo) };
};

export const completeGmailOAuth = async (input: {
  code: string;
  headers: Headers;
  state: string;
}) => {
  // Only this browser callback reads a session. Importing the session helper at module
  // scope pulls better-auth and its Kysely adapter into every handler that touches a
  // mailbox, including background workers that authenticate without a browser session.
  const { getSessionWithOrganization } = await import("@quieter/auth/session");
  const session = await getSessionWithOrganization(input.headers);
  if (session?.user === undefined || session.session === undefined) {
    throw new ORPCError("UNAUTHORIZED", {
      message: "Sign in before connecting Gmail.",
    });
  }

  const [oauthState] = await db
    .delete(gmailOAuthState)
    .where(
      and(
        eq(gmailOAuthState.id, gmailStateId(input.state, session.session.id)),
        eq(gmailOAuthState.userId, session.user.id),
        gt(gmailOAuthState.expiresAt, new Date())
      )
    )
    .returning();

  if (oauthState === undefined) {
    throw new ORPCError("BAD_REQUEST", {
      message: "This Gmail connection request is invalid or expired.",
    });
  }

  const grant = await exchangeGmailOAuthGrant({
    code: input.code,
    codeVerifier: oauthState.codeVerifier,
  });
  const result = await connectGmailOAuthGrant({
    ...grant,
    target: {
      capability: oauthState.capability ?? undefined,
      kind: "connect",
      mailboxId: oauthState.mailboxId,
      organizationId: oauthState.organizationId,
    },
    userId: session.user.id,
  });

  return {
    ...result,
    returnTo: normalizeReturnTo(oauthState.returnTo),
  };
};

export const disconnectGmailMailbox = async (input: {
  scheduleBackgroundTask?: (task: Promise<unknown>) => void;
  mailboxId: string;
  userId: string;
}) => {
  const owned = await assertOwnedGmailMailbox(input);
  const subject = await db.transaction(async (tx) => {
    // Account deletion takes the user lock before locking the owner's mailboxes.
    await tx
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, input.userId))
      .for("update");
    await tx.execute(
      sql`select set_config('quieter.action_protocol', 'personal-actions-v1', true)`
    );
    await pausePersonalAgentConnections(
      {
        connectionIds: [input.mailboxId],
        disconnectMailboxId: input.mailboxId,
        userId: input.userId,
      },
      tx
    );
    const [credential] =
      serverEnv.QUIETER_DEPLOYMENT_ENV === "staging"
        ? await tx
            .select({ subject: gmailCredential.googleSubject })
            .from(gmailCredential)
            .where(eq(gmailCredential.mailboxId, input.mailboxId))
        : [];
    const [deletedMailbox] = await tx
      .delete(mailbox)
      .where(
        and(
          eq(mailbox.id, input.mailboxId),
          eq(mailbox.ownerUserId, input.userId),
          owned.organizationId === null
            ? isNull(mailbox.organizationId)
            : eq(mailbox.organizationId, owned.organizationId),
          eq(mailbox.provider, MAILBOX_PROVIDER_GMAIL)
        )
      )
      .returning({ id: mailbox.id });

    if (deletedMailbox === undefined) {
      throw new ORPCError("NOT_FOUND", {
        message: "Gmail mailbox not found.",
      });
    }

    await tx
      .update(user)
      .set({ defaultMailboxId: null, updatedAt: new Date() })
      .where(
        and(
          eq(user.id, input.userId),
          eq(user.defaultMailboxId, input.mailboxId)
        )
      );
    return credential?.subject;
  });
  if (subject) {
    const release = releaseGmailLiveOnStagingDisconnect(subject);
    if (input.scheduleBackgroundTask) {
      input.scheduleBackgroundTask(release);
    } else {
      await release;
    }
  }
  await signalGmailMailbox({ kind: "sync", mailboxId: input.mailboxId });
  return { disconnected: true, mailboxId: input.mailboxId };
};

export const moveGmailMailbox = async (input: {
  mailboxId: string;
  organizationId: string;
  userId: string;
}) => {
  await assertOrganizationMembership(input.userId, input.organizationId);

  return await withGmailMailboxCapacity(input, async (database) => {
    const [updatedMailbox] = await database
      .update(mailbox)
      .set({
        divisionId: null,
        organizationId: input.organizationId,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(mailbox.id, input.mailboxId),
          eq(mailbox.ownerUserId, input.userId),
          eq(mailbox.provider, MAILBOX_PROVIDER_GMAIL)
        )
      )
      .returning({ id: mailbox.id, organizationId: mailbox.organizationId });
    if (updatedMailbox === undefined) {
      throw new ORPCError("NOT_FOUND", { message: "Gmail mailbox not found." });
    }
    await database
      .update(mailHistoryRun)
      .set({ items: [], state: "stopped" })
      .where(
        and(
          eq(mailHistoryRun.mailboxId, input.mailboxId),
          ne(mailHistoryRun.organizationId, input.organizationId),
          notInArray(mailHistoryRun.state, ["stopped", "done"])
        )
      );
    return updatedMailbox;
  });
};

export const updateGmailMailboxDisplayName = async (input: {
  displayName: string | null;
  mailboxId: string;
  userId: string;
}) => {
  await assertOwnedGmailMailbox({
    mailboxId: input.mailboxId,
    userId: input.userId,
  });

  const [updatedMailbox] = await db
    .update(mailbox)
    .set({
      displayName: input.displayName ? input.displayName.trim() : null,
      updatedAt: new Date(),
    })
    .where(eq(mailbox.id, input.mailboxId))
    .returning({
      displayName: mailbox.displayName,
      mailboxId: mailbox.id,
    });
  if (updatedMailbox === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Gmail mailbox not found." });
  }
  return updatedMailbox;
};
