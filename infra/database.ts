import { createHash } from "node:crypto";

import { stagingDatabaseIdentity } from "@quieter/env/sst";

import { assertStagingRuntimeDatabaseUrl } from "../packages/database/scripts/database-target-guard";
import { isPlanetScaleHostname } from "../packages/database/scripts/local-development";
import { production, staging } from "./stage";
import type { SecretResource } from "./types";

const productionHyperdriveId = "6521686112444b3ca0eaa88e4d1f8b5f";

const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

const parsePostgresOrigin = (connectionString: string) => {
  const url = new URL(connectionString);
  const database = decodeURIComponent(
    url.pathname.replace(/^\//u, "").split("/")[0]?.split("?")[0] || ""
  );

  if (!url.hostname || !url.username || !database) {
    throw new Error(
      "DATABASE_URL must include host, user, and database for Hyperdrive"
    );
  }

  return {
    database,
    host: url.hostname,
    password: decodeURIComponent(url.password),
    port: url.port ? Number(url.port) : 5432,
    user: decodeURIComponent(url.username),
  };
};

export const createAppDatabase = (
  databaseSecret: SecretResource,
  stagingHost: SecretResource | undefined
) => {
  if (production) {
    return sst.cloudflare.Hyperdrive.get("AppDatabaseV2", {
      hyperdriveId: productionHyperdriveId,
    });
  }

  if (staging && stagingHost === undefined) {
    throw new Error("Staging requires QuieterStagingDatabaseHost.");
  }
  const origin = $util
    .all([databaseSecret.value, stagingHost?.value])
    .apply(([connectionString, expectedHost]) => {
      if (staging) {
        assertStagingRuntimeDatabaseUrl(connectionString, {
          isLinkedHyperdrive: false,
          stagingDatabaseHost: expectedHost,
        });
      }
      const parsed = parsePostgresOrigin(connectionString);
      if (staging) {
        const { hostHash, migratorHash } = stagingDatabaseIdentity();
        if (
          hash(parsed.host.toLowerCase()) !== hostHash ||
          !migratorHash ||
          !/^[0-9a-f]{64}$/u.test(migratorHash) ||
          hash(parsed.user) === migratorHash
        ) {
          throw new Error(
            "The staging runtime and migrator must use the same host and distinct roles."
          );
        }
      }
      // Hyperdrive provides its own pooling. Only direct Lambda clients use PgBouncer.
      return staging && isPlanetScaleHostname(parsed.host)
        ? { ...parsed, port: 5432 }
        : parsed;
    });

  return new sst.cloudflare.Hyperdrive("AppDatabaseV2", {
    caching: false,
    origin: {
      database: origin.database,
      host: origin.host,
      password: origin.password,
      port: origin.port,
      scheme: "postgres",
      user: origin.user,
    },
  });
};
