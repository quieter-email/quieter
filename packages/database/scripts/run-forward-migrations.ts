import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createSelfHostDeployment } from "@quieter/env/self-host";
import { serverEnv } from "@quieter/env/server";
import { isNotNull } from "drizzle-orm";
import { bigint, pgSchema, serial, text } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { assertMigrationExecutionAllowed } from "./database-url.ts";
import { runKitMigrate } from "./drizzle-kit.ts";
import { LOOPBACK_HOSTS, getHostname } from "./local-development.ts";
import {
  assertPersonalActionCutover,
  getPersonalActionCutoverStatus,
  installPersonalActionGuards,
  PERSONAL_ACTION_MIGRATIONS,
} from "./personal-action-cutover.ts";
import {
  checkSearchDatabase,
  withPostgresBaseline,
} from "./search-database.ts";
import { checkSelfHostDatabase } from "./self-host-target.ts";

const NON_TRANSACTIONAL_MARKER = /^-- quieter:no-transaction(?:\r?\n|$)/u;
const STATEMENT_BREAKPOINT = "--> statement-breakpoint";
const GMAIL_CAPTURE_INDEX_MIGRATION = "20261123174247_acoustic_slyde";
const gmailCaptureIndexName =
  /^CREATE INDEX CONCURRENTLY "(?<name>gmail_captured_message_\w+_idx)" ON "gmailCapturedMessage"/u;
const chatConnectorIndexName =
  /^CREATE INDEX CONCURRENTLY "(?<name>chat_message_connector_parts_idx)" ON "chatMessage"/u;

export const migrationLedger = pgSchema("drizzle").table(
  "__drizzle_migrations",
  {
    createdAt: bigint("created_at", { mode: "number" }),
    hash: text("hash").notNull(),
    id: serial("id").primaryKey(),
    name: text("name"),
  }
);

const toMigrationMillis = (name: string) => {
  const date = name.slice(0, 14);
  return Date.UTC(
    Number(date.slice(0, 4)),
    Number(date.slice(4, 6)) - 1,
    Number(date.slice(6, 8)),
    Number(date.slice(8, 10)),
    Number(date.slice(10, 12)),
    Number(date.slice(12, 14))
  );
};

const applyNonTransactionalMigration = async ({
  input,
  migration,
  migrations,
  sql,
}: {
  input: {
    databaseUrl: string;
    migrationsDirectory: string;
    packageDirectory: string;
  };
  migration: { name: string; path: string; sql: string };
  migrations: { name: string; path: string }[];
  sql: postgres.Sql;
}) => {
  const temporaryDirectory = mkdtempSync(
    path.join(input.packageDirectory, ".migration-prefix-")
  );
  const prefixDirectory = path.join(temporaryDirectory, "drizzle");

  try {
    mkdirSync(prefixDirectory, { recursive: true });
    for (const prefixMigration of migrations) {
      if (prefixMigration.name >= migration.name) {
        break;
      }
      cpSync(
        path.join(input.migrationsDirectory, prefixMigration.name),
        path.join(prefixDirectory, prefixMigration.name),
        { recursive: true }
      );
    }

    const temporaryConfigPath = path.join(
      temporaryDirectory,
      "drizzle.config.ts"
    );
    writeFileSync(
      temporaryConfigPath,
      `export default { out: ${JSON.stringify(prefixDirectory)}, dialect: "postgresql", dbCredentials: { url: ${JSON.stringify(input.databaseUrl)} } };\n`
    );
    runKitMigrate(temporaryConfigPath);
  } finally {
    rmSync(temporaryDirectory, { force: true, maxRetries: 3, recursive: true });
  }

  for (const statement of migration.sql.split(STATEMENT_BREAKPOINT)) {
    const executable = statement.replace(NON_TRANSACTIONAL_MARKER, "").trim();
    if (executable === "") {
      continue;
    }
    // An interrupted concurrent build can leave an invalid index behind.
    const [indexPattern, table] =
      migration.name === GMAIL_CAPTURE_INDEX_MIGRATION
        ? [gmailCaptureIndexName, 'public."gmailCapturedMessage"']
        : [chatConnectorIndexName, 'public."chatMessage"'];
    const indexName = indexPattern.exec(executable)?.groups?.name;
    if (indexName !== undefined) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- Inspect each index immediately before creating it.
      const [existing] = await sql<{ valid: boolean; onTable: boolean }[]>`
        select index.indisvalid as valid,
          index.indrelid = ${table}::regclass as "onTable"
        from pg_index as index
        join pg_class as relation on relation.oid = index.indexrelid
        join pg_namespace as namespace on namespace.oid = relation.relnamespace
        where namespace.nspname = 'public' and relation.relname = ${indexName}
      `;
      if (existing !== undefined) {
        if (!existing.onTable) {
          throw new Error(`Concurrent index name is in use: ${indexName}`);
        }
        if (existing.valid) {
          continue;
        }
        // oxlint-disable-next-line eslint/no-await-in-loop -- A failed concurrent build must be removed before retrying it.
        await sql`DROP INDEX CONCURRENTLY public.${sql(indexName)}`;
      }
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- Migration statements must run sequentially.
    await sql.unsafe(executable);
  }

  await drizzle({ client: sql })
    .insert(migrationLedger)
    .values({
      createdAt: toMigrationMillis(migration.name),
      hash: createHash("sha256").update(migration.sql).digest("hex"),
      name: migration.name,
    });
};

