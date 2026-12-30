import { parseArgs } from "node:util";

import {
  createSelfHostPlan,
  SELF_HOST_DATABASES,
  SELF_HOST_PROFILES,
} from "@quieter/env/self-host";
import type { SelfHostPlan } from "@quieter/env/self-host";
import { selfHostSecretNames } from "@quieter/env/sst-secrets";
import { ZodError } from "zod";

const usage = `Preview a self-hosted installation offline

  vp run self-host:plan --profile <${SELF_HOST_PROFILES.join("|")}> --domain mail.example.org
      [--database <${SELF_HOST_DATABASES.join("|")}>] [--live] [--live-domain live.example.org] [--gmail-domain push.example.org] [--imap-domain imap.example.org]

PlanetScale is the default. Use --live to add push updates to Gmail.
Business includes live Gmail. Managed uses custom domains without Gmail.
This command reads no credentials and provisions no resources.
`;

const formatSelfHostPlan = (plan: SelfHostPlan) => {
  const { billing, gmailInteractive, gmailLive, imap, managedMail } =
    plan.capabilities;
  const steps = [
    "Configure Cloudflare DNS, Workers, Hyperdrive and separate R2 storage for SST state.",
    plan.database === "planetscale"
      ? "Use PlanetScale Postgres with tin, vector and pg_trgm. Connect Hyperdrive directly on 5432."
      : "Set SELF_HOST_DATABASE=postgres on a new installation. Use PostgreSQL with vector, pg_trgm and a GIN full-text index.",
    "Use verified TLS and separate runtime and migration roles. Keep DATABASE_MIGRATION_URL in the release job.",
    "Create a Google sign-in client. Restrict initial access and assign an administrator by verified account.",
  ];
  const omitted = ["AI", "connectors", "telemetry"];
  if (!imap) {
    omitted.push("IMAP");
  }
  if (gmailInteractive) {
    steps.push(
      "Create a separate Gmail OAuth client and enable the Gmail API. Check Google verification requirements before public signup."
    );
    if (gmailLive) {
      steps.push(
        "Configure Pub/Sub push identity, topic and subscription. Use the deployed ingress URL, queues, Durable Objects and watch renewal."
      );
    } else {
      omitted.push("Gmail push updates");
    }
  } else {
    omitted.push("Gmail");
  }
  if (managedMail) {
    steps.push(
      "Check AWS SES regional access, sending approval and active receipt rules before changing mail routing.",
      "Verify domain ownership, MX, DKIM, SPF and DMARC. Plan S3, SNS, SQS, Lambda and a separate R2 bucket for raw mail.",
      "Use separate web, API, updates and dispatch hostnames. Run prepare-storage before preview.",
      "Verify the sender and test the transactional API. Review the dedicated receipt rules before activating them and moving MX.",
      imap
        ? "Set SELF_HOST_IMAP_DOMAIN and supply SELF_HOST_IMAP_CERT_BASE64 and SELF_HOST_IMAP_KEY_BASE64. Plan for two always-on tasks and a load balancer."
        : "Add --imap-domain to plan optional IMAP."
    );
    omitted.push("Undo Send", "scheduled sends");
  } else {
    steps.push(
      "Use direct Gmail sending. Optionally provide independent auth email for invitations and recovery."
    );
    omitted.push(
      "AWS mail",
      "raw mail storage",
      "Undo Send",
      "scheduled sends"
    );
  }
  if (billing) {
    steps.push(
      "Configure an independent auth mail relay, brand, policies, monthly mail limit, Polar products and signed webhooks. Set SELF_HOST_PUBLIC_SIGNUP=true only for this public installation."
    );
  } else {
    omitted.push("Polar billing", "public signup");
  }

  return [
    `Quieter / ${plan.profile} / ${plan.origin}`,
    ...(billing
      ? [
          "Business enables public registration. Use a separate installation and start in Polar sandbox.",
        ]
      : []),
    `Planning only. See ${
      {
        business: "docs/self-hosting-business.md",
        gmail: "docs/self-hosting-deployment.md and docs/self-hosting-gmail.md",
        managed: "docs/self-hosting-managed.md",
      }[plan.profile]
    }.`,
    "",
    "Operator checklist",
    ...steps.map((step) => `- ${step}`),
    "",
    "Service endpoints and callbacks",
    ...Object.entries(plan.callbacks).map(
      ([label, url]) => `- ${label}  ${url}`
    ),
    "",
    "SST secrets and their app bindings",
    ...plan.secretNames.map(
      (name) => `- ${selfHostSecretNames[name]}  (${name})`
    ),
    "",
    `Excluded by default\n${omitted.join(", ")}.`,
    "",
  ].join("\n");
};

try {
  const { values } = parseArgs({
    options: {
      database: { type: "string" },
      domain: { type: "string" },
      "gmail-domain": { type: "string" },
      help: { short: "h", type: "boolean" },
      "imap-domain": { type: "string" },
      live: { type: "boolean" },
      "live-domain": { type: "string" },
      profile: { type: "string" },
    },
  });
  process.stdout.write(
    values.help === true || process.argv.length === 2
      ? usage
      : formatSelfHostPlan(
          createSelfHostPlan({
            ...values,
            gmailDomain: values["gmail-domain"],
            imapDomain: values["imap-domain"],
            liveDomain: values["live-domain"],
          })
        )
  );
} catch (error) {
  const message =
    error instanceof ZodError
      ? error.issues
          .map((issue) => `--${issue.path.join(".")} ${issue.message}`)
          .join("\n")
      : "Unrecognized arguments.";
  process.stderr.write(`${message}\n\n${usage}`);
  process.exitCode = 1;
}
