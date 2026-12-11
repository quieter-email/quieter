import {
  getOrganizationBillingEntitlement,
  isActiveBillingStatus,
  isActiveBillingSubscription,
  isLocalDevelopmentBillingEntitlementEnabled,
} from "@quieter/billing/entitlements";
import {
  billingProductIdSchema,
  productHasManagedMail,
} from "@quieter/billing/plans";
import { db } from "@quieter/database/client";
import { inboundMailDomainReady } from "@quieter/database/mail-domain-state";
import type {
  MailboxConnectionStatus,
  MailboxGrantRole,
  ManagedImapCredentialScope,
} from "@quieter/database/schema";
import {
  billingAccountSettings,
  billingEntitlementOverride,
  billingSubscription,
  mailDomain,
  member,
  organization,
  user,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { getMailboxCapabilities } from "@quieter/mail/data-plane";
import { and, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";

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

const checkStoredOrganizationMailEntitlementInTx = async (
  organizationId: string,
  database: Pick<typeof db, "select">,
  now = new Date()
): Promise<boolean> => {
  if (isLocalDevelopmentBillingEntitlementEnabled()) {
    return true;
  }

  const [owner] = await database
    .select({ userId: member.userId })
    .from(organization)
    .innerJoin(
      member,
      and(
        eq(member.organizationId, organization.id),
        eq(member.userId, organization.billingOwnerUserId),
        sql`'owner' = any(string_to_array(${member.role}, ','))`
      )
    )
    .innerJoin(user, eq(user.id, member.userId))
    .leftJoin(
      billingAccountSettings,
      eq(billingAccountSettings.userId, user.id)
    )
    .where(
      and(
        eq(organization.id, organizationId),
        isNull(organization.billingDeletionRequestedAt),
        isNull(billingAccountSettings.deletionRequestedAt)
      )
    )
    .limit(1);

  if (owner === undefined) {
    return false;
  }

  const [override] = await database
    .select({ plan: billingEntitlementOverride.plan })
    .from(billingEntitlementOverride)
    .innerJoin(user, eq(user.id, billingEntitlementOverride.userId))
    .leftJoin(
      billingAccountSettings,
      eq(billingAccountSettings.userId, user.id)
    )
    .where(
      and(
        eq(billingEntitlementOverride.userId, owner.userId),
        eq(billingEntitlementOverride.plan, "pro"),
        isNull(billingEntitlementOverride.revokedAt),
        isNull(billingAccountSettings.deletionRequestedAt),
        or(
          isNull(billingEntitlementOverride.expiresAt),
          gt(billingEntitlementOverride.expiresAt, now)
        )
      )
    )
    .orderBy(desc(billingEntitlementOverride.updatedAt))
    .limit(1);

  if (override !== undefined) {
    return true;
  }

  const rows = await database
    .select({
      cancelAtPeriodEnd: billingSubscription.cancelAtPeriodEnd,
      currentPeriodEnd: billingSubscription.currentPeriodEnd,
      lastReconciliationFailureAt:
        billingSubscription.lastReconciliationFailureAt,
      metadata: billingSubscription.metadata,
      organizationId: billingSubscription.organizationId,
      plan: billingSubscription.plan,
      providerCustomerId: billingSubscription.providerCustomerId,
      providerProductId: billingSubscription.providerProductId,
      scope: billingSubscription.scope,
      status: billingSubscription.status,
      userId: billingSubscription.userId,
    })
    .from(billingSubscription)
    .where(
      and(
        eq(billingSubscription.userId, owner.userId),
        eq(billingSubscription.scope, "account"),
        inArray(billingSubscription.plan, ["managed", "pro"])
      )
    )
    .orderBy(desc(billingSubscription.updatedAt));

  const ownedRows = rows.filter(
    (candidate) =>
      candidate.metadata?.quieterUserId === owner.userId &&
      candidate.scope === "account" &&
      candidate.metadata.quieterScope === "account" &&
      candidate.metadata.quieterProduct === candidate.plan &&
      candidate.organizationId === null &&
      candidate.providerCustomerId !== null &&
      candidate.providerProductId ===
        (candidate.plan === "managed"
          ? serverEnv.POLAR_PRODUCT_MANAGED_ID
          : serverEnv.POLAR_PRODUCT_PRO_ID)
  );
  const selected =
    ownedRows.find(
      (candidate) =>
        isActiveBillingStatus(candidate.status) &&
        candidate.currentPeriodEnd > now
    ) ??
    ownedRows.find((candidate) =>
      isActiveBillingSubscription(candidate, now)
    ) ??
    ownedRows.find((candidate) => isActiveBillingStatus(candidate.status)) ??
    ownedRows[0];

  if (
    selected === undefined ||
    selected.lastReconciliationFailureAt !== null ||
    !isActiveBillingSubscription(selected, now)
  ) {
    return false;
  }
  const parsedProduct = billingProductIdSchema.safeParse(selected.plan);
  return parsedProduct.success && productHasManagedMail(parsedProduct.data);
};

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

  let hasBillingAccess = false;
  if (options.transactional === true) {
    hasBillingAccess = await checkStoredOrganizationMailEntitlementInTx(
      input.organizationId,
      database
    );
  } else {
    const entitlement = await getOrganizationBillingEntitlement({
      feature: "organizationMail",
      organizationId: input.organizationId,
    });
    hasBillingAccess = entitlement.hasAccess;
  }

  if (!hasBillingAccess) {
    return { eligible: false, reason: "billing_inactive" };
  }

  return {
    domain,
    eligible: true,
    normalizedEmailAddress,
  };
};
