import { z } from "zod";

export const TOP_UP_AMOUNTS_CENTS = [1000, 2500, 5000, 10_000] as const;
export const AUTO_TOP_UPS_PER_DAY = 3;

/**
 * Credits an account can buy in 30 days. A card payment can still be disputed
 * weeks later, so the limit grows with the number of paid renewals.
 */
export const getTopUpLimitCents = (paidRenewals: number) =>
  [10_000, 25_000, 50_000][paidRenewals] ?? 100_000;
export const MAX_TOP_UP_LIMIT_CENTS = 100_000;

export const BILLING_PRODUCT_IDS = ["managed", "pro"] as const;
export const billingProductIdSchema = z.enum(BILLING_PRODUCT_IDS);

export type BillingProductId = (typeof BILLING_PRODUCT_IDS)[number];
export type PaidBillingPlan = BillingProductId;
export type BillingPlan = "free" | BillingProductId;

const GIGABYTE = 1_000_000_000;

/** What one paying account may use across every team it pays for. */
export const PLAN_LIMITS = {
  free: {
    agentInboxes: 0,
    apiKeys: 0,
    customDomains: 0,
    gmailAccounts: 3,
    hostedMailboxes: 0,
    hostedStorageBytes: 0,
    imapDownloadBytes: 10 * GIGABYTE,
    incomingMailCostCents: 0,
    invitationEmailsPerDay: 5,
    teams: 3,
  },
  managed: {
    agentInboxes: 10,
    apiKeys: 10,
    customDomains: 3,
    gmailAccounts: 15,
    hostedMailboxes: 25,
    hostedStorageBytes: 10 * GIGABYTE,
    imapDownloadBytes: 50 * GIGABYTE,
    incomingMailCostCents: 500,
    invitationEmailsPerDay: 50,
    teams: 10,
  },
  pro: {
    agentInboxes: 50,
    apiKeys: 50,
    customDomains: 10,
    gmailAccounts: 50,
    hostedMailboxes: 100,
    hostedStorageBytes: 50 * GIGABYTE,
    imapDownloadBytes: 100 * GIGABYTE,
    incomingMailCostCents: 1000,
    invitationEmailsPerDay: 50,
    teams: 25,
  },
} as const satisfies Record<
  BillingPlan,
  {
    agentInboxes: number;
    apiKeys: number;
    customDomains: number;
    gmailAccounts: number;
    hostedMailboxes: number;
    hostedStorageBytes: number;
    /** What mail apps can download in 30 days. They need a paid plan, so the Free value only counts while a plan is being confirmed. */
    imapDownloadBytes: number;
    /** What receiving mail may cost us in one billing period. About 5,000 emails per dollar. */
    incomingMailCostCents: number;
    invitationEmailsPerDay: number;
    teams: number;
  }
>;

export type BillingFeature =
  | "aiChat"
  | "gmailAutomation"
  | "organizationApiKeys"
  | "organizationDomains"
  | "organizationMail";

export const BILLING_FEATURES = {
  aiChat: {
    description: "AI chat",
    requirementLabel: "Pro",
    type: "ai",
  },
  gmailAutomation: {
    description: "AI assistance for Gmail",
    requirementLabel: "Pro",
    type: "ai",
  },
  organizationApiKeys: {
    description: "team API keys",
    requirementLabel: "Managed",
    type: "team",
  },
  organizationDomains: {
    description: "custom team domains",
    requirementLabel: "Managed",
    type: "team",
  },
  organizationMail: {
    description: "team mail",
    requirementLabel: "Managed",
    type: "team",
  },
} as const satisfies Record<
  BillingFeature,
  {
    description: string;
    requirementLabel: string;
    type: "ai" | "team";
  }
>;

export const BILLING_PRODUCTS = {
  managed: {
    creditAmountCents: 1000,
    currency: "usd",
    description: "Team mail on your own domain",
    features: [
      "$10 of usage each month",
      `${PLAN_LIMITS.managed.gmailAccounts} Gmail accounts`,
      `${PLAN_LIMITS.managed.customDomains} domains and ${PLAN_LIMITS.managed.hostedMailboxes} mailboxes`,
      `${PLAN_LIMITS.managed.teams} teams`,
      "API keys",
    ],
    highlight: false,
    monthlyPriceCents: 1500,
    name: "Managed",
    polarMetadataKey: "managed",
  },
  pro: {
    creditAmountCents: 2000,
    currency: "usd",
    description: "Everything in Managed, plus AI",
    features: [
      "$20 of usage each month",
      `${PLAN_LIMITS.pro.gmailAccounts} Gmail accounts`,
      `${PLAN_LIMITS.pro.customDomains} domains and ${PLAN_LIMITS.pro.hostedMailboxes} mailboxes`,
      `${PLAN_LIMITS.pro.teams} teams`,
      "AI chat",
      "AI assistance for Gmail",
    ],
    highlight: true,
    monthlyPriceCents: 2500,
    name: "Pro",
    polarMetadataKey: "pro",
  },
} as const satisfies Record<
  BillingProductId,
  {
    creditAmountCents: number;
    currency: "usd";
    description: string;
    features: string[];
    highlight: boolean;
    monthlyPriceCents: number;
    name: string;
    polarMetadataKey: string;
  }
>;

export const productHasAi = (product: BillingProductId) => product === "pro";

export const productHasManagedMail = (_product: BillingProductId) => true;
