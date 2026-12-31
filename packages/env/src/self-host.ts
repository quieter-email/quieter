import { z } from "zod";

import { selfHostAllowedEmails } from "./schema";
import { hostedZone } from "./sst";
import type { selfHostSecretNames } from "./sst-secrets";

export const SELF_HOST_PROFILES = ["gmail", "managed", "business"] as const;
export const SELF_HOST_DATABASES = ["planetscale", "postgres"] as const;

export const requiredSelfHostSecrets = ({
  authMail,
  business,
  gmail,
  gmailLive,
  imap,
  managed,
}: {
  authMail: boolean;
  business: boolean;
  gmail: boolean;
  gmailLive: boolean;
  imap: boolean;
  managed: boolean;
}) =>
  [
    "BETTER_AUTH_SECRET",
    "DATABASE_URL",
    "GOOGLE_AUTH_CLIENT_ID",
    "GOOGLE_AUTH_CLIENT_SECRET",
    "QUIETER_SELF_HOST_OWNER_EMAIL",
    "QUIETER_SELF_HOST_ALLOWED_EMAILS",
    ...(gmail
      ? ([
          "GOOGLE_GMAIL_CLIENT_ID",
          "GOOGLE_GMAIL_CLIENT_SECRET",
          "GMAIL_TOKEN_ENCRYPTION_KEY",
          "GMAIL_TOKEN_ENCRYPTION_KEY_CURRENT",
        ] as const)
      : []),
    ...(gmailLive || managed
      ? (["GMAIL_LIVE_SYNC_TOKEN_SECRET"] as const)
      : []),
    ...(managed
      ? ([
          "R2_ACCESS_KEY_ID",
          "R2_SECRET_ACCESS_KEY",
          "MAIL_INGEST_TOKEN",
        ] as const)
      : []),
    ...(imap
      ? (["IMAP_GATEWAY_TOKEN", "IMAP_CREDENTIAL_SECRET"] as const)
      : []),
    ...(business
      ? (["POLAR_ACCESS_TOKEN", "POLAR_WEBHOOK_SECRET"] as const)
      : []),
    ...(authMail ? (["QUIETER_MAIL_API_KEY"] as const) : []),
  ] as const satisfies readonly (keyof typeof selfHostSecretNames)[];

export const operatorDomain = z
  .string()
  .trim()
  .toLowerCase()
  .transform((value) => value.replace(/^https:\/\//u, "").replace(/\/$/u, ""))
  .refine(
    (host) =>
      z.hostname().safeParse(host).success &&
      host.length <= 253 &&
      /\.(?:[a-z]{2,}|xn--[a-z0-9-]+)$/u.test(host),
    "Use a public hostname such as mail.example.org without a port or path."
  )
  .refine(
    (host) =>
      ![
        hostedZone,
        "quieter.dev",
        "local",
        "localhost",
        "internal",
        "home.arpa",
      ].some((suffix) => host === suffix || host.endsWith(`.${suffix}`)),
    "Use your own public hostname."
  );

const selfHostPlanInputSchema = z
  .object({
    database: z.enum(SELF_HOST_DATABASES).default("planetscale"),
    domain: operatorDomain,
    gmailDomain: operatorDomain.optional(),
    imapDomain: operatorDomain.optional(),
    live: z.boolean().default(false),
    liveDomain: operatorDomain.optional(),
    profile: z.enum(SELF_HOST_PROFILES),
  })
  .superRefine((value, ctx) => {
    if (
      value.gmailDomain &&
      (value.profile !== "business" ||
        [value.domain, value.imapDomain, value.liveDomain].includes(
          value.gmailDomain
        ))
    ) {
      ctx.addIssue({
        code: "custom",
        message:
          "Use a separate Gmail push hostname with the business profile.",
        path: ["gmailDomain"],
      });
    }
    if (
      value.imapDomain &&
      (value.profile === "gmail" ||
        [value.domain, value.liveDomain].includes(value.imapDomain))
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Use a separate IMAP hostname with managed mail.",
        path: ["imapDomain"],
      });
    }
    if (
      value.liveDomain &&
      (value.liveDomain === value.domain ||
        (!value.live && value.profile === "gmail"))
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Use a separate live hostname. For Gmail, include --live.",
        path: ["liveDomain"],
      });
    }
    if (value.live && value.profile === "managed") {
      ctx.addIssue({
        code: "custom",
        message:
          "Managed mail includes live updates. Use --live only to add Gmail push.",
        path: ["live"],
      });
    }
  });

