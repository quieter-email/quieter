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
