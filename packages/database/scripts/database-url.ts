import { serverEnv } from "@quieter/env/server";

import {
  assertDirectMigrationEndpoint,
  assertMigrationTargetAllowed,
  migrationTimeouts,
  parsePostgresUrl,
} from "./database-target-guard.ts";
import { getHostname, isPresent, LOOPBACK_HOSTS } from "./local-development.ts";

export {
  assertLocalDatabaseUrl,
  assertLocalDevelopmentDatabaseUrls,
} from "./local-development.ts";

const withMigrationTimeouts = (value: string) => {
  const url = new URL(value);
  url.searchParams.delete("pgbouncer");

  const options = url.searchParams.getAll("options");
  if (options.length > 1) {
    throw new Error("Specify migration options only once.");
  }
  if (options[0] !== migrationTimeouts) {
    url.searchParams.set(
      "options",
      [options[0], migrationTimeouts].filter(Boolean).join(" ")
    );
  }
  return url.toString();
};

export const getMigrationDatabaseUrl = (
  environment: Record<string, string | undefined> = process.env
) => {
  const explicitRemoteTarget =
    environment.QUIETER_ALLOW_REMOTE_MIGRATIONS?.trim();
  const isStagingMigration =
    explicitRemoteTarget === "staging" ||
    serverEnv.QUIETER_DEPLOYMENT_ENV === "staging";
  const migrationUrl = serverEnv.DATABASE_MIGRATION_URL?.trim();
  if (isPresent(migrationUrl)) {
    assertDirectMigrationEndpoint(
      parsePostgresUrl(migrationUrl, "DATABASE_MIGRATION_URL"),
      "DATABASE_MIGRATION_URL",
      {
        rejectPgBouncerParam: isStagingMigration,
        requireExplicitPort5432: isStagingMigration,
      }
    );
    return withMigrationTimeouts(migrationUrl);
  }

  if (
    explicitRemoteTarget === "staging" ||
    explicitRemoteTarget === "production" ||
    serverEnv.QUIETER_DEPLOYMENT_ENV === "staging"
  ) {
    throw new Error(
      "DATABASE_MIGRATION_URL is required for remote migrations and must use a direct Postgres endpoint on port 5432."
    );
  }

  const databaseUrl = serverEnv.DATABASE_URL?.trim();
  if (!isPresent(databaseUrl)) {
    throw new Error(
      "DATABASE_MIGRATION_URL or DATABASE_URL is required. Local scripts load ../../.env.local — add one of these vars there."
    );
  }

  const hostname = getHostname(new URL(databaseUrl));
  if (!LOOPBACK_HOSTS.has(hostname)) {
    throw new Error(
      "DATABASE_MIGRATION_URL is required when DATABASE_URL is not loopback PostgreSQL. Use a direct Postgres endpoint on port 5432 for migrations."
    );
  }

  return withMigrationTimeouts(databaseUrl);
};

export const assertMigrationExecutionAllowed = (
  value: string,
  environment: Record<string, string | undefined> = process.env
) => assertMigrationTargetAllowed(value, environment);
