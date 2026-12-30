import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const loopbackHosts = new Set(["127.0.0.1", "::1", "localhost"]);

export const forbiddenLocalKeys = [
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
  "CLOUDFLARE_API_TOKEN",
  "CLOUDFLARE_DEFAULT_ACCOUNT_ID",
  "GMAIL_CREDENTIAL_ROTATION_TOKEN",
  "GMAIL_PUBSUB_PUSH_AUDIENCE",
  "GMAIL_PUBSUB_PUSH_SERVICE_ACCOUNT",
  "MAIL_BUCKET",
  "MAIL_RECEIPT_ROLE_ARN",
  "MAIL_RECEIPT_RULE_SET_NAME",
  "MAIL_RECEIPT_TOPIC_ARN",
  "QUIETER_MAIL_API_KEY",
  "R2_ACCESS_KEY_ID",
  "R2_ACCOUNT_ID",
  "R2_BUCKET",
  "R2_ENDPOINT",
  "R2_SECRET_ACCESS_KEY",
  "SENTRY_AUTH_TOKEN",
  "SENTRY_ORG",
  "SENTRY_PROJECT",
] as const;

export const parseEnvFile = (path: string) =>
  new Map(
    Object.entries(parseEnv(readFileSync(path, "utf-8"))).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined && entry[1] !== ""
    )
  );

export const serializeEnvFile = (values: ReadonlyMap<string, string>) => {
  const lines = [...values].map(([key, value]) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(key)) {
      throw new Error("Invalid environment variable name.");
    }
    const quote = ["'", '"', "`"].find(
      (candidate) => !value.includes(candidate)
    );
    if (quote === undefined) {
      throw new Error(
        "Environment value cannot be represented without changing it."
      );
    }
    return `${key}=${quote}${value}${quote}`;
  });
  const serialized = `${lines.join("\n")}\n`;
  const parsed = parseEnv(serialized);
  if (
    Object.keys(parsed).length !== values.size ||
    [...values].some(([key, value]) => parsed[key] !== value)
  ) {
    throw new Error("Environment values did not survive serialization.");
  }
  return serialized;
};

const getHostname = (url: URL) =>
  url.hostname.replace(/^\[(?<host>.*)\]$/u, "$<host>");

const isPlanetScaleHostname = (hostname: string) =>
  hostname.endsWith(".pg.psdb.cloud") ||
  hostname.endsWith(".horizon.psdb.cloud");

const isAllowlistedPlanetScaleUrl = (
  key: "DATABASE_MIGRATION_URL" | "DATABASE_URL",
  url: URL,
  configuredPlanetScaleHost: string | undefined
) =>
  !!configuredPlanetScaleHost &&
  isPlanetScaleHostname(configuredPlanetScaleHost) &&
  getHostname(url).toLowerCase() === configuredPlanetScaleHost &&
  url.pathname.slice(1) === "quieter_dev" &&
  url.searchParams.get("sslmode") === "verify-full" &&
  url.port === (key === "DATABASE_URL" ? "6432" : "5432");

const collectForbiddenKeyErrors = (env: Map<string, string>) =>
  forbiddenLocalKeys.flatMap((key) =>
    env.has(key)
      ? [
          `${key} must not be present in .env.local. Keep provider secrets out of local.`,
        ]
      : []
  );

const validateDatabaseUrls = (
  env: Map<string, string>,
  configuredPlanetScaleHost: string | undefined
) => {
  const errors: string[] = [];

  for (const key of ["DATABASE_URL", "DATABASE_MIGRATION_URL"] as const) {
    const value = env.get(key);
    if (!value) {
      continue;
    }

    try {
      const url = new URL(value);
      if (
        (url.protocol === "postgres:" || url.protocol === "postgresql:") &&
        (loopbackHosts.has(getHostname(url)) ||
          isAllowlistedPlanetScaleUrl(key, url, configuredPlanetScaleHost))
      ) {
        continue;
      }
      errors.push(
        `${key} must target loopback PostgreSQL or the allowlisted PlanetScale quieter_dev database in .env.local.`
      );
    } catch {
      errors.push(`${key} is not a valid URL.`);
    }
  }

  if (
    configuredPlanetScaleHost &&
    isPlanetScaleHostname(configuredPlanetScaleHost)
  ) {
    const migrationUrl = env.get("DATABASE_MIGRATION_URL");
    if (!migrationUrl) {
      errors.push(
        "DATABASE_MIGRATION_URL is required for the allowlisted local PlanetScale database and must use direct port 5432."
      );
    }
  }

  return errors;
};

