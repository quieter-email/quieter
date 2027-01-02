import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { requireServerEnv } from "@quieter/env/server";
import postgres from "postgres";

import { parsePostgresUrl } from "./database-target-guard.ts";
import { getHostname, LOOPBACK_HOSTS } from "./local-development.ts";
import { runIsolatedSelfHostMigrations } from "./run-forward-migrations.ts";
import { checkSearchDatabase } from "./search-database.ts";
import type { SearchEngine } from "./search-database.ts";
import { checkSelfHostDatabaseConnection } from "./self-host-target.ts";
import {
  assertUpgradeReady,
  disableIsolatedDelivery,
  formatUpgradeReport,
  inspectSelfHostUpgradeReadiness,
} from "./self-host-upgrade.ts";

const defaultMigrationsDirectory = fileURLToPath(
  new URL("../drizzle", import.meta.url)
);

const assertLoopbackPostgresUrl = (value: string, label: string) => {
  const url = parsePostgresUrl(value, label);
  if (!LOOPBACK_HOSTS.has(getHostname(url))) {
    throw new Error(`${label} must target loopback PostgreSQL.`);
  }
  return url;
};

const parseEngine = (value: string | undefined): SearchEngine => {
  if (value === undefined || value === "tin") {
    return "tin";
  }
  if (value === "postgres") {
    return "postgres";
  }
  throw new Error("Choose --engine tin or --engine postgres.");
};

const getDatabaseName = (url: URL) =>
  decodeURIComponent(
    url.pathname.startsWith("/") ? url.pathname.slice(1) : url.pathname
  );

const verifyLoopbackRoles = async ({
  engine,
  installationSchema,
  migrationUrl,
  runtimeUrl,
}: {
  engine: SearchEngine;
  installationSchema?: string;
  migrationUrl: URL;
  runtimeUrl?: URL;
}) => {
  const databaseName = getDatabaseName(migrationUrl);
  const migrationRole = decodeURIComponent(migrationUrl.username);
  if (runtimeUrl !== undefined) {
    const runtimeRole = decodeURIComponent(runtimeUrl.username);
    if (
      runtimeUrl.host !== migrationUrl.host ||
      getDatabaseName(runtimeUrl) !== databaseName
    ) {
      throw new Error(
        "Runtime and migration URLs must target the same loopback database."
      );
    }
    for (const [url, migrator] of [
      [runtimeUrl, false],
      [migrationUrl, true],
    ] as const) {
      const sql = postgres(url.href, {
        connect_timeout: 10,
        max: 1,
        onnotice: () => {
          /* Keep PostgreSQL notices out of the report. */
        },
      });
      try {
        // oxlint-disable-next-line eslint/no-await-in-loop -- Check runtime then migration connection sequentially.
        await checkSelfHostDatabaseConnection(sql, {
          databaseName,
          engine,
          installationSchema,
          migrationRole,
          migrator,
          runtimeRole,
        });
      } finally {
        // oxlint-disable-next-line eslint/no-await-in-loop -- Close each connection before proceeding.
        await sql.end();
      }
    }
    return;
  }

  const sql = postgres(migrationUrl.href, {
    connect_timeout: 10,
    max: 1,
    onnotice: () => {
      /* Keep PostgreSQL notices out of the report. */
    },
  });
  try {
    await checkSearchDatabase(sql, engine, "installed");
    if (installationSchema !== undefined) {
      const [row] = await sql<{ valid: boolean }[]>`
        select exists (
          select from pg_namespace
          where nspname = ${installationSchema}
            and pg_get_userbyid(nspowner) = current_user
        ) as valid
      `;
      if (!row?.valid) {
        throw new Error(
          `Installation schema ${installationSchema} is missing or not owned by ${migrationRole}.`
        );
      }
    }
  } finally {
    await sql.end();
  }
};

const command = process.argv.at(2);
const { values } = parseArgs({
  allowPositionals: false,
  args: process.argv.slice(3),
  options: {
    "allow-contract": { default: false, type: "boolean" },
    "check-roles": { default: false, type: "boolean" },
    engine: { type: "string" },
    "installation-schema": { type: "string" },
    json: { default: false, type: "boolean" },
    "require-delivery-disabled": { default: false, type: "boolean" },
  },
});

const migrationUrl = assertLoopbackPostgresUrl(
  requireServerEnv("DATABASE_MIGRATION_URL"),
  "DATABASE_MIGRATION_URL"
);
const runtimeUrl = values["check-roles"]
  ? assertLoopbackPostgresUrl(requireServerEnv("DATABASE_URL"), "DATABASE_URL")
  : undefined;
const engine = parseEngine(values.engine);
const migrationsDirectory = defaultMigrationsDirectory;
const format = values.json ? "json" : "text";
const allowContract = values["allow-contract"];
const requireDeliveryDisabled =
  command === "migrate" || values["require-delivery-disabled"];
const installationSchema = values["installation-schema"];

if (command === "disable-delivery") {
  const sql = postgres(migrationUrl.href, {
    connect_timeout: 10,
    max: 1,
    onnotice: () => {
      /* Keep PostgreSQL notices out of the report. */
    },
  });
  try {
    const result = await disableIsolatedDelivery(sql);
    if (format === "json") {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      process.stdout.write(
        `Disabled delivery keys: ${result.disabledKeys.join(", ") || "none"}\nEnabled delivery keys remaining: ${result.delivery.dispatchEnabledKeys.join(", ") || "none"}\n`
      );
    }
  } finally {
    await sql.end();
  }
} else if (command === "check") {
  await verifyLoopbackRoles({
    engine,
    installationSchema,
    migrationUrl,
    runtimeUrl,
  });
  const sql = postgres(migrationUrl.href, {
    connect_timeout: 10,
    max: 1,
    onnotice: () => {
      /* Keep PostgreSQL notices out of the report. */
    },
  });
  try {
    const report = await inspectSelfHostUpgradeReadiness(sql, {
      allowContract,
      engine,
      includeRowCounts: true,
      migrationsDirectory,
      requireDeliveryDisabled,
    });
    process.stdout.write(formatUpgradeReport(report, format));
    assertUpgradeReady(report);
  } finally {
    await sql.end();
  }
} else if (command === "migrate") {
  await verifyLoopbackRoles({
    engine,
    installationSchema,
    migrationUrl,
    runtimeUrl,
  });
  const result = await runIsolatedSelfHostMigrations({
    allowContract,
    databaseUrl: migrationUrl.href,
    engine,
    migrationsDirectory,
    quietStdout: values.json,
    requireDeliveryDisabled,
  });
  await verifyLoopbackRoles({
    engine,
    installationSchema,
    migrationUrl,
    runtimeUrl,
  });
  if (format === "json") {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    process.stdout.write(
      `Before:\n${formatUpgradeReport(result.before, "text")}After:\n${formatUpgradeReport(result.after, "text")}`
    );
  }
} else {
  throw new Error("Choose check, migrate or disable-delivery.");
}