const profileDefinitions = {
  business: { billing: true, gmailInteractive: true, managedMail: true },
  gmail: { billing: false, gmailInteractive: true, managedMail: false },
  managed: { billing: false, gmailInteractive: false, managedMail: true },
} as const;

export const createSelfHostPlan = (input: unknown) => {
  const {
    database,
    domain,
    gmailDomain,
    imapDomain,
    live,
    liveDomain,
    profile,
  } = selfHostPlanInputSchema.parse(input);
  const capabilities = {
    ...profileDefinitions[profile],
    gmailLive: live || profile === "business",
    imap: Boolean(imapDomain),
  };
  const origin = `https://${domain}`;
  const callbacks = {
    "Google sign-in": `${origin}/api/auth/callback/google`,
    ...(capabilities.gmailInteractive && {
      "Gmail authorization": `${origin}/api/gmail/callback`,
    }),
    ...(capabilities.gmailLive && {
      "Pub/Sub OIDC audience": `https://${(profile === "business" ? gmailDomain : liveDomain) ?? "<gmail-push-host>"}/gmail/pubsub`,
    }),
    ...(capabilities.managedMail && {
      "Mail updates": `wss://${liveDomain ?? "<updates-host>"}/mail/live`,
    }),
    ...(imapDomain && { "IMAP over TLS": `${imapDomain}:993` }),
    ...(capabilities.billing && {
      "Polar webhook": `${origin}/api/auth/polar/webhooks`,
    }),
  };
  const secretNames = requiredSelfHostSecrets({
    authMail: capabilities.billing,
    business: capabilities.billing,
    gmail: capabilities.gmailInteractive,
    gmailLive: capabilities.gmailLive,
    imap: capabilities.imap,
    managed: capabilities.managedMail,
  });
  return { callbacks, capabilities, database, origin, profile, secretNames };
};

export type SelfHostPlan = ReturnType<typeof createSelfHostPlan>;

const cloudflareId = z.string().regex(/^[a-f0-9]{32}$/u);
const roleName = z
  .string()
  .regex(/^[a-zA-Z0-9_-]{1,63}(?:\.[a-zA-Z0-9_-]+)?$/u);
const optionalBuild = z
  .union([z.literal(""), z.string().regex(/^[0-9a-f]{40}$/u)])
  .optional();
const releaseEnvironment = z.object({
  CI: z.literal("true"),
  CLOUDFLARE_DEFAULT_ACCOUNT_ID: cloudflareId,
  GITHUB_ACTIONS: z.literal("true"),
  GITHUB_EVENT_NAME: z.literal("workflow_dispatch"),
  GITHUB_REF: z.literal("refs/heads/main"),
  GITHUB_REF_PROTECTED: z.literal("true"),
  GITHUB_REPOSITORY: z.string().regex(/^[\w.-]+\/[\w.-]+$/u),
  GITHUB_REPOSITORY_ID: z.string().regex(/^[1-9]\d{0,17}$/u),
  GITHUB_SHA: z.string().regex(/^[0-9a-f]{40}$/u),
  GITHUB_WORKFLOW_REF: z.string(),
  SELF_HOST_ACTION: z.enum(["preview", "deploy", "prepare-storage"]),
  SELF_HOST_AUTH_MAIL_DOMAIN: z
    .union([z.literal(""), operatorDomain])
    .optional(),
  SELF_HOST_CA_CERTIFICATE_ID: z.union([cloudflareId, z.uuid()]),
  SELF_HOST_CONFIRM_DOMAIN: z.string(),
  SELF_HOST_DATABASE: z.enum(SELF_HOST_DATABASES).default("planetscale"),
  SELF_HOST_DATABASE_HOST: z.hostname(),
  SELF_HOST_DATABASE_NAME: z.string().regex(/^[a-z][a-z0-9_]{0,62}$/u),
  SELF_HOST_DOMAIN: operatorDomain,
  SELF_HOST_MIGRATION_ROLE: roleName,
  SELF_HOST_PREVIOUS_BUILD: optionalBuild,
  SELF_HOST_PROFILE: z
    .enum(["web", "gmail", "gmail-live", "managed", "business"])
    .default("web"),
  SELF_HOST_REPOSITORY: z.string(),
  SELF_HOST_REVIEWED_CONTRACT_BUILD: optionalBuild,
  SELF_HOST_RUNTIME_ROLE: roleName,
  SELF_HOST_ZONE_ID: cloudflareId,
});