type MigrationInput = {
  databaseUrl: string;
  migrationsDirectory: string;
  packageDirectory: string;
};

const applyMigrations = async (
  input: MigrationInput,
  environment: Record<string, string | undefined>,
  target: ReturnType<typeof assertMigrationExecutionAllowed> | "self-host",
  engine: "tin" | "postgres"
) => {
  const migrations = readdirSync(input.migrationsDirectory, {
    withFileTypes: true,
  })
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({
      name: entry.name,
      path: path.join(input.migrationsDirectory, entry.name, "migration.sql"),
    }))
    .filter((migration) => existsSync(migration.path))
    .toSorted((left, right) => left.name.localeCompare(right.name));
  const migrationSources = migrations.map((migration) => ({
    ...migration,
    sql: readFileSync(migration.path, "utf-8"),
  }));
  const nonTransactionalMigrations = migrationSources.filter((migration) =>
    NON_TRANSACTIONAL_MARKER.test(migration.sql)
  );

  const sql = postgres(input.databaseUrl, { max: 1 });
  const database = drizzle({ client: sql });
  await sql`select pg_advisory_lock(hashtext('quieter-forward-migrations'))`;

  try {
    if (target === "self-host" || target === "local") {
      await checkSearchDatabase(
        sql,
        engine,
        target === "local" ? "local" : "installed"
      );
    }
    const migrationTableRows = await sql<{ exists: boolean }[]>`
      select to_regclass('drizzle.__drizzle_migrations') is not null as exists
    `;
    const migrationTableExists = migrationTableRows[0]?.exists ?? false;
    const appliedNameRows = migrationTableExists
      ? await database
          .select({ name: migrationLedger.name })
          .from(migrationLedger)
          .where(isNotNull(migrationLedger.name))
      : [];
    const appliedNames = new Set(
      appliedNameRows.flatMap(({ name }) =>
        name !== null && name !== undefined && name !== "" ? [name] : []
      )
    );
    const cutoverNames = new Set<string>(PERSONAL_ACTION_MIGRATIONS);
    const cutoverStatus = await getPersonalActionCutoverStatus(sql);
    const protectedCutover =
      (target === "production" || cutoverStatus.state !== null) &&
      migrations.some(({ name }) => cutoverNames.has(name));
    if (protectedCutover) {
      const state = await assertPersonalActionCutover(sql);
      if (state.phase === "fenced") {
        if (
          !environment.GITHUB_SHA ||
          state.buildId !== environment.GITHUB_SHA
        ) {
          throw new Error(
            "Personal Action cutover is fenced for another build. Resume the protected cutover preparation."
          );
        }
      } else if (
        PERSONAL_ACTION_MIGRATIONS.some((name) => !appliedNames.has(name))
      ) {
        throw new Error(
          "Personal Action cutover was released before its migrations completed"
        );
      }
    }
    const pendingNonTransactionalMigrations = nonTransactionalMigrations.filter(
      ({ name }) => !appliedNames.has(name)
    );

    for (const migration of pendingNonTransactionalMigrations) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- Apply each historical migration before its successors.
      await applyNonTransactionalMigration({
        input,
        migration,
        migrations,
        sql,
      });
    }

    if (protectedCutover) {
      const pendingCutover = migrationSources.filter(
        ({ name }) => cutoverNames.has(name) && !appliedNames.has(name)
      );
      if (pendingCutover.length > 0) {
        const prefixDirectory = mkdtempSync(
          path.join(input.packageDirectory, ".migration-cutover-")
        );
        try {
          const prefixMigrations = path.join(prefixDirectory, "drizzle");
          mkdirSync(prefixMigrations);
          for (const migration of migrations) {
            if (migration.name >= PERSONAL_ACTION_MIGRATIONS[0]) {
              break;
            }
            cpSync(
              path.join(input.migrationsDirectory, migration.name),
              path.join(prefixMigrations, migration.name),
              { recursive: true }
            );
          }
          const config = path.join(prefixDirectory, "drizzle.config.ts");
          writeFileSync(
            config,
            `export default { out: ${JSON.stringify(prefixMigrations)}, dialect: "postgresql", dbCredentials: { url: ${JSON.stringify(input.databaseUrl)} } };\n`
          );
          runKitMigrate(config);
        } finally {
          rmSync(prefixDirectory, {
            force: true,
            maxRetries: 3,
            recursive: true,
          });
        }
        for (const migration of pendingCutover) {
          // oxlint-disable-next-line eslint/no-await-in-loop -- Each immutable migration and its ledger entry commit atomically.
          await sql.begin(async (transaction) => {
            await assertPersonalActionCutover(transaction, {
              buildId: environment.GITHUB_SHA,
              phase: "fenced",
            });
            await transaction`SELECT set_config('quieter.action_cutover', 'maintenance', true)`;
            for (const statement of migration.sql.split(STATEMENT_BREAKPOINT)) {
              if (statement.trim() !== "") {
                // oxlint-disable-next-line eslint/no-await-in-loop -- SQL migration statements depend on their predecessors.
                await transaction.unsafe(statement);
              }
            }
            await installPersonalActionGuards(transaction);
            await transaction`INSERT INTO drizzle.__drizzle_migrations (created_at, hash, name)
              VALUES (${toMigrationMillis(migration.name)}, ${createHash("sha256").update(migration.sql).digest("hex")}, ${migration.name})`;
            await assertPersonalActionCutover(transaction, {
              requirePersonalTable: true,
            });
          });
        }
      }
      await assertPersonalActionCutover(sql, { requirePersonalTable: true });
    }

    const finalDirectory = mkdtempSync(
      path.join(input.packageDirectory, ".migration-forward-")
    );
    try {
      const config = path.join(finalDirectory, "drizzle.config.ts");
      writeFileSync(
        config,
        `export default { out: ${JSON.stringify(input.migrationsDirectory)}, dialect: "postgresql", dbCredentials: { url: ${JSON.stringify(input.databaseUrl)} } };\n`
      );
      runKitMigrate(config);
    } finally {
      rmSync(finalDirectory, { force: true, maxRetries: 3, recursive: true });
    }
    if (target === "self-host" || target === "local") {
      await checkSearchDatabase(sql, engine, "migrated");
    }
  } finally {
    try {
      await sql`select pg_advisory_unlock(hashtext('quieter-forward-migrations'))`;
    } finally {
      await sql.end();
    }
  }
};

