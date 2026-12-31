import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { loadModule, parseSync } from "libpg-query";
import type postgres from "postgres";

export type SearchEngine = "tin" | "postgres";
type Engine = SearchEngine;

export type EngineMigration = {
  hash: string;
  name: string;
  nonTransactional: boolean;
  path: string;
  portableError?: string;
  sql: string;
};

const nonTransactionalMarker = /^-- quieter:no-transaction(?:\r?\n|$)/u;

const portableIndexMethods = new Set([
  "btree",
  "hash",
  "gist",
  "spgist",
  "gin",
  "brin",
  "hnsw",
  "ivfflat",
]);
const searchMigration = "20261106231912_lonely_marauders";
const checkpoint = "20261230212945_bent_diamondback";
const baselineHash =
  "11ce4d2e3edf48d052f0e18b6093f15e10d34151fcc3a8251de3424e34b4839a";

const portableSql = (name: string, source: string) => {
  if (name === searchMigration) {
    return source
      .replace(
        "CREATE EXTENSION IF NOT EXISTS tin;\n--> statement-breakpoint\n",
        ""
      )
      .replace(
        'USING tin ("searchText")',
        `USING gin (to_tsvector('simple', "searchText"))`
      );
  }
  if (name > checkpoint) {
    const statements = parseSync(source).stmts ?? [];
    if (
      /\btin\b|==>/iu.test(source) ||
      statements.some(
        ({ stmt }) =>
          stmt !== undefined &&
          ("CreateExtensionStmt" in stmt ||
            "AlterExtensionStmt" in stmt ||
            "AlterExtensionContentsStmt" in stmt ||
            ("IndexStmt" in stmt &&
              !portableIndexMethods.has(
                stmt.IndexStmt.accessMethod ?? "btree"
              )))
      )
    ) {
      throw new Error(
        `Migration ${name} requires extension review for PostgreSQL search. No migrations applied.`
      );
    }
  }
  return source;
};

export type EngineMigrationInventory = {
  baselineCheckpoint: string;
  baselineValid: boolean;
  migrations: EngineMigration[];
};

export const inspectEngineMigrations = async (
  directory: string,
  engine: Engine
): Promise<EngineMigrationInventory> => {
  if (engine === "postgres") {
    await loadModule();
  }
  const baselineDigest = createHash("sha256");
  let sawCheckpoint = false;
  const migrations: EngineMigration[] = [];

  for (const entry of readdirSync(directory, { withFileTypes: true })
    .filter((item) => item.isDirectory())
    .toSorted((a, b) => a.name.localeCompare(b.name))) {
    const { name } = entry;
    const migrationPath = path.join(directory, name, "migration.sql");
    if (!existsSync(migrationPath)) {
      continue;
    }
    const raw = readFileSync(migrationPath, "utf-8");
    let sql = raw;
    let portableError: string | undefined;
    if (engine === "postgres") {
      const normalized = raw.replaceAll("\r\n", "\n");
      try {
        sql = portableSql(name, normalized);
      } catch (error) {
        sql = normalized;
        portableError = error instanceof Error ? error.message : String(error);
      }
      if (name <= checkpoint) {
        if (name === checkpoint) {
          sawCheckpoint = true;
        }
        baselineDigest.update(
          `${name}:${createHash("sha256").update(sql).digest("hex")}\n`
        );
      }
    }
    migrations.push({
      hash: createHash("sha256").update(sql).digest("hex"),
      name,
      nonTransactional: nonTransactionalMarker.test(sql),
      path: migrationPath,
      ...(portableError === undefined ? {} : { portableError }),
      sql,
    });
  }

  return {
    baselineCheckpoint: checkpoint,
    baselineValid:
      engine === "tin" ||
      (sawCheckpoint && baselineDigest.digest("hex") === baselineHash),
    migrations,
  };
};