const validateAuthAndDeployment = (env: Map<string, string>) => {
  const errors: string[] = [];
  const telemetryKeys = [
    "SENTRY_DSN",
    "VITE_SENTRY_DSN",
    "VITE_PUBLIC_POSTHOG_PROJECT_TOKEN",
  ];
  if (telemetryKeys.some((key) => env.has(key))) {
    if (env.get("VITE_QUIETER_LOCAL_TELEMETRY") !== "true") {
      errors.push(
        "Local telemetry credentials require VITE_QUIETER_LOCAL_TELEMETRY=true. Use development projects only."
      );
    }
    if (
      env.has("SENTRY_DSN") &&
      env.get("SENTRY_ENVIRONMENT") !== "development"
    ) {
      errors.push(
        "Local Sentry testing requires SENTRY_ENVIRONMENT=development."
      );
    }
  }
  const liveKeys = ["GMAIL_LIVE_SYNC_URL", "MAIL_UPDATES_URL"];
  for (const key of liveKeys) {
    const liveUrl = env.get(key);
    if (liveUrl) {
      try {
        const url = new URL(liveUrl);
        if (
          !["ws:", "wss:"].includes(url.protocol) ||
          !loopbackHosts.has(getHostname(url))
        ) {
          errors.push(`${key} must target a loopback Worker.`);
        }
      } catch {
        errors.push(`${key} is invalid.`);
      }
    }
  }
  if (
    liveKeys.some((key) => env.get(key)) &&
    (env.get("GMAIL_LIVE_SYNC_TOKEN_SECRET")?.length ?? 0) < 32
  ) {
    errors.push(
      "GMAIL_LIVE_SYNC_TOKEN_SECRET must have at least 32 characters."
    );
  }
  const subscription = env.get("GMAIL_PUBSUB_SUBSCRIPTION");
  if (
    subscription &&
    !/^projects\/[^/]+\/subscriptions\/quieter-gmail-local-[a-z0-9-]+$/u.test(
      subscription
    )
  ) {
    errors.push(
      "GMAIL_PUBSUB_SUBSCRIPTION must be a separate quieter-gmail-local-* subscription."
    );
  }
  if (
    env.get("QUIETER_LOCAL_PROVIDER_MODE") === "write" &&
    !env.get("QUIETER_LOCAL_GMAIL_WRITE_ACCOUNTS") &&
    !env.get("QUIETER_LOCAL_CALENDAR_WRITE_ACCOUNTS") &&
    !env.get("QUIETER_LOCAL_CONNECTOR_WRITE_ACCOUNTS")
  ) {
    errors.push(
      "Write tests require an explicit Gmail, calendar, or connector test-account allowlist."
    );
  }
  const authUrl = env.get("BETTER_AUTH_URL");

  if (authUrl) {
    try {
      const url = new URL(authUrl);
      if (
        !["http:", "https:"].includes(url.protocol) ||
        !loopbackHosts.has(getHostname(url))
      ) {
        errors.push(
          "BETTER_AUTH_URL must target localhost over HTTP or HTTPS in .env.local."
        );
      }
    } catch {
      errors.push("BETTER_AUTH_URL is not a valid URL.");
    }
  }

  const engine = env.get("QUIETER_SEARCH_ENGINE") ?? "tin";
  if (
    (engine !== "tin" && engine !== "postgres") ||
    (engine === "postgres" && env.get("QUIETER_LOCAL_PLANETSCALE_HOST"))
  ) {
    errors.push(
      "Use tin for PlanetScale or postgres for a dedicated loopback PostgreSQL database."
    );
  }
  if (env.get("QUIETER_DEPLOYMENT_ENV") !== "local") {
    errors.push("QUIETER_DEPLOYMENT_ENV=local is required in .env.local.");
  }

  if (env.has("POLAR_ACCESS_TOKEN") && env.get("POLAR_SANDBOX") !== "true") {
    errors.push(
      "POLAR_SANDBOX=true is required when local Polar credentials are configured."
    );
  }

  if (env.get("QUIETER_AUTH_MAIL_MODE") !== "console") {
    errors.push("QUIETER_AUTH_MAIL_MODE=console is required in .env.local.");
  }

  return errors;
};

export const diagnoseLocalEnv = (env: Map<string, string>) => {
  const configuredPlanetScaleHost = env
    .get("QUIETER_LOCAL_PLANETSCALE_HOST")
    ?.trim()
    .toLowerCase();

  return [
    ...collectForbiddenKeyErrors(env),
    ...validateDatabaseUrls(env, configuredPlanetScaleHost),
    ...validateAuthAndDeployment(env),
  ];
};

export const assertLocalEnvFile = (path: string) => {
  if (existsSync(path)) {
    const errors = diagnoseLocalEnv(parseEnvFile(path));
    if (errors.length > 0) {
      throw new Error(
        `Local environment is not isolated:\n${errors.map((error) => `- ${error}`).join("\n")}`
      );
    }
    return;
  }

  throw new Error(
    ".env.local is missing. Copy .env.example or run the local environment setup."
  );
};
/* oxlint-disable node/no-sync -- this bootstrap check intentionally reads local files synchronously. */

export const assertLocalSetupShell = () => {
  if (
    process.env.DATABASE_URL ||
    process.env.DATABASE_MIGRATION_URL ||
    process.env.QUIETER_SEARCH_ENGINE ||
    process.env.QUIETER_ALLOW_REMOTE_MIGRATIONS
  ) {
    throw new Error(
      "Unset database URLs, QUIETER_SEARCH_ENGINE and remote migration overrides in your shell before local setup."
    );
  }
};

export const isLocalSetupPort = (port: string) =>
  /^[1-9]\d{3,4}$/u.test(port) &&
  Number(port) >= 1024 &&
  Number(port) <= 65_535 &&
  port !== "6432";

export const readLocalSetupDatabase = (file: string, port?: string) => {
  assertLocalEnvFile(file);
  const values = parseEnvFile(file);
  const database = values.get("DATABASE_URL") ?? "";
  const connection =
    /^postgresql:\/\/postgres:(?<password>[a-f0-9]{64})@127\.0\.0\.1:(?<port>[1-9]\d{3,4})\/quieter_dev$/u.exec(
      database
    )?.groups;
  if (
    !connection ||
    !isLocalSetupPort(connection.port) ||
    values.has("DATABASE_MIGRATION_URL") ||
    (port && port !== connection.port)
  ) {
    throw new Error(
      "Restore the generated local database URL and port before restarting."
    );
  }
  return { connection, database };
};