const migrate = async (
  input: MigrationInput,
  environment: Record<string, string | undefined>,
  target: ReturnType<typeof assertMigrationExecutionAllowed> | "self-host"
) => {
  const engine =
    target === "self-host"
      ? createSelfHostDeployment(environment).searchEngine
      : serverEnv.QUIETER_SEARCH_ENGINE;
  if (engine === "tin") {
    await applyMigrations(input, environment, target, engine);
    return;
  }
  if (
    target !== "self-host" &&
    (target !== "local" ||
      !LOOPBACK_HOSTS.has(getHostname(new URL(input.databaseUrl))))
  ) {
    throw new Error(
      "PostgreSQL search requires loopback or the protected self-host workflow."
    );
  }
  await withPostgresBaseline(
    input.migrationsDirectory,
    async (migrationsDirectory) => {
      await applyMigrations(
        { ...input, migrationsDirectory },
        environment,
        target,
        engine
      );
    }
  );
};

export const runForwardMigrations = async (
  input: MigrationInput,
  environment: Record<string, string | undefined> = process.env
) => {
  const target = assertMigrationExecutionAllowed(
    input.databaseUrl,
    environment
  );
  await migrate(input, environment, target);
};

export const runSelfHostMigrations = async () => {
  if (createSelfHostDeployment().action !== "deploy") {
    throw new Error("Self-host migrations require an approved deployment.");
  }
  const { assertMigrationFilesAreDeploySafe } =
    await import("./migration-safety.ts");
  assertMigrationFilesAreDeploySafe();
  const packageDirectory = fileURLToPath(new URL("..", import.meta.url));
  await migrate(
    {
      databaseUrl: await checkSelfHostDatabase(),
      migrationsDirectory: path.join(packageDirectory, "drizzle"),
      packageDirectory,
    },
    process.env,
    "self-host"
  );
};
