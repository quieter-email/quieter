import { z } from "zod";

export const MAX_OVERAGE_LIMIT_CENTS = Math.floor(
  Number.MAX_SAFE_INTEGER / 1_000_000
);

export const BILLING_PRODUCT_IDS = ["managed", "pro"] as const;
export const billingProductIdSchema = z.enum(BILLING_PRODUCT_IDS);

export type BillingProductId = (typeof BILLING_PRODUCT_IDS)[number];
export type PaidBillingPlan = BillingProductId;
export type BillingPlan = "free" | BillingProductId;

export const GMAIL_MAILBOX_LIMITS = {
  free: 5,
  managed: 25,
  pro: 100,
} as const satisfies Record<BillingPlan, number>;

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
      "25 Gmail accounts per team",
      "Send and receive on your domains",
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
      "100 Gmail accounts per team",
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
