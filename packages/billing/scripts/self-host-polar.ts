import { createHash, timingSafeEqual } from "node:crypto";

import { operatorDomain } from "@quieter/env/self-host";
import type {
  SelfHostDeployment,
  selfHostCredentials,
} from "@quieter/env/self-host";
import { z } from "zod";

import { BILLING_PRODUCTS } from "../src/plans.ts";
import {
  isPolarOrganizationAccessToken,
  isValidStandardWebhookSecret,
} from "../src/polar-credentials.ts";

const POLAR_API_VERSION = "2026-04";
const POLAR_SERVERS = {
  production: "https://api.polar.sh",
  sandbox: "https://sandbox-api.polar.sh",
} as const;
const MAX_WEBHOOK_ENDPOINT_PAGES = 20;
const REQUIRED_WEBHOOK_EVENTS = [
  "subscription.created",
  "subscription.updated",
  "subscription.active",
  "subscription.canceled",
  "subscription.uncanceled",
  "subscription.past_due",
  "subscription.revoked",
  "subscription.cycled",
  "subscription.migrated",
  "order.paid",
  "order.updated",
  "order.refunded",
] as const;

const OPTIONAL_WEBHOOK_EVENTS = [
  "subscription.paused",
  "subscription.resumed",
  "dispute.created",
  "dispute.updated",
] as const;

const BLOCKED_ORGANIZATION_STATUSES = new Set([
  "blocked",
  "denied",
  "offboarded",
  "offboarding",
]);

const paginationSchema = z.object({
  max_page: z.number().int().nonnegative(),
  total_count: z.number().int().nonnegative(),
});

const organizationSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1),
  slug: z.string().min(1),
  status: z.enum([
    "active",
    "blocked",
    "created",
    "denied",
    "offboarded",
    "offboarding",
    "review",
    "snoozed",
  ]),
});

const organizationsListSchema = z.object({
  items: z.array(organizationSchema),
  pagination: paginationSchema,
});

const productPriceSchema = z.object({
  amount_type: z.string().min(1),
  id: z.string().min(1),
  is_archived: z.boolean(),
  price_amount: z.number().int().nonnegative().optional(),
  price_currency: z.string().optional(),
  source: z.string().optional(),
});

const productSchema = z.object({
  id: z.uuid(),
  is_archived: z.boolean(),
  is_recurring: z.boolean(),
  name: z.string().min(1),
  organization_id: z.uuid(),
  prices: z.array(productPriceSchema),
  recurring_interval: z.string().nullable(),
  recurring_interval_count: z.number().int().positive().nullable().optional(),
  visibility: z.enum(["draft", "private", "public"]).optional(),
});

const webhookEndpointSchema = z.object({
  enabled: z.boolean(),
  events: z.array(z.string()),
  format: z.string(),
  id: z.string().min(1),
  organization_id: z.uuid(),
  secret: z.string().min(1),
  url: z.url(),
  uses_standard_webhook_signature: z.boolean(),
});

const webhookEndpointsListSchema = z.object({
  items: z.array(webhookEndpointSchema),
  pagination: paginationSchema,
});

const secretsMatch = (left: string, right: string) =>
  timingSafeEqual(
    createHash("sha256").update(left).digest(),
    createHash("sha256").update(right).digest()
  );

const normalizeEndpointUrl = (value: string) => value.replace(/\/+$/u, "");

const checkProduct = (
  product: z.infer<typeof productSchema>,
  organizationId: string,
  id: string,
  plan: "managed" | "pro" | "credits"
) => {
  if (
    product.id !== id ||
    product.organization_id !== organizationId ||
    product.is_archived ||
    product.visibility !== "private"
  ) {
    throw new Error(
      `Use an active private ${plan} product from the operator organization.`
    );
  }
  const recurring = plan !== "credits";
  if (
    product.is_recurring !== recurring ||
    product.recurring_interval !== (recurring ? "month" : null) ||
    (recurring && (product.recurring_interval_count ?? 1) !== 1)
  ) {
    throw new Error(
      `Use a ${recurring ? "monthly" : "one-time"} price for ${plan}.`
    );
  }
  const active = product.prices.filter(
    (price) => !price.is_archived && price.source !== "ad_hoc"
  );
  const [price] = active;
  if (
    active.length !== 1 ||
    price?.amount_type !== "fixed" ||
    price.price_currency?.toLowerCase() !== "usd" ||
    (price.price_amount ?? 0) <= 0
  ) {
    throw new Error(`Configure one active fixed USD price for ${plan}.`);
  }
  if (
    plan !== "credits" &&
    price.price_amount !== BILLING_PRODUCTS[plan].monthlyPriceCents
  ) {
    throw new Error(
      `Polar ${plan} must cost ${BILLING_PRODUCTS[plan].monthlyPriceCents} cents each month.`
    );
  }
};

