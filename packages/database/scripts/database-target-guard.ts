import {
  getHostname,
  isExplicitLocalPlanetScaleUrl,
  isPlanetScaleHostname,
  isPresent,
  LOOPBACK_HOSTS,
} from "./local-development.ts";

export type MigrationTarget = "local" | "staging" | "production";

export const APPROVED_REPOSITORY = "quieter-email/quieter";
export const PRODUCTION_DATABASE = "quieter";
export const PRODUCTION_REF = "refs/heads/main";
export const STAGING_DATABASE = "quieter_staging";
export const STAGING_WORKFLOW_PATH = ".github/workflows/staging-deploy.yml";

const STAGING_REF_PATTERN =
  /^refs\/heads\/staging\/[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u;
const STAGING_TRUSTED_EVENTS = new Set(["push", "workflow_dispatch"]);
const POSTGRES_PROTOCOLS = new Set(["postgres:", "postgresql:"]);
const TARGET_OVERRIDE_QUERY_PARAMS = new Set([
  "database",
  "dbname",
  "host",
  "hostaddr",
  "port",
  "service",
]);
const DISALLOWED_HOST_CHARACTERS = /[\s/?#@:[\]\0]/u;

const hasQueryParam = (url: URL, targetKey: string) => {
  const normalized = targetKey.toLowerCase();
  for (const [key] of url.searchParams) {
    if (key.toLowerCase() === normalized) {
      return true;
    }
  }
  return false;
};

export const parsePostgresUrl = (value: string, label: string): URL => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${label} is not a valid URL.`);
  }

  if (!POSTGRES_PROTOCOLS.has(url.protocol)) {
    throw new Error(`${label} must use the postgres or postgresql protocol.`);
  }

  for (const [key, paramValue] of url.searchParams) {
    if (key.includes("\0") || paramValue.includes("\0")) {
      throw new Error(`${label} contains an invalid null query parameter.`);
    }
    if (TARGET_OVERRIDE_QUERY_PARAMS.has(key.toLowerCase())) {
      throw new Error(
        `${label} cannot override connection target parameter "${key}".`
      );
    }
  }

  return url;
};

const getDatabaseNames = (url: URL, label: string) => {
  const raw = url.pathname.startsWith("/")
    ? url.pathname.slice(1)
    : url.pathname;
  try {
    return { decoded: decodeURIComponent(raw), raw };
  } catch {
    throw new Error(`${label} contains an invalid database name encoding.`);
  }
};

const assertVerifyFullSsl = (url: URL, label: string) => {
  const sslModes = [...url.searchParams].filter(
    ([key]) => key.toLowerCase() === "sslmode"
  );

  if (
    sslModes.length === 0 ||
    sslModes.some(([key, mode]) => key !== "sslmode" || mode !== "verify-full")
  ) {
    throw new Error(`${label} must enforce sslmode=verify-full.`);
  }
};

export const parseConfiguredStagingHost = (
  environment: Record<string, string | undefined>,
  options: { allowPooler?: boolean } = {}
): string => {
  const configuredHost =
    environment.QUIETER_STAGING_DATABASE_HOST?.trim().toLowerCase();
  if (!isPresent(configuredHost)) {
    throw new Error(
      "QUIETER_STAGING_DATABASE_HOST is required for staging database targets."
    );
  }

  if (DISALLOWED_HOST_CHARACTERS.test(configuredHost)) {
    throw new Error(
      "QUIETER_STAGING_DATABASE_HOST must be a plain hostname without protocol, port, or path."
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(`postgresql://${configuredHost}`);
  } catch {
    throw new Error("QUIETER_STAGING_DATABASE_HOST is not a valid hostname.");
  }

  const normalized = getHostname(parsed).toLowerCase();
  if (
    normalized !== configuredHost ||
    parsed.port !== "" ||
    (parsed.pathname !== "" && parsed.pathname !== "/")
  ) {
    throw new Error(
      "QUIETER_STAGING_DATABASE_HOST must be a plain hostname without protocol, port, or path."
    );
  }

  if (LOOPBACK_HOSTS.has(normalized)) {
    throw new Error(
      "QUIETER_STAGING_DATABASE_HOST must not target loopback PostgreSQL."
    );
  }

  if (options.allowPooler !== true && normalized.includes("-pooler")) {
    throw new Error(
      "QUIETER_STAGING_DATABASE_HOST must target a direct Postgres endpoint, not a pooled endpoint."
    );
  }

  return normalized;
};

