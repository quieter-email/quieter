import {
  getOrganizationBillingEntitlement,
  getStoredOrganizationBillingEntitlement,
} from "@quieter/billing/entitlements";
import { db } from "@quieter/database/client";
import { inboundMailDomainReady } from "@quieter/database/mail-domain-state";
import type {
  MailboxConnectionStatus,
  MailboxGrantRole,
  ManagedImapCredentialScope,
} from "@quieter/database/schema";
import { mailDomain } from "@quieter/database/schema";
import { getMailboxCapabilities } from "@quieter/mail/data-plane";
import { and, eq } from "drizzle-orm";

export type ManagedImapIneligibleReason =
  | "billing_inactive"
  | "domain_unready"
  | "mailbox_disconnected"
  | "mailbox_wildcard_unsupported";

export type ManagedImapEligibilityResult =
  | {
      domain: string;
      eligible: true;
      normalizedEmailAddress: string;
    }
  | {
      eligible: false;
      reason: ManagedImapIneligibleReason;
    };

export const normalizeImapUsername = (emailAddress: string): string =>
  emailAddress.trim().toLowerCase();

export const extractNamedMailboxDomain = (
  emailAddress: string
): string | null => {
  const normalized = normalizeImapUsername(emailAddress);
  if (
    normalized === "" ||
    normalized.startsWith("*@") ||
    /\s/u.test(normalized)
  ) {
    return null;
  }
  const atIndex = normalized.indexOf("@");
  if (atIndex <= 0 || atIndex !== normalized.lastIndexOf("@")) {
    return null;
  }
  const domain = normalized.slice(atIndex + 1);
  return domain.length > 0 ? domain : null;
};

export const resolveManagedImapRoleWriteCapability = (
  role: MailboxGrantRole
): boolean => getMailboxCapabilities({ provider: "managed", role }).canMarkRead;

export const resolveManagedImapWriteAccess = (input: {
  credentialScope: ManagedImapCredentialScope;
  role: MailboxGrantRole;
  sessionScope: ManagedImapCredentialScope;
}): boolean =>
  input.credentialScope === "read_write" &&
  input.sessionScope === "read_write" &&
  resolveManagedImapRoleWriteCapability(input.role);

export const evaluateManagedImapEligibility = async (
  input: {
    emailAddress: string;
    organizationId: string;
    status: MailboxConnectionStatus;
  },
  options: {
    database?: Pick<typeof db, "select">;
    transactional?: boolean;
  } = {}
): Promise<ManagedImapEligibilityResult> => {
  if (input.status !== "connected") {
    return { eligible: false, reason: "mailbox_disconnected" };
  }
  const normalizedEmailAddress = normalizeImapUsername(input.emailAddress);
  const domain = extractNamedMailboxDomain(normalizedEmailAddress);
  if (domain === null) {
    return { eligible: false, reason: "mailbox_wildcard_unsupported" };
  }

  const database = options.database ?? db;
  const [readyDomain] = await database
    .select({ id: mailDomain.id })
    .from(mailDomain)
    .where(
      and(
        eq(mailDomain.organizationId, input.organizationId),
        eq(mailDomain.domain, domain),
        inboundMailDomainReady
      )
    )
    .limit(1);

  if (readyDomain === undefined) {
    return { eligible: false, reason: "domain_unready" };
  }

  const entitlement =
    options.transactional === true
      ? await getStoredOrganizationBillingEntitlement({
          database,
          feature: "organizationMail",
          organizationId: input.organizationId,
        })
      : await getOrganizationBillingEntitlement({
          feature: "organizationMail",
          organizationId: input.organizationId,
        });

  if (!entitlement.hasAccess) {
    return { eligible: false, reason: "billing_inactive" };
  }

  return {
    domain,
    eligible: true,
    normalizedEmailAddress,
  };
};