const operatorUrl = z.url({ protocol: /^https$/u }).refine((value) => {
  const url = new URL(value);
  return (
    !url.username &&
    !url.password &&
    !url.port &&
    !url.search &&
    !url.hash &&
    operatorDomain.safeParse(url.hostname).success
  );
});
const operatorEmail = z
  .email()
  .refine((value) => operatorDomain.safeParse(value.split("@")[1]).success);
export const businessSettings = z.object({
  SELF_HOST_AUTH_MAIL_DOMAIN: operatorDomain,
  SELF_HOST_AUTH_MAIL_SENDER: operatorEmail,
  SELF_HOST_BRAND: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[\p{L}\p{N} .&'-]+$/u),
  SELF_HOST_DESKTOP: z.enum(["true", "false", ""]).optional(),
  SELF_HOST_GMAIL_DOMAIN: operatorDomain,
  SELF_HOST_POLAR_CREDITS_ID: z.uuid(),
  SELF_HOST_POLAR_MANAGED_ID: z.uuid(),
  SELF_HOST_POLAR_ORGANIZATION_ID: z.uuid(),
  SELF_HOST_POLAR_PRO_ID: z.uuid(),
  SELF_HOST_POLAR_SERVER: z.enum(["sandbox", "production"]),
  SELF_HOST_PRIVACY_URL: operatorUrl,
  SELF_HOST_PUBLIC_SIGNUP: z.literal("true"),
  SELF_HOST_SITE_URL: operatorUrl,
  SELF_HOST_SUPPORT_EMAIL: operatorEmail,
  SELF_HOST_TERMS_URL: operatorUrl,
});

const getBusinessSettings = (
  environment: Record<string, string | undefined>,
  domain: string
) => {
  const result = businessSettings.safeParse(environment);
  if (!result.success) {
    throw new Error(
      `Invalid business settings: ${result.error.issues.map((issue) => issue.path.join(".")).join(", ")}`
    );
  }
  const settings = result.data;
  const {
    SELF_HOST_POLAR_MANAGED_ID: managedId,
    SELF_HOST_POLAR_PRO_ID: proId,
    SELF_HOST_POLAR_CREDITS_ID: creditsId,
  } = settings;
  if (
    new Set([
      settings.SELF_HOST_POLAR_ORGANIZATION_ID,
      managedId,
      proId,
      creditsId,
    ]).size !== 4
  ) {
    throw new Error(
      "Use distinct IDs for the Polar organization and each product."
    );
  }
  if (
    [
      settings.SELF_HOST_SITE_URL,
      settings.SELF_HOST_PRIVACY_URL,
      settings.SELF_HOST_TERMS_URL,
    ].some((url) => new URL(url).hostname === domain)
  ) {
    throw new Error(
      "Host the public site and policies separately from the app."
    );
  }
  return {
    brand: settings.SELF_HOST_BRAND,
    creditsId,
    desktop: settings.SELF_HOST_DESKTOP === "true",
    gmailDomain: settings.SELF_HOST_GMAIL_DOMAIN,
    managedId,
    organizationId: settings.SELF_HOST_POLAR_ORGANIZATION_ID,
    privacyUrl: settings.SELF_HOST_PRIVACY_URL,
    proId,
    sandbox: settings.SELF_HOST_POLAR_SERVER === "sandbox",
    sender: settings.SELF_HOST_AUTH_MAIL_SENDER,
    siteUrl: settings.SELF_HOST_SITE_URL,
    supportEmail: settings.SELF_HOST_SUPPORT_EMAIL,
    termsUrl: settings.SELF_HOST_TERMS_URL,
  };
};

const managedSettings = z.object({
  SELF_HOST_API_DOMAIN: operatorDomain,
  SELF_HOST_AWS_ACCOUNT_ID: z.string().regex(/^[0-9]{12}$/u),
  SELF_HOST_AWS_REGION: z.enum([
    "us-east-1",
    "us-east-2",
    "us-west-1",
    "us-west-2",
    "af-south-1",
    "ap-southeast-3",
    "ap-south-1",
    "ap-northeast-3",
    "ap-northeast-2",
    "ap-southeast-1",
    "ap-southeast-2",
    "ap-northeast-1",
    "ca-central-1",
    "eu-central-1",
    "eu-west-1",
    "eu-west-2",
    "eu-south-1",
    "eu-west-3",
    "eu-north-1",
    "il-central-1",
    "me-south-1",
    "sa-east-1",
  ]),
  SELF_HOST_DISPATCH_DOMAIN: operatorDomain,
  SELF_HOST_IMAP_DOMAIN: z.union([z.literal(""), operatorDomain]).optional(),
  SELF_HOST_LIVE_DOMAIN: operatorDomain,
});

const getManagedSettings = (
  environment: Record<string, string | undefined>,
  prefix: string,
  domain: string
) => {
  const result = managedSettings.safeParse(environment);
  if (!result.success) {
    throw new Error(
      `Invalid managed mail settings: ${result.error.issues.map((issue) => issue.path.join(".")).join(", ")}`
    );
  }
  const settings = result.data;
  const hosts = [
    domain,
    settings.SELF_HOST_API_DOMAIN,
    settings.SELF_HOST_DISPATCH_DOMAIN,
    settings.SELF_HOST_LIVE_DOMAIN,
    settings.SELF_HOST_IMAP_DOMAIN,
  ].filter(Boolean);
  if (new Set(hosts).size !== hosts.length) {
    throw new Error(
      "Use different web, API, updates, dispatch and IMAP hostnames."
    );
  }
  return {
    accountId: settings.SELF_HOST_AWS_ACCOUNT_ID,
    apiDomain: settings.SELF_HOST_API_DOMAIN,
    bucket: `${prefix}-raw-mail`,
    dispatchDomain: settings.SELF_HOST_DISPATCH_DOMAIN,
    imapDomain: settings.SELF_HOST_IMAP_DOMAIN || undefined,
    liveDomain: settings.SELF_HOST_LIVE_DOMAIN,
    region: settings.SELF_HOST_AWS_REGION,
  };
};

const getLiveSettings = (
  env: Record<string, string | undefined>,
  prefix: string,
  domain: string
) => {
  const settings = z
    .object({
      SELF_HOST_GOOGLE_PROJECT: z
        .string()
        .regex(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/u),
      SELF_HOST_LIVE_DOMAIN: operatorDomain,
      SELF_HOST_PUSH_SERVICE_ACCOUNT: z.email(),
    })
    .safeParse(env);
  if (!settings.success) {
    throw new Error(
      "Live Gmail requires a live hostname, Google project ID and push service account."
    );
  }
  const {
    SELF_HOST_LIVE_DOMAIN: liveDomain,
    SELF_HOST_GOOGLE_PROJECT: project,
    SELF_HOST_PUSH_SERVICE_ACCOUNT: serviceAccount,
  } = settings.data;
  if (
    domain === liveDomain ||
    !serviceAccount.endsWith(`@${project}.iam.gserviceaccount.com`)
  ) {
    throw new Error(
      "Use a separate live hostname and a push identity in the Gmail project."
    );
  }
  return {
    deadLetterQueueName: `${prefix}-gmail-dead`,
    domain: liveDomain,
    queueName: `${prefix}-gmail`,
    serviceAccount,
    subscription: `projects/${project}/subscriptions/${prefix}-gmail`,
    topic: `projects/${project}/topics/${prefix}-gmail`,
    workerName: `quieter-self-host-${prefix}-gmscript`,
  };
};

export const createSelfHostDeployment = (
  environment: Record<string, string | undefined> = process.env
) => {
  const result = releaseEnvironment.safeParse(environment);
  if (!result.success) {
    throw new Error(
      `Invalid self-host release settings: ${result.error.issues.map((issue) => issue.path.join(".")).join(", ")}`
    );
  }
  const env = result.data;
  if (
    env.SELF_HOST_REVIEWED_CONTRACT_BUILD &&
    env.SELF_HOST_REVIEWED_CONTRACT_BUILD !== env.GITHUB_SHA
  ) {
    throw new Error(
      "The reviewed contract build differs from the candidate. Review pending migrations again."
    );
  }
  const repository = env.GITHUB_REPOSITORY;
  if (
    repository.toLowerCase() === "quieter-email/quieter" ||
    repository !== env.SELF_HOST_REPOSITORY ||
    env.GITHUB_WORKFLOW_REF !==
      `${repository}/.github/workflows/self-host.yml@${env.GITHUB_REF}` ||
    env.SELF_HOST_CONFIRM_DOMAIN !== env.SELF_HOST_DOMAIN
  ) {
    throw new Error(
      "Confirm the operator repository, protected workflow and exact hostname."
    );
  }
  const host = env.SELF_HOST_DATABASE_HOST;
  const portable = env.SELF_HOST_DATABASE === "postgres";
  if (
    portable
      ? operatorDomain.safeParse(host).data !== host ||
        host.endsWith(".psdb.cloud") ||
        env.SELF_HOST_RUNTIME_ROLE.includes(".") ||
        env.SELF_HOST_MIGRATION_ROLE.includes(".")
      : !/\.(?:pg|horizon)\.psdb\.cloud$/u.test(host)
  ) {
    throw new Error(
      "Use a direct database hostname and role names matching SELF_HOST_DATABASE."
    );
  }
  // PlanetScale routes connections by the branch suffix, which is absent from current_user.
  const [runtimeRole, runtimeBranch] = env.SELF_HOST_RUNTIME_ROLE.split(".");
  const [migrationRole, migrationBranch] =
    env.SELF_HOST_MIGRATION_ROLE.split(".");
  if (
    !runtimeRole ||
    !migrationRole ||
    runtimeRole === migrationRole ||
    runtimeBranch !== migrationBranch ||
    env.SELF_HOST_DATABASE_HOST.includes("-pooler") ||
    [
      "postgres",
      "quieter",
      "quieter_staging",
      "quieter_dev",
      "template0",
      "template1",
    ].includes(env.SELF_HOST_DATABASE_NAME)
  ) {
    throw new Error("Use a dedicated database and two distinct roles.");
  }
  const prefix = `operator-${env.GITHUB_REPOSITORY_ID}`;
  const business =
    env.SELF_HOST_PROFILE === "business"
      ? getBusinessSettings(environment, env.SELF_HOST_DOMAIN)
      : undefined;
  const gmail =
    business !== undefined ||
    env.SELF_HOST_PROFILE === "gmail" ||
    env.SELF_HOST_PROFILE === "gmail-live";
  const managed =
    business || env.SELF_HOST_PROFILE === "managed"
      ? getManagedSettings(environment, prefix, env.SELF_HOST_DOMAIN)
      : undefined;
  const configuredLimit = environment.SELF_HOST_MONTHLY_MAIL_CENTS;
  const monthlyMailCents =
    managed && (business || configuredLimit) ? Number(configuredLimit) : 2500;
  if (
    managed &&
    (business || configuredLimit) &&
    (!/^\d+$/u.test(configuredLimit ?? "") || monthlyMailCents > 100_000_000)
  ) {
    throw new Error(
      "Set SELF_HOST_MONTHLY_MAIL_CENTS to a whole number between 0 and 100000000."
    );
  }
  const gmailLive =
    business || env.SELF_HOST_PROFILE === "gmail-live"
      ? getLiveSettings(
          business
            ? { ...environment, SELF_HOST_LIVE_DOMAIN: business.gmailDomain }
            : environment,
          prefix,
          env.SELF_HOST_DOMAIN
        )
      : undefined;
  if (
    business &&
    managed &&
    [
      managed.liveDomain,
      managed.apiDomain,
      managed.dispatchDomain,
      managed.imapDomain,
    ].includes(business.gmailDomain)
  ) {
    throw new Error("Use a separate hostname for Gmail push.");
  }
  const authMailDomain = env.SELF_HOST_AUTH_MAIL_DOMAIN || undefined;
  if (
    authMailDomain === env.SELF_HOST_DOMAIN ||
    (authMailDomain &&
      [
        gmailLive?.domain,
        managed?.liveDomain,
        managed?.dispatchDomain,
        managed?.imapDomain,
        managed?.apiDomain,
      ].includes(authMailDomain))
  ) {
    throw new Error("Use a separate hostname for your transactional mail API.");
  }
  const secretNames = requiredSelfHostSecrets({
    authMail: Boolean(authMailDomain),
    business: Boolean(business),
    gmail,
    gmailLive: Boolean(gmailLive),
    imap: Boolean(managed?.imapDomain),
    managed: Boolean(managed),
  });
  return {
    accountId: env.CLOUDFLARE_DEFAULT_ACCOUNT_ID,
    action: env.SELF_HOST_ACTION,
    authMailDomain,
    buildId: env.GITHUB_SHA,
    business,
    caCertificateId: env.SELF_HOST_CA_CERTIFICATE_ID,
    database: env.SELF_HOST_DATABASE,
    databaseHost: env.SELF_HOST_DATABASE_HOST,
    databaseName: env.SELF_HOST_DATABASE_NAME,
    domain: env.SELF_HOST_DOMAIN,
    gmail,
    gmailLive,
    managed,
    migrationRole,
    migrationUsername: env.SELF_HOST_MIGRATION_ROLE,
    monthlyMailCents,
    origin: `https://${env.SELF_HOST_DOMAIN}`,
    prefix,
    previousBuild: env.SELF_HOST_PREVIOUS_BUILD || undefined,
    profile: env.SELF_HOST_PROFILE,
    reviewedContract: env.SELF_HOST_REVIEWED_CONTRACT_BUILD === env.GITHUB_SHA,
    runtimeRole,
    runtimeUsername: env.SELF_HOST_RUNTIME_ROLE,
    searchEngine: portable ? ("postgres" as const) : ("tin" as const),
    secretNames,
    zoneId: env.SELF_HOST_ZONE_ID,
  };
};

export type SelfHostDeployment = ReturnType<typeof createSelfHostDeployment>;

export const selfHostPolarEnvironment = (
  business: NonNullable<SelfHostDeployment["business"]>
) => ({
  POLAR_ORGANIZATION_ID: business.organizationId,
  POLAR_PRODUCT_CREDITS_ID: business.creditsId,
  POLAR_PRODUCT_MANAGED_ID: business.managedId,
  POLAR_PRODUCT_PRO_ID: business.proId,
  POLAR_SANDBOX: String(business.sandbox),
});

export const selfHostBillingEnvironment = ({
  business,
  monthlyMailCents,
}: SelfHostDeployment) => ({
  POLAR_AUTO_TOP_UP_ENABLED: "false",
  QUIETER_SELF_HOST_BUSINESS: String(Boolean(business)),
  QUIETER_SELF_HOST_MONTHLY_MAIL_CENTS: String(monthlyMailCents),
  ...(business && selfHostPolarEnvironment(business)),
});

export const parseSelfHostDatabaseUrl = (
  value: string,
  config: SelfHostDeployment,
  role: "migration" | "runtime"
) => {
  const expectedRole =
    role === "runtime" ? config.runtimeUsername : config.migrationUsername;
  const url = URL.parse(value);
  if (
    !url ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.hostname !== config.databaseHost ||
    url.port !== "5432" ||
    url.username !== expectedRole ||
    !url.password ||
    url.pathname !== `/${config.databaseName}` ||
    url.search !== "?sslmode=verify-full" ||
    url.hash ||
    /[\s\\]/u.test(value) ||
    url.href !== value
  ) {
    throw new Error(
      `Use the pinned direct ${role} URL on port 5432 with sslmode=verify-full.`
    );
  }
  try {
    decodeURIComponent(url.password);
  } catch {
    throw new Error(`Invalid password encoding in the ${role} URL.`);
  }
  return url;
};

export const selfHostCredentials = (
  config: SelfHostDeployment,
  environment: Record<string, string | undefined> = process.env
) => {
  const credential = z.string().regex(/^\S+$/u);
  const credentials = z
    .object({
      CLOUDFLARE_API_TOKEN: credential,
      DATABASE_URL: credential,
      GOOGLE_AUTH_CLIENT_ID: credential.endsWith(".apps.googleusercontent.com"),
      GOOGLE_AUTH_CLIENT_SECRET: credential,
      GOOGLE_GMAIL_CLIENT_ID: config.gmail
        ? credential.endsWith(".apps.googleusercontent.com")
        : z.string().optional(),
      GOOGLE_GMAIL_CLIENT_SECRET: config.gmail
        ? credential
        : z.string().optional(),
      POLAR_ACCESS_TOKEN: config.business ? credential : z.string().optional(),
      POLAR_WEBHOOK_SECRET: config.business
        ? credential
        : z.string().optional(),
      QUIETER_MAIL_API_KEY: config.authMailDomain
        ? credential
        : z.string().optional(),
      QUIETER_SELF_HOST_ALLOWED_EMAILS: selfHostAllowedEmails.default([]),
      QUIETER_SELF_HOST_OWNER_EMAIL: z.email().toLowerCase(),
      R2_ACCESS_KEY_ID: config.managed ? credential : z.string().optional(),
      R2_SECRET_ACCESS_KEY: config.managed ? credential : z.string().optional(),
      SELF_HOST_IMAP_CERT_BASE64: config.managed?.imapDomain
        ? z.base64().min(1)
        : z.string().optional(),
      SELF_HOST_IMAP_KEY_BASE64: config.managed?.imapDomain
        ? z.base64().min(1)
        : z.string().optional(),
    })
    .safeParse(environment);
  if (!credentials.success) {
    throw new Error(
      `Missing or invalid self-host secrets: ${credentials.error.issues.map((issue) => issue.path.join(".")).join(", ")}`
    );
  }
  const values = credentials.data;
  if (
    config.gmail &&
    (values.GOOGLE_AUTH_CLIENT_ID === values.GOOGLE_GMAIL_CLIENT_ID ||
      values.GOOGLE_AUTH_CLIENT_SECRET === values.GOOGLE_GMAIL_CLIENT_SECRET)
  ) {
    throw new Error("Use different web OAuth clients for sign-in and Gmail.");
  }
  const allowed =
    [...new Set(values.QUIETER_SELF_HOST_ALLOWED_EMAILS)].join(",") ||
    values.QUIETER_SELF_HOST_OWNER_EMAIL;
  if (allowed.length > 4000) {
    throw new Error("Shorten the approved email list.");
  }
  return { ...values, QUIETER_SELF_HOST_ALLOWED_EMAILS: allowed };
};