export const assertDirectMigrationEndpoint = (
  url: URL,
  label: string,
  options: {
    rejectPgBouncerParam?: boolean;
    requireExplicitPort5432?: boolean;
  } = {}
) => {
  const hostname = getHostname(url).toLowerCase();
  if (
    hostname.includes("-pooler") ||
    url.port === "6432" ||
    (options.requireExplicitPort5432 === true && url.port !== "5432") ||
    (options.rejectPgBouncerParam === true && hasQueryParam(url, "pgbouncer"))
  ) {
    throw new Error(
      `${label} must use a direct Postgres endpoint on port 5432, not a pooled endpoint.`
    );
  }
};

export const isStagingMigrationRef = (ref: string | undefined): ref is string =>
  isPresent(ref) && STAGING_REF_PATTERN.test(ref);

const assertApprovedStagingMigrationJob = (
  environment: Record<string, string | undefined>
) => {
  const ref = environment.GITHUB_REF;
  const expectedWorkflowRef = isStagingMigrationRef(ref)
    ? `${APPROVED_REPOSITORY}/${STAGING_WORKFLOW_PATH}@${ref}`
    : undefined;

  const isApproved =
    environment.CI === "true" &&
    environment.GITHUB_ACTIONS === "true" &&
    environment.GITHUB_REPOSITORY === APPROVED_REPOSITORY &&
    environment.QUIETER_ALLOW_REMOTE_MIGRATIONS === "staging" &&
    environment.QUIETER_DEPLOYMENT_ENV === "staging" &&
    environment.GITHUB_REF_PROTECTED === "true" &&
    expectedWorkflowRef !== undefined &&
    isPresent(environment.GITHUB_EVENT_NAME) &&
    STAGING_TRUSTED_EVENTS.has(environment.GITHUB_EVENT_NAME) &&
    environment.GITHUB_WORKFLOW_REF === expectedWorkflowRef;

  if (!isApproved) {
    throw new Error(
      "Staging database migrations are restricted to approved GitHub Actions staging deployment jobs on protected staging/<batch> refs."
    );
  }
};

export const migrationTimeouts = "-c lock_timeout=5s -c statement_timeout=5min";

const assertStagingRole = (url: URL) => {
  if (
    !url.username ||
    ["user", "username", "role"].some((key) => hasQueryParam(url, key)) ||
    [...url.searchParams].some(
      ([key, value]) =>
        key.toLowerCase() === "options" && value !== migrationTimeouts
    )
  ) {
    throw new Error(
      "Specify a staging role in the URL without query overrides."
    );
  }
};

const assertStagingMigrationUrl = (
  value: string,
  environment: Record<string, string | undefined>
) => {
  const url = parsePostgresUrl(value, "DATABASE_MIGRATION_URL");
  assertStagingRole(url);
  const configuredHost = parseConfiguredStagingHost(environment);
  const hostname = getHostname(url).toLowerCase();

  if (LOOPBACK_HOSTS.has(hostname) || hostname !== configuredHost) {
    throw new Error(
      "Staging migrations must target the configured QUIETER_STAGING_DATABASE_HOST hostname."
    );
  }

  assertDirectMigrationEndpoint(url, "DATABASE_MIGRATION_URL", {
    rejectPgBouncerParam: true,
    requireExplicitPort5432: true,
  });
  assertVerifyFullSsl(url, "DATABASE_MIGRATION_URL");

  const { decoded, raw } = getDatabaseNames(url, "DATABASE_MIGRATION_URL");
  if (raw !== STAGING_DATABASE || decoded !== STAGING_DATABASE) {
    throw new Error(
      `Staging migrations must target the ${STAGING_DATABASE} database, received ${decoded || "an empty database name"}`
    );
  }
};

