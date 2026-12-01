import { createHash, randomBytes, randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import type {
  MailboxAccessMode,
  MailboxConnectionStatus,
  MailboxGrantRole,
  PersistedMailboxProvider,
} from "@quieter/database/schema";
import {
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
  managedMailMessage,
  member,
  organization,
  organizationApiMailMessage,
  organizationDivision,
  organizationDivisionMember,
  user,
} from "@quieter/database/schema";
import { getGmailMessageCount, getGmailProfile } from "@quieter/gmail";
import { getMailboxCapabilities } from "@quieter/mail/data-plane";
import { getOrganizationApiMailboxId } from "@quieter/mail/messages";
import { reportError } from "@quieter/observability";
import {
  and,
  asc,
  count,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  ne,
  sql,
} from "drizzle-orm";
import { z } from "zod";

import {
  CALENDAR_SCOPES,
  encryptSecret,
  getGmailOAuthConfig,
  GMAIL_SCOPES,
  REQUIRED_GMAIL_SCOPES,
  runAuthorizedGmailMailbox,
} from "../gmail-mailbox-access";
import { pausePersonalAgentConnections } from "../mail-agent/authority";
import {
  assertOwnedGmailMailbox,
  getAuthorizedManagedMailbox,
  getStrongestMailboxGrantRole,
  MAILBOX_PROVIDER_GMAIL,
  MAILBOX_PROVIDER_MANAGED,
} from "./access";
import {
  DEFAULT_GMAIL_MAILBOX_NAME,
  getGmailMailboxDisplayName,
} from "./display-name";
import {
  getGmailMailboxCapacity,
  withGmailMailboxCapacity,
} from "./gmail-capacity";
import { signalGmailMailbox } from "./gmail-mailbox-signal";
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

const normalizeReturnTo = (returnTo: string | undefined) => {
  const normalized = returnTo?.trim();
  if (
    normalized === undefined ||
    !normalized.startsWith("/") ||
    normalized.startsWith("//") ||
    // oxlint-disable-next-line eslint/no-control-regex -- Reject control characters before URL normalization can discard them.
    /[\\\u0000-\u001F\u007F]/u.test(returnTo ?? "")
  ) {
    return "/settings";
  }
  const origin = "https://quieter.invalid";
  const returnUrl = new URL(normalized, origin);
  if (returnUrl.origin !== origin || returnUrl.pathname.startsWith("//")) {
    return "/settings";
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
};

const toMailboxListItem = (
  record: {
    accessMode?: MailboxAccessMode | null;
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
    includeApiSentMessages?: boolean | null;
    signatureHtml?: string | null;
    signatureText?: string | null;
    organizationId: string | null;
    ownerUserId: string | null;
    provider: "api" | "gmail" | "managed";
    senderDomain?: string | null;
    status: "connected" | "needs_reconnect";
    unreadNonSpamCount?: number | null;
  },
  group: MailboxGroupMetadata
): MailboxListItem => ({
  accessMode:
    record.provider === MAILBOX_PROVIDER_MANAGED
      ? (record.accessMode ?? "shared")
      : null,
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
  id: record.id,
  includeApiSentMessages: record.includeApiSentMessages ?? false,
  organizationId: record.organizationId ?? "",
  ownerUserId: record.ownerUserId,
  provider: record.provider,
  senderDomain: record.senderDomain ?? null,
  signatureHtml: record.signatureHtml ?? null,
  signatureText: record.signatureText ?? null,
  unreadNonSpamCount: record.unreadNonSpamCount ?? 0,
  usefulDetailsEnabled: false,
});

const listManagedUnreadNonSpamCounts = async (mailboxIds: string[]) => {
  if (mailboxIds.length === 0) {
    return new Map<string, number>();
  }

  const rows = await db
    .select({
      count: count(),
      mailboxId: managedMailMessage.mailboxId,
    })
    .from(managedMailMessage)
    .where(
      and(
        inArray(managedMailMessage.mailboxId, mailboxIds),
        eq(managedMailMessage.direction, "inbound"),
        eq(managedMailMessage.isRead, false),
        inArray(managedMailMessage.mailboxState, ["active", "done"])
      )
    )
    .groupBy(managedMailMessage.mailboxId);

  return new Map(rows.map((record) => [record.mailboxId, record.count]));
};

export const listAccessibleMailboxState = async (input: { userId: string }) => {
  const organizations = await listUserOrganizations(input.userId);

  const [
    gmailMailboxes,
    directManagedMailboxes,
    divisionManagedMailboxes,
    ownedManagedMailboxes,
    apiMessageCounts,
  ] = await Promise.all([
    db
      .select({
        autoLabelEnabled: mailboxAutomationSettings.autoLabelEnabled,
        displayName: mailbox.displayName,
        divisionId: mailbox.divisionId,
        divisionName: organizationDivision.name,
        emailAddress: mailbox.emailAddress,
        gmailCredentialMailboxId: gmailCredential.mailboxId,
        id: mailbox.id,
        includeApiSentMessages: mailbox.includeApiSentMessages,
        organizationId: mailbox.organizationId,
        ownerUserId: mailbox.ownerUserId,
        provider: mailbox.provider,
        signatureHtml: mailbox.signatureHtml,
        signatureText: mailbox.signatureText,
        status: mailbox.status,
      })
      .from(mailbox)
      .leftJoin(gmailCredential, eq(gmailCredential.mailboxId, mailbox.id))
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
          eq(mailbox.ownerUserId, input.userId),
          eq(mailbox.provider, MAILBOX_PROVIDER_GMAIL)
        )
      )
      .orderBy(asc(mailbox.emailAddress)),
    db
      .select({
        accessMode: mailbox.accessMode,
        autoLabelEnabled: mailboxAutomationSettings.autoLabelEnabled,
        directGrantRole: mailboxGrant.role,
        displayName: mailbox.displayName,
        divisionId: mailbox.divisionId,
        divisionName: organizationDivision.name,
        emailAddress: mailbox.emailAddress,
        grantRole: mailboxGrant.role,
        id: mailbox.id,
        includeApiSentMessages: mailbox.includeApiSentMessages,
        organizationId: mailbox.organizationId,
        ownerUserId: mailbox.managedOwnerUserId,
        provider: mailbox.provider,
        senderDomain: mailDomain.domain,
        signatureHtml: mailbox.signatureHtml,
        signatureText: mailbox.signatureText,
        status: mailbox.status,
      })
      .from(mailboxGrant)
      .innerJoin(mailbox, eq(mailbox.id, mailboxGrant.mailboxId))
      .leftJoin(mailDomain, mailboxSenderDomainJoin)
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
          eq(member.id, mailboxGrant.memberId),
          eq(member.userId, mailboxGrant.userId),
          eq(member.userId, input.userId),
          eq(member.organizationId, mailbox.organizationId)
        )
      )
      .where(
        and(
          eq(mailboxGrant.userId, input.userId),
          eq(mailbox.provider, MAILBOX_PROVIDER_MANAGED)
        )
      )
      .orderBy(asc(mailbox.emailAddress)),
    db
      .select({
        accessDivisionId: organizationDivision.id,
        accessDivisionName: organizationDivision.name,
        accessMode: mailbox.accessMode,
        autoLabelEnabled: mailboxAutomationSettings.autoLabelEnabled,
        directGrantRole: mailboxGrant.role,
        displayName: mailbox.displayName,
        divisionGrantRole: mailboxDivisionGrant.role,
        divisionId: mailbox.divisionId,
        divisionName: organizationDivision.name,
        emailAddress: mailbox.emailAddress,
        grantRole: mailboxDivisionGrant.role,
        id: mailbox.id,
        includeApiSentMessages: mailbox.includeApiSentMessages,
        organizationId: mailbox.organizationId,
        ownerUserId: mailbox.managedOwnerUserId,
        provider: mailbox.provider,
        senderDomain: mailDomain.domain,
        signatureHtml: mailbox.signatureHtml,
        signatureText: mailbox.signatureText,
        status: mailbox.status,
      })
      .from(mailboxDivisionGrant)
      .innerJoin(mailbox, eq(mailbox.id, mailboxDivisionGrant.mailboxId))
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
      .leftJoin(mailDomain, mailboxSenderDomainJoin)
      .leftJoin(
        mailboxAutomationSettings,
        eq(mailboxAutomationSettings.mailboxId, mailbox.id)
      )
      .where(
        and(
          eq(mailbox.provider, MAILBOX_PROVIDER_MANAGED),
          // Private managed mailboxes are never reachable through divisions.
          isNull(mailbox.managedOwnerUserId),
          eq(organizationDivision.organizationId, mailbox.organizationId)
        )
      )
      .orderBy(asc(mailbox.emailAddress)),
    db
      .select({
        accessMode: mailbox.accessMode,
        autoLabelEnabled: mailboxAutomationSettings.autoLabelEnabled,
        displayName: mailbox.displayName,
        divisionId: mailbox.divisionId,
        divisionName: organizationDivision.name,
        emailAddress: mailbox.emailAddress,
        id: mailbox.id,
        includeApiSentMessages: mailbox.includeApiSentMessages,
        organizationId: mailbox.organizationId,
        ownerUserId: mailbox.managedOwnerUserId,
        provider: mailbox.provider,
        senderDomain: mailDomain.domain,
        signatureHtml: mailbox.signatureHtml,
        signatureText: mailbox.signatureText,
        status: mailbox.status,
      })
      .from(mailbox)
      .innerJoin(
        member,
        and(
          eq(member.userId, input.userId),
          eq(member.organizationId, mailbox.organizationId)
        )
      )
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
      .where(
        organizations.length > 0
          ? inArray(
              organizationApiMailMessage.organizationId,
              organizations.map((org) => org.id)
            )
          : undefined
      )
      .groupBy(organizationApiMailMessage.organizationId),
  ]);
  const managedUnreadCountsByMailboxId = await listManagedUnreadNonSpamCounts([
    ...directManagedMailboxes.map((record) => record.id),
    ...divisionManagedMailboxes.map((record) => record.id),
    ...ownedManagedMailboxes.map((record) => record.id),
  ]);
  const apiMessageCountsByOrganizationId = new Map(
    apiMessageCounts.map((record) => [record.organizationId, record.count])
  );
  const divisions =
    organizations.length === 0
      ? []
      : await db
          .select({
            id: organizationDivision.id,
            name: organizationDivision.name,
          })
          .from(organizationDivision)
          .where(
            inArray(
              organizationDivision.organizationId,
              organizations.map((org) => org.id)
            )
          );
  const divisionNamesById = new Map(
    divisions.map((division) => [division.id, division.name])
  );

  type ManagedMailboxRecord = {
    accessMode: MailboxAccessMode;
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
    includeApiSentMessages: boolean | null;
    organizationId: string | null;
    ownerUserId: string | null;
    provider: PersistedMailboxProvider;
    senderDomain: string | null;
    status: MailboxConnectionStatus;
  };
  const managedMailboxRecords = new Map<string, ManagedMailboxRecord>();

  for (const record of directManagedMailboxes) {
    managedMailboxRecords.set(record.id, { ...record, divisionGrantRoles: [] });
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

    return {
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

  const organizationIds = new Set(organizations.map((record) => record.id));
  const recoveredMailboxes = gmailMailboxes.filter(
    (record) =>
      record.organizationId === null ||
      !organizationIds.has(record.organizationId)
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

  return { groups };
};

export const listAccessibleGmailUnreadCounts = async (input: {
  signal?: AbortSignal;
  userId: string;
}) => {
  input.signal?.throwIfAborted();
  const gmailMailboxes = await db
    .select({
      gmailCredentialMailboxId: gmailCredential.mailboxId,
      id: mailbox.id,
      status: mailbox.status,
    })
    .from(mailbox)
    .leftJoin(gmailCredential, eq(gmailCredential.mailboxId, mailbox.id))
    .where(
      and(
        eq(mailbox.ownerUserId, input.userId),
        eq(mailbox.provider, MAILBOX_PROVIDER_GMAIL)
      )
    );

  const deadline = AbortSignal.timeout(5000);
  const signal = input.signal
    ? AbortSignal.any([input.signal, deadline])
    : deadline;
  const counts = await Promise.all(
    gmailMailboxes.map(async (record) => {
      let unreadNonSpamCount: number | null = 0;
      if (record.status === "connected" && record.gmailCredentialMailboxId) {
        try {
          unreadNonSpamCount =
            (await runAuthorizedGmailMailbox(
              { mailboxId: record.id, signal, userId: input.userId },
              async (accessToken) =>
                await getGmailMessageCount(accessToken, {
                  accurateUpTo: 99,
                  countBy: "threads",
                  query: "is:unread -in:spam -in:trash",
                  signal,
                })
            )) ?? 0;
        } catch {
          unreadNonSpamCount = null;
        }
      }
      return { mailboxId: record.id, unreadNonSpamCount };
    })
  );
  input.signal?.throwIfAborted();
  return counts;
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
    if (!(error instanceof ORPCError)) {
      throw error;
    }
    throw new ORPCError("NOT_FOUND", {
      data: { resource: "mailbox" },
      message: "Mailbox not found.",
    });
  }
};

export const getGmailAuthorizationUrl = (input: {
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
  authorizationUrl.searchParams.set("scope", GMAIL_SCOPES.join(" "));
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
  if (input.capability === "calendar" && !input.mailboxId) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Choose a Gmail mailbox before enabling calendar access.",
    });
  }

  await db
    .delete(gmailOAuthState)
    .where(lt(gmailOAuthState.expiresAt, new Date()));

  // Onboarding passes the address from the identity sign-in so the first
  // connection skips Google's account picker. Reconnects override it below
  // with the mailbox's own address.
  let loginHint: string | null = input.loginHint || null;
  let organizationId: string | null = null;
  if (input.mailboxId) {
    const [existingMailbox] = await db
      .select({ emailAddress: mailbox.emailAddress })
      .from(mailbox)
      .where(
        and(
          eq(mailbox.id, input.mailboxId),
          eq(mailbox.ownerUserId, input.userId),
          eq(mailbox.provider, MAILBOX_PROVIDER_GMAIL)
        )
      )
      .limit(1);

    if (existingMailbox === undefined) {
      throw new ORPCError("NOT_FOUND", { message: "Gmail mailbox not found." });
    }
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
    const capacity = await getGmailMailboxCapacity(organizationId);
    if (capacity.used >= capacity.limit) {
      throw new ORPCError("FORBIDDEN", {
        message: `This team has reached its limit of ${capacity.limit} Gmail accounts. Disconnect an account or upgrade your plan.`,
      });
    }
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
        : "/settings",
    userId: input.userId,
  });

  return {
    authorizationUrl: getGmailAuthorizationUrl({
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
    const encryptedAccessToken = encryptSecret(
      input.tokenResponse.access_token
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
  const profile = await getGmailProfile(tokenResponse.access_token);
  const emailAddress = normalizeEmailAddress(profile.emailAddress);
  if (emailAddress !== normalizeEmailAddress(tokenInfo.email)) {
    throw new Error("The Google identity and Gmail mailbox do not match.");
  }
  if (!profile.historyId || !/^\d+$/u.test(profile.historyId)) {
    throw new Error("Mailbox has no reliable capture baseline.");
  }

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
  const mailboxId = existingMailboxId ?? randomUUID();
  let refreshToken: GmailOAuthRefreshToken | null = null;
  if (tokenResponse.refresh_token !== undefined) {
    refreshToken = {
      encrypted: encryptSecret(tokenResponse.refresh_token),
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

  let organizationId: string | null = null;
  if (existingMailboxId === null) {
    if (target.kind === "connect") {
      ({ organizationId } = target);
    } else {
      const [team] = await listUserOrganizations(userId);
      organizationId = team?.id ?? null;
    }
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
  mailboxId: string;
  userId: string;
}) => {
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('quieter.action_protocol', 'personal-actions-v1', true)`
    );
    await pausePersonalAgentConnections(
      { connectionIds: [input.mailboxId], userId: input.userId },
      tx
    );
    const [deletedMailbox] = await tx
      .delete(mailbox)
      .where(
        and(
          eq(mailbox.id, input.mailboxId),
          eq(mailbox.ownerUserId, input.userId),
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
  });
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

export const updateMailboxSignature = async (input: {
  mailboxId: string;
  signatureHtml: string | null;
  signatureText: string | null;
  userId: string;
}) => {
  const [selectedMailbox] = await db
    .select({ provider: mailbox.provider })
    .from(mailbox)
    .where(eq(mailbox.id, input.mailboxId))
    .limit(1);
  if (selectedMailbox === undefined) {
    throw new ORPCError("NOT_FOUND", {
      data: { resource: "mailbox" },
      message: "Mailbox not found.",
    });
  }

  if (selectedMailbox.provider === MAILBOX_PROVIDER_GMAIL) {
    await assertOwnedGmailMailbox({
      mailboxId: input.mailboxId,
      userId: input.userId,
    });
  } else {
    await getAuthorizedManagedMailbox({
      mailboxId: input.mailboxId,
      requiredRoles: ["manager"],
      userId: input.userId,
    });
  }

  return await db.transaction(async (tx) => {
    const [lockedMailbox] = await tx
      .select({ ownerUserId: mailbox.ownerUserId, provider: mailbox.provider })
      .from(mailbox)
      .where(eq(mailbox.id, input.mailboxId))
      .limit(1)
      .for("update");
    if (lockedMailbox === undefined) {
      throw new ORPCError("NOT_FOUND", {
        data: { resource: "mailbox" },
        message: "Mailbox not found.",
      });
    }
    if (lockedMailbox.provider === MAILBOX_PROVIDER_GMAIL) {
      if (lockedMailbox.ownerUserId !== input.userId) {
        throw new ORPCError("NOT_FOUND", {
          message: "Gmail mailbox not found.",
        });
      }
    } else {
      await getAuthorizedManagedMailbox(
        {
          mailboxId: input.mailboxId,
          requiredRoles: ["manager"],
          userId: input.userId,
        },
        tx
      );
    }
    const [updated] = await tx
      .update(mailbox)
      .set({
        signatureHtml: input.signatureHtml ? input.signatureHtml.trim() : null,
        signatureText: input.signatureText ? input.signatureText.trim() : null,
        updatedAt: new Date(),
      })
      .where(eq(mailbox.id, input.mailboxId))
      .returning({
        mailboxId: mailbox.id,
        signatureHtml: mailbox.signatureHtml,
        signatureText: mailbox.signatureText,
      });
    if (updated === undefined) {
      throw new ORPCError("NOT_FOUND", {
        data: { resource: "mailbox" },
        message: "Mailbox not found.",
      });
    }
    return updated;
  });
};