export const checkSelfHostPolar = async (
  config: SelfHostDeployment,
  credentials: ReturnType<typeof selfHostCredentials>
) => {
  const { business } = config;
  if (!business) {
    return;
  }
  const {
    POLAR_ACCESS_TOKEN: accessToken,
    POLAR_WEBHOOK_SECRET: webhookSecret,
  } = credentials;
  if (!accessToken || !isPolarOrganizationAccessToken(accessToken)) {
    throw new Error(
      "Provide an organization access token for the selected Polar server."
    );
  }
  if (!webhookSecret || !isValidStandardWebhookSecret(webhookSecret)) {
    throw new Error("Provide the endpoint's Standard Webhooks signing secret.");
  }

  const environment = business.sandbox ? "sandbox" : "production";
  const baseUrl = POLAR_SERVERS[environment];
  const requestJson = async (route: string, label: string) => {
    let response: Response;
    try {
      response = await fetch(`${baseUrl}${route}`, {
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${accessToken}`,
          "Polar-Version": POLAR_API_VERSION,
        },
        method: "GET",
        redirect: "error",
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new Error(
        `Could not reach Polar ${environment} API while checking ${label}.`
      );
    }
    if (!response.ok) {
      throw new Error(
        `Polar ${environment} API rejected ${label} with HTTP ${response.status}. Check the organization token, scopes, and sandbox/production mode.`
      );
    }
    try {
      const json: unknown = await response.json();
      return json;
    } catch {
      throw new Error(
        `Polar ${environment} API returned invalid JSON for ${label}.`
      );
    }
  };

  const listed = organizationsListSchema.parse(
    await requestJson("/v1/organizations/?page=1&limit=2", "organizations")
  );
  const [organization] = listed.items;
  if (
    listed.pagination.total_count !== 1 ||
    listed.items.length !== 1 ||
    organization?.id !== business.organizationId
  ) {
    throw new Error(
      "Use a token scoped exclusively to the configured Polar organization."
    );
  }
  if (BLOCKED_ORGANIZATION_STATUSES.has(organization.status)) {
    throw new Error(
      `Polar organization ${organization.slug} is unavailable (status: ${organization.status}).`
    );
  }
  if (!business.sandbox && organization.status !== "active") {
    throw new Error(
      `Production Polar organization ${organization.slug} must be active before deployment (current status: ${organization.status}).`
    );
  }

  await Promise.all(
    (["managed", "pro", "credits"] as const).map(async (plan) => {
      const id = business[`${plan}Id`];
      const raw = await requestJson(
        `/v1/products/${encodeURIComponent(id)}`,
        plan
      );
      checkProduct(productSchema.parse(raw), business.organizationId, id, plan);
    })
  );

  const expectedWebhookUrl = normalizeEndpointUrl(
    `${config.origin}/api/auth/polar/webhooks`
  );
  const endpoints: z.infer<typeof webhookEndpointSchema>[] = [];
  for (let page = 1; page <= MAX_WEBHOOK_ENDPOINT_PAGES; page += 1) {
    // oxlint-disable-next-line no-await-in-loop -- Paginate sequentially to bound requests.
    const pageRaw = await requestJson(
      `/v1/webhooks/endpoints?page=${page}&limit=100`,
      "webhook endpoints"
    );
    const parsedPage = webhookEndpointsListSchema.parse(pageRaw);
    for (const endpoint of parsedPage.items) {
      if (endpoint.organization_id !== business.organizationId) {
        throw new Error(
          "Polar webhook endpoint list returned an endpoint outside the operator organization."
        );
      }
      const endpointHost = URL.parse(endpoint.url)?.hostname ?? "";
      if (endpoint.enabled && !operatorDomain.safeParse(endpointHost).success) {
        throw new Error(
          "Polar organization contains an enabled webhook pointing to a reserved host. Keep operator billing isolated."
        );
      }
      endpoints.push(endpoint);
    }
    if (page >= Math.max(1, parsedPage.pagination.max_page)) {
      break;
    }
    if (page === MAX_WEBHOOK_ENDPOINT_PAGES) {
      throw new Error(
        "Polar organization has too many webhook endpoints to verify safely."
      );
    }
  }

  const matchingEndpoints = endpoints.filter(
    (endpoint) =>
      endpoint.enabled &&
      normalizeEndpointUrl(endpoint.url) === expectedWebhookUrl
  );
  const [webhookEndpoint] = matchingEndpoints;
  if (webhookEndpoint === undefined || matchingEndpoints.length !== 1) {
    throw new Error(
      `Configure exactly one enabled Polar endpoint for ${expectedWebhookUrl}.`
    );
  }
  if (webhookEndpoint.format !== "raw") {
    throw new Error("Polar webhook endpoint must use raw payload format.");
  }
  if (!webhookEndpoint.uses_standard_webhook_signature) {
    throw new Error(
      "Polar webhook endpoint must use Standard Webhooks signatures."
    );
  }
  if (!secretsMatch(webhookEndpoint.secret, webhookSecret)) {
    throw new Error(
      "POLAR_WEBHOOK_SECRET does not match the enabled Polar webhook endpoint signing secret."
    );
  }
  const subscribedEvents = new Set(webhookEndpoint.events);
  const missingRequiredEvents = REQUIRED_WEBHOOK_EVENTS.filter(
    (eventName) => !subscribedEvents.has(eventName)
  );
  if (missingRequiredEvents.length > 0) {
    throw new Error(
      `Polar webhook endpoint is missing required events: ${missingRequiredEvents.join(", ")}.`
    );
  }
  const missingOptionalEvents = OPTIONAL_WEBHOOK_EVENTS.filter(
    (eventName) => !subscribedEvents.has(eventName)
  );

  process.stdout.write(
    `Verified Polar ${environment} organization ${organization.id}, Managed, Pro, credits and signed webhook ${expectedWebhookUrl}.\n`
  );
  if (missingOptionalEvents.length > 0) {
    process.stdout.write(
      `Optional Polar events not enabled: ${missingOptionalEvents.join(", ")}.\n`
    );
  }
};
