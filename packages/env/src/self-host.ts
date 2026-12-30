import { z } from "zod";

import { hostedZone } from "./sst";
import type { activeSstSecretNames } from "./sst-secrets";

export const SELF_HOST_PROFILES = ["gmail", "managed", "business"] as const;
export const SELF_HOST_DATABASES = ["planetscale", "postgres"] as const;

const operatorDomain = z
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
    live: z.boolean().default(false),
    profile: z.enum(SELF_HOST_PROFILES),
  })
  .superRefine((value, ctx) => {
    if (value.live && value.profile === "managed") {
      ctx.addIssue({
        code: "custom",
        message:
          "The managed profile omits Gmail. Choose gmail or business for live updates.",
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
  const { database, domain, live, profile } =
    selfHostPlanInputSchema.parse(input);
  const capabilities = {
    ...profileDefinitions[profile],
    gmailLive: live || profile === "business",
  };
  const origin = `https://${domain}`;
  const callbacks = {
    "Google sign-in": `${origin}/api/auth/callback/google`,
    ...(capabilities.gmailInteractive && {
      "Gmail authorization": `${origin}/api/gmail/callback`,
    }),
    ...(capabilities.gmailLive && {
      "Pub/Sub OIDC audience": `${origin}/gmail/pubsub`,
    }),
    ...(capabilities.billing && {
      "Polar webhook": `${origin}/api/auth/polar/webhooks`,
    }),
  };
  const secretNames: (keyof typeof activeSstSecretNames)[] = [
    "BETTER_AUTH_SECRET",
    "DATABASE_URL",
    "GOOGLE_AUTH_CLIENT_ID",
    "GOOGLE_AUTH_CLIENT_SECRET",
  ];
  if (capabilities.gmailInteractive) {
    secretNames.push(
      "GOOGLE_GMAIL_CLIENT_ID",
      "GOOGLE_GMAIL_CLIENT_SECRET",
      "GMAIL_TOKEN_ENCRYPTION_KEY",
      "GMAIL_TOKEN_ENCRYPTION_KEY_CURRENT"
    );
  }
  if (capabilities.gmailLive || capabilities.managedMail) {
    secretNames.push("GMAIL_LIVE_SYNC_TOKEN_SECRET");
  }
  if (capabilities.managedMail) {
    secretNames.push(
      "R2_ACCESS_KEY_ID",
      "R2_SECRET_ACCESS_KEY",
      "MAIL_INGEST_TOKEN"
    );
  }
  if (capabilities.billing) {
    secretNames.push("POLAR_ACCESS_TOKEN", "POLAR_WEBHOOK_SECRET");
  }

  return { callbacks, capabilities, database, origin, profile, secretNames };
};

export type SelfHostPlan = ReturnType<typeof createSelfHostPlan>;

const cloudflareId = z.string().regex(/^[a-f0-9]{32}$/u);
const roleName = z
  .string()
  .regex(/^[a-zA-Z0-9_-]{1,63}(?:\.[a-zA-Z0-9_-]+)?$/u);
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
  SELF_HOST_ACTION: z.enum(["preview", "deploy"]),
  SELF_HOST_CA_CERTIFICATE_ID: z.union([cloudflareId, z.uuid()]),
  SELF_HOST_CONFIRM_DOMAIN: z.string(),
  SELF_HOST_DATABASE_HOST: z
    .hostname()
    .regex(/\.(?:pg|horizon)\.psdb\.cloud$/u),
  SELF_HOST_DATABASE_NAME: z.string().regex(/^[a-z][a-z0-9_]{0,62}$/u),
  SELF_HOST_DOMAIN: operatorDomain,
  SELF_HOST_MIGRATION_ROLE: roleName,
  SELF_HOST_REPOSITORY: z.string(),
  SELF_HOST_RUNTIME_ROLE: roleName,
  SELF_HOST_ZONE_ID: cloudflareId,
});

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
  return {
    accountId: env.CLOUDFLARE_DEFAULT_ACCOUNT_ID,
    action: env.SELF_HOST_ACTION,
    buildId: env.GITHUB_SHA,
    caCertificateId: env.SELF_HOST_CA_CERTIFICATE_ID,
    databaseHost: env.SELF_HOST_DATABASE_HOST,
    databaseName: env.SELF_HOST_DATABASE_NAME,
    domain: env.SELF_HOST_DOMAIN,
    migrationRole,
    migrationUsername: env.SELF_HOST_MIGRATION_ROLE,
    origin: `https://${env.SELF_HOST_DOMAIN}`,
    prefix,
    runtimeRole,
    runtimeUsername: env.SELF_HOST_RUNTIME_ROLE,
    secretNames: [
      "BETTER_AUTH_SECRET",
      "DATABASE_URL",
      "GOOGLE_AUTH_CLIENT_ID",
      "GOOGLE_AUTH_CLIENT_SECRET",
      "QUIETER_SELF_HOST_OWNER_EMAIL",
    ] as const,
    zoneId: env.SELF_HOST_ZONE_ID,
  };
};

export type SelfHostDeployment = ReturnType<typeof createSelfHostDeployment>;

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
  environment: Record<string, string | undefined> = process.env
) => {
  const credential = z.string().regex(/^\S+$/u);
  const credentials = z
    .object({
      CLOUDFLARE_API_TOKEN: credential,
      DATABASE_URL: credential,
      GOOGLE_AUTH_CLIENT_ID: credential.endsWith(".apps.googleusercontent.com"),
      GOOGLE_AUTH_CLIENT_SECRET: credential,
      QUIETER_SELF_HOST_OWNER_EMAIL: z.email().toLowerCase(),
    })
    .safeParse(environment);
  if (!credentials.success) {
    throw new Error(
      `Missing or invalid self-host secrets: ${credentials.error.issues.map((issue) => issue.path.join(".")).join(", ")}`
    );
  }
  return credentials.data;
};