export const assertMigrationTargetAllowed = (
  value: string,
  environment: Record<string, string | undefined> = process.env
): MigrationTarget => {
  const explicitRemoteTarget =
    environment.QUIETER_ALLOW_REMOTE_MIGRATIONS?.trim();
  const deploymentEnv = environment.QUIETER_DEPLOYMENT_ENV?.trim();

  if (explicitRemoteTarget === "staging") {
    assertApprovedStagingMigrationJob(environment);
    assertStagingMigrationUrl(value, environment);
    return "staging";
  }

  if (explicitRemoteTarget === "production") {
    if (deploymentEnv === "staging") {
      throw new Error(
        "Staging jobs cannot run production database migrations."
      );
    }

    const isApprovedProductionMigrationJob =
      environment.CI === "true" &&
      environment.GITHUB_ACTIONS === "true" &&
      environment.GITHUB_REPOSITORY === APPROVED_REPOSITORY &&
      environment.GITHUB_REF === PRODUCTION_REF &&
      environment.GITHUB_REF_PROTECTED === "true";

    if (!isApprovedProductionMigrationJob) {
      throw new Error(
        "Remote database migrations are restricted to approved GitHub Actions deployment jobs"
      );
    }

    const url = parsePostgresUrl(value, "DATABASE_MIGRATION_URL");
    const hostname = getHostname(url).toLowerCase();
    if (LOOPBACK_HOSTS.has(hostname)) {
      throw new Error(
        "Production migrations cannot target loopback PostgreSQL."
      );
    }

    // PlanetScale hosts quieter, quieter_dev and quieter_staging on the same cluster.
    const { decoded, raw } = getDatabaseNames(url, "DATABASE_MIGRATION_URL");
    if (raw !== PRODUCTION_DATABASE || decoded !== PRODUCTION_DATABASE) {
      throw new Error(
        `Production migrations must target the ${PRODUCTION_DATABASE} database, received ${decoded || "an empty database name"}`
      );
    }

    return "production";
  }

  if (isPresent(explicitRemoteTarget)) {
    throw new Error(
      "Remote database migrations are restricted to approved GitHub Actions deployment jobs"
    );
  }

  if (deploymentEnv === "staging") {
    throw new Error(
      "Staging database migrations require QUIETER_ALLOW_REMOTE_MIGRATIONS=staging in an approved GitHub Actions staging deployment job."
    );
  }

  const url = new URL(value);

  if (LOOPBACK_HOSTS.has(getHostname(url))) {
    return "local";
  }

  if (isExplicitLocalPlanetScaleUrl(url, environment) && url.port === "5432") {
    return "local";
  }

  throw new Error(
    "Remote database migrations are restricted to approved GitHub Actions deployment jobs"
  );
};

export const assertStagingRuntimeDatabaseUrl = (
  value: string,
  options: {
    hyperdriveDatabase?: string;
    isLinkedHyperdrive: boolean;
    stagingDatabaseHost?: string;
  }
) => {
  const url = parsePostgresUrl(value, "DATABASE_URL");
  const { decoded, raw } = getDatabaseNames(url, "DATABASE_URL");
  if (raw !== STAGING_DATABASE || decoded !== STAGING_DATABASE) {
    throw new Error(
      `Staging runtime DATABASE_URL must target the ${STAGING_DATABASE} database, received ${decoded || "an empty database name"}.`
    );
  }

  if (options.isLinkedHyperdrive) {
    if (
      options.hyperdriveDatabase !== undefined &&
      options.hyperdriveDatabase !== STAGING_DATABASE
    ) {
      throw new Error(
        `Staging Hyperdrive binding must target the ${STAGING_DATABASE} database, received ${options.hyperdriveDatabase || "an empty database name"}.`
      );
    }
    return;
  }

  assertStagingRole(url);
  const configuredHost = parseConfiguredStagingHost(
    { QUIETER_STAGING_DATABASE_HOST: options.stagingDatabaseHost },
    { allowPooler: true }
  );
  const hostname = getHostname(url).toLowerCase();
  if (LOOPBACK_HOSTS.has(hostname) || hostname !== configuredHost) {
    throw new Error(
      "Staging runtime DATABASE_URL must target the configured QUIETER_STAGING_DATABASE_HOST hostname."
    );
  }

  if (isPlanetScaleHostname(hostname) && url.port !== "6432") {
    throw new Error(
      "Staging DATABASE_URL must use the PlanetScale pooler on port 6432."
    );
  }
  assertVerifyFullSsl(url, "DATABASE_URL");
};

export const assertProductionRuntimeDatabaseUrl = (
  value: string,
  options: { hyperdriveDatabase?: string } = {}
) => {
  const url = parsePostgresUrl(value, "DATABASE_URL");
  const { decoded, raw } = getDatabaseNames(url, "DATABASE_URL");
  for (const name of [STAGING_DATABASE, "quieter_dev"]) {
    if (
      raw === name ||
      decoded === name ||
      options.hyperdriveDatabase === name
    ) {
      throw new Error(
        `Production runtime DATABASE_URL must not target the ${name} database.`
      );
    }
  }
};