// Materialize the reviewed baseline outside drizzle. Drizzle records the hash
// of the SQL actually executed, including the one different index definition.
export const withPostgresBaseline = async (
  directory: string,
  run?: (directory: string) => Promise<void>
) => {
  const inventory = await inspectEngineMigrations(directory, "postgres");
  const incompatible = inventory.migrations.find(
    (migration) => migration.portableError !== undefined
  );
  if (incompatible?.portableError !== undefined) {
    throw new Error(incompatible.portableError);
  }
  if (!inventory.baselineValid) {
    throw new Error(
      `PostgreSQL baseline through ${checkpoint} changed. Review migration history before continuing.`
    );
  }
  const generated = mkdtempSync(path.join(tmpdir(), "quieter-postgres-"));
  try {
    for (const migration of inventory.migrations) {
      mkdirSync(path.join(generated, migration.name));
      writeFileSync(
        path.join(generated, migration.name, "migration.sql"),
        migration.sql
      );
    }
    await run?.(generated);
  } finally {
    rmSync(generated, { force: true, recursive: true });
  }
};

export const checkSearchDatabase = async (
  sql: postgres.Sql,
  engine: Engine,
  mode: "local" | "runtime" | "installed" | "migrated"
) => {
  const required =
    engine === "tin" ? ["vector", "pg_trgm", "tin"] : ["vector", "pg_trgm"];
  const extensions = await sql<
    { name: string; installed: boolean; available: boolean }[]
  >`
    select ext as name, exists(select from pg_extension where extname=ext and (ext='tin' or extnamespace='public'::regnamespace)) as installed,
      (not exists(select from pg_extension where extname=ext)
        and exists(select from pg_available_extensions where name=ext)) as available
    from unnest(${required}::text[]) as ext`;
  for (const extension of extensions) {
    if (!extension.installed && !(mode === "local" && extension.available)) {
      throw new Error(
        `Missing PostgreSQL extension ${extension.name} for ${engine} search. Install it before migrating.`
      );
    }
  }
  const [state] = await sql<
    {
      method: string | null;
      valid: boolean;
      hasColumn: boolean;
      hasLedger: boolean;
      populated: boolean;
    }[]
  >`
    select am.amname as method,
      i.indisvalid and i.indisready and i.indpred is null and i.indnkeyatts=1
        and i.indrelid=to_regclass('public."semanticEmbedding"')
        and pg_get_indexdef(i.indexrelid,1,true) = ${engine === "tin" ? '"searchText"' : `to_tsvector('simple'::regconfig, "searchText")`} as valid,
      exists (select from pg_attribute where attrelid=to_regclass('public."semanticEmbedding"')
        and attname='searchText' and not attisdropped) as "hasColumn",
      exists(select from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='drizzle' and c.relname='__drizzle_migrations') as "hasLedger",
      exists (select from pg_class where relnamespace='public'::regnamespace and relkind in ('r','p')) as populated
    from (select to_regclass('public.semantic_embedding_text_idx') as id) expected
    left join pg_class c on c.oid=expected.id
    left join pg_index i on i.indexrelid=c.oid
    left join pg_am am on am.oid=c.relam`;
  if (
    state === undefined ||
    ((state.method !== null || state.hasColumn || mode === "migrated") &&
      (!state.valid || state.method !== (engine === "tin" ? "tin" : "gin")))
  ) {
    throw new Error(
      `Expected a valid ${engine} search index on semanticEmbedding. Restore the selected engine and index before migrating.`
    );
  }
  if (engine === "postgres" && state.hasLedger && mode !== "runtime") {
    const [entry] = await sql<{ hash: string }[]>`
      select hash from drizzle.__drizzle_migrations where name=${searchMigration}`;
    if (
      (state.hasColumn || entry !== undefined) &&
      entry?.hash !==
        "d6f9a658ddbef7aa83a4967e0f669aff4013026d1b75cd349791d40fd3048427"
    ) {
      throw new Error(
        "PostgreSQL search migration history does not match the reviewed baseline."
      );
    }
  }
  if (engine === "postgres" && state.populated && !state.hasLedger) {
    throw new Error(
      "PostgreSQL search requires an empty database or an existing installation with migration history."
    );
  }
};
