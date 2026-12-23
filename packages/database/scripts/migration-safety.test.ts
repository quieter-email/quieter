import { readFileSync } from "node:fs";

import { describe, expect, test } from "vite-plus/test";

import { assertStagingRuntimeDatabaseUrl } from "./database-target-guard.ts";
import {
  assertLocalDatabaseUrl,
  assertLocalDevelopmentDatabaseUrls,
  assertMigrationExecutionAllowed,
} from "./database-url.ts";
import { assertMigrationSqlIsDeploySafe } from "./migration-safety.ts";

describe("destructive database target guard", () => {
  test("preserves exact historical contracts but rejects changed SQL", () => {
    const name = "20260819222359_concerned_the_watchers";
    const sql = readFileSync(
      new URL(`../drizzle/${name}/migration.sql`, import.meta.url),
      "utf-8"
    );
    expect(() => {
      assertMigrationSqlIsDeploySafe(sql, name);
    }).not.toThrow();
    expect(() => {
      assertMigrationSqlIsDeploySafe(`${sql}\nDROP TABLE extra;`, name);
    }).toThrow("destructive SQL");
    expect(() => {
      assertMigrationSqlIsDeploySafe(sql, "new-migration");
    }).toThrow("destructive SQL");
  });

  test("accepts an IPv6 loopback database", () => {
    expect(() => {
      assertLocalDatabaseUrl(
        "postgresql://postgres:postgres@[::1]:5432/quieter_migration_test",
        "quieter_migration_test"
      );
    }).not.toThrow();
  });

  test("rejects remote databases", () => {
    expect(() => {
      assertLocalDatabaseUrl(
        "postgresql://user:password@production.example.com/quieter_migration_test",
        "quieter_migration_test"
      );
    }).toThrow("loopback");
  });

  test("rejects a non-test database on localhost", () => {
    expect(() => {
      assertLocalDatabaseUrl(
        "postgresql://postgres:postgres@localhost:5432/quieter",
        "quieter_migration_test"
      );
    }).toThrow("quieter_migration_test");
  });
});

describe("local development database boundary", () => {
  test("allows local application and migration databases", () => {
    expect(() => {
      assertLocalDevelopmentDatabaseUrls({
        DATABASE_MIGRATION_URL:
          "postgresql://postgres:postgres@localhost:5432/quieter",
        DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/quieter",
      });
    }).not.toThrow();
  });

  test.each(["DATABASE_URL", "DATABASE_MIGRATION_URL"] as const)(
    "rejects a remote %s",
    (name) => {
      expect(() => {
        assertLocalDevelopmentDatabaseUrls({
          [name]: "postgresql://user:password@production.example.com/quieter",
        });
      }).toThrow(`${name} must target loopback PostgreSQL`);
    }
  );

  test("allows the explicitly allowlisted local PlanetScale database", () => {
    expect(() => {
      assertLocalDevelopmentDatabaseUrls({
        DATABASE_MIGRATION_URL:
          "postgresql://migrator:password@eu-central-1.pg.psdb.cloud:5432/quieter_dev?sslmode=verify-full",
        DATABASE_URL:
          "postgresql://app:password@eu-central-1.pg.psdb.cloud:6432/quieter_dev?sslmode=verify-full",
        QUIETER_DEPLOYMENT_ENV: "local",
        QUIETER_LOCAL_PLANETSCALE_HOST: "eu-central-1.pg.psdb.cloud",
      });
    }).not.toThrow();
  });

  test("requires direct migrations for the allowlisted PlanetScale database", () => {
    expect(() => {
      assertLocalDevelopmentDatabaseUrls({
        DATABASE_URL:
          "postgresql://app:password@eu-central-1.pg.psdb.cloud:6432/quieter_dev?sslmode=verify-full",
        QUIETER_DEPLOYMENT_ENV: "local",
        QUIETER_LOCAL_PLANETSCALE_HOST: "eu-central-1.pg.psdb.cloud",
      });
    }).toThrow("DATABASE_MIGRATION_URL is required");

    expect(() => {
      assertLocalDevelopmentDatabaseUrls({
        DATABASE_MIGRATION_URL:
          "postgresql://migrator:password@eu-central-1.pg.psdb.cloud:6432/quieter_dev?sslmode=verify-full",
        DATABASE_URL:
          "postgresql://app:password@eu-central-1.pg.psdb.cloud:6432/quieter_dev?sslmode=verify-full",
        QUIETER_DEPLOYMENT_ENV: "local",
        QUIETER_LOCAL_PLANETSCALE_HOST: "eu-central-1.pg.psdb.cloud",
      });
    }).toThrow("port 5432");
  });

  test.each([
    "sslmode=verify-full&database=quieter",
    "sslmode=verify-full&sslmode=disable",
  ])("rejects query overrides of an allowlisted database URL %s", (query) => {
    expect(() => {
      assertLocalDevelopmentDatabaseUrls({
        DATABASE_MIGRATION_URL:
          "postgresql://migrator@test.pg.psdb.cloud:5432/quieter_dev?sslmode=verify-full",
        DATABASE_URL: `postgresql://app@test.pg.psdb.cloud:6432/quieter_dev?${query}`,
        QUIETER_DEPLOYMENT_ENV: "local",
        QUIETER_LOCAL_PLANETSCALE_HOST: "test.pg.psdb.cloud",
      });
    }).toThrow("explicitly allowlisted");
  });

  test("rejects a PlanetScale host outside the explicit allowlist", () => {
    expect(() => {
      assertLocalDevelopmentDatabaseUrls({
        DATABASE_MIGRATION_URL:
          "postgresql://migrator:password@eu-central-1.pg.psdb.cloud:5432/quieter_dev?sslmode=verify-full",
        DATABASE_URL:
          "postgresql://app:password@other.pg.psdb.cloud:6432/quieter_dev?sslmode=verify-full",
        QUIETER_DEPLOYMENT_ENV: "local",
        QUIETER_LOCAL_PLANETSCALE_HOST: "eu-central-1.pg.psdb.cloud",
      });
    }).toThrow("explicitly allowlisted PlanetScale quieter_dev database");
  });

  test("rejects the production logical database in local development", () => {
    expect(() => {
      assertLocalDevelopmentDatabaseUrls({
        DATABASE_MIGRATION_URL:
          "postgresql://migrator:password@eu-central-1.pg.psdb.cloud:5432/quieter_dev?sslmode=verify-full",
        DATABASE_URL:
          "postgresql://app:password@eu-central-1.pg.psdb.cloud:6432/quieter?sslmode=verify-full",
        QUIETER_DEPLOYMENT_ENV: "local",
        QUIETER_LOCAL_PLANETSCALE_HOST: "eu-central-1.pg.psdb.cloud",
      });
    }).toThrow("explicitly allowlisted PlanetScale quieter_dev database");
  });
});

describe("migration execution boundary", () => {
  const remoteDatabaseUrl =
    "postgresql://user:password@production.example.com/quieter";
  const approvedProductionEnvironment = {
    CI: "true",
    GITHUB_ACTIONS: "true",
    GITHUB_REF: "refs/heads/prod",
    GITHUB_REF_PROTECTED: "true",
    GITHUB_REPOSITORY: "quieter-email/quieter",
    QUIETER_ALLOW_REMOTE_MIGRATIONS: "production",
  };

  test("allows local migrations without CI", () => {
    expect(() => {
      assertMigrationExecutionAllowed(
        "postgresql://postgres:postgres@localhost:5432/quieter",
        {}
      );
    }).not.toThrow();
  });

  test("allows migrations on the allowlisted PlanetScale development database", () => {
    expect(() => {
      assertMigrationExecutionAllowed(
        "postgresql://migrator:password@eu-central-1.pg.psdb.cloud:5432/quieter_dev?sslmode=verify-full",
        {
          QUIETER_DEPLOYMENT_ENV: "local",
          QUIETER_LOCAL_PLANETSCALE_HOST: "eu-central-1.pg.psdb.cloud",
        }
      );
    }).not.toThrow();
  });

  test("allows remote migrations only in the approved production job", () => {
    expect(() => {
      assertMigrationExecutionAllowed(
        remoteDatabaseUrl,
        approvedProductionEnvironment
      );
    }).not.toThrow();
  });

  test.each(["push", "workflow_dispatch"])(
    "allows staging migrations on protected main via %s",
    (event) => {
      const url =
        "postgresql://migrator:password@db.example.com:5432/quieter_staging?sslmode=verify-full";
      const job = {
        ...approvedProductionEnvironment,
        GITHUB_EVENT_NAME: event,
        GITHUB_REF: "refs/heads/main",
        GITHUB_WORKFLOW_REF:
          "quieter-email/quieter/.github/workflows/staging-deploy.yml@refs/heads/main",
        QUIETER_ALLOW_REMOTE_MIGRATIONS: "staging",
        QUIETER_DEPLOYMENT_ENV: "staging",
        QUIETER_STAGING_DATABASE_HOST: "db.example.com",
      };
      expect(assertMigrationExecutionAllowed(url, job)).toBe("staging");
      for (const ref of [
        "refs/heads/prod",
        "refs/heads/staging/1",
        "refs/tags/main",
      ]) {
        expect(() =>
          assertMigrationExecutionAllowed(url, {
            ...job,
            GITHUB_REF: ref,
            GITHUB_WORKFLOW_REF: `quieter-email/quieter/.github/workflows/staging-deploy.yml@${ref}`,
          })
        ).toThrow("approved GitHub Actions staging deployment jobs");
      }
    }
  );

  test("rejects the development database in the approved production job", () => {
    expect(() => {
      assertMigrationExecutionAllowed(
        "postgresql://user:password@production.example.com/quieter_dev",
        approvedProductionEnvironment
      );
    }).toThrow("Production migrations must target the quieter database");
  });

  test.each([
    ["developer machine", {}],
    [
      "non-GitHub CI",
      { ...approvedProductionEnvironment, GITHUB_ACTIONS: undefined },
    ],
    [
      "unprotected ref",
      { ...approvedProductionEnvironment, GITHUB_REF_PROTECTED: "false" },
    ],
    [
      "staging branch",
      { ...approvedProductionEnvironment, GITHUB_REF: "refs/heads/main" },
    ],
    [
      "feature branch",
      { ...approvedProductionEnvironment, GITHUB_REF: "refs/heads/feature" },
    ],
    [
      "different repository",
      { ...approvedProductionEnvironment, GITHUB_REPOSITORY: "fork/quieter" },
    ],
    [
      "missing production marker",
      {
        ...approvedProductionEnvironment,
        QUIETER_ALLOW_REMOTE_MIGRATIONS: undefined,
      },
    ],
  ])("rejects remote migrations from %s", (_, environment) => {
    expect(() => {
      assertMigrationExecutionAllowed(remoteDatabaseUrl, environment);
    }).toThrow("approved GitHub Actions deployment jobs");
  });
});

describe("automated migration safety", () => {
  test("ignores SQL-like text inside comments and string literals", () => {
    expect(() => {
      assertMigrationSqlIsDeploySafe(
        "/* DROP TABLE users; */ CREATE TABLE notes (body text DEFAULT 'DELETE FROM users;');",
        "new_notes"
      );
    }).not.toThrow();
  });

  test("allows constraints on a table created by the same migration", () => {
    expect(() => {
      assertMigrationSqlIsDeploySafe(
        "CREATE TABLE notes (id text); ALTER TABLE notes ADD CONSTRAINT notes_pk PRIMARY KEY (id);",
        "new_notes"
      );
    }).not.toThrow();
  });

  test("accepts an isolated concurrent index", () => {
    expect(() => {
      assertMigrationSqlIsDeploySafe(
        "-- quieter:no-transaction\nCREATE INDEX CONCURRENTLY notes_idx ON notes (id);",
        "notes_index"
      );
    }).not.toThrow();
  });

  test.each([
    "ALTER TABLE mailbox DROP /* explanation */ COLUMN displayName;",
    "ALTER TABLE mailbox RENAME COLUMN displayName TO name;",
    "WITH deleted AS (DELETE FROM mailbox RETURNING *) SELECT * FROM deleted;",
    "DO $$ BEGIN EXECUTE 'DROP TABLE mailbox'; END $$;",
    "UPDATE mailbox SET id = 'same';",
    "ALTER TABLE mailbox ADD COLUMN required text NOT NULL;",
    "ALTER TABLE mailbox ADD COLUMN value integer DEFAULT destructive_function();",
    "CREATE TABLE IF NOT EXISTS mailbox (id text); ALTER TABLE mailbox ADD CONSTRAINT mailbox_pk PRIMARY KEY (id);",
    "CREATE TABLE child PARTITION OF mailbox DEFAULT;",
    "CREATE UNIQUE INDEX mailbox_name ON mailbox (displayName);",
  ])("requires manual review for non-additive or opaque SQL: %s", (sql) => {
    expect(() => {
      assertMigrationSqlIsDeploySafe(sql, "new_migration");
    }).toThrow("additive allowlist");
  });

  test("does not allow concurrent indexes to excuse unrelated non-transactional work", () => {
    expect(() => {
      assertMigrationSqlIsDeploySafe(
        "-- quieter:no-transaction\nCREATE INDEX CONCURRENTLY notes_idx ON notes (id); CREATE TABLE extra (id text);",
        "mixed"
      );
    }).toThrow("opts out of transactions");
  });

  test("accepts additive migrations", () => {
    expect(() => {
      assertMigrationSqlIsDeploySafe(
        'ALTER TABLE "user" ADD COLUMN "locale" text;',
        "add_locale"
      );
    }).not.toThrow();
  });

  test("requires concurrent indexes to use the non-transactional runner", () => {
    expect(() => {
      assertMigrationSqlIsDeploySafe(
        'CREATE INDEX CONCURRENTLY "mailbox_idx" ON "mailbox" ("id");',
        "concurrent_index"
      );
    }).toThrow("quieter:no-transaction");
  });

  test("reserves non-transactional migrations for concurrent indexes", () => {
    expect(() => {
      assertMigrationSqlIsDeploySafe(
        '-- quieter:no-transaction\nALTER TABLE "mailbox" ADD COLUMN "revision" bigint;',
        "unnecessary_non_transactional"
      );
    }).toThrow("opts out of transactions");
  });

  test.each([
    'DROP TABLE "user";',
    "DROP SCHEMA public CASCADE;",
    'TRUNCATE TABLE "user";',
    'DELETE FROM "user";',
    'ALTER TABLE "user" DROP COLUMN "email";',
    'ALTER TABLE "user" ALTER COLUMN "id" TYPE uuid;',
  ])("rejects destructive SQL: %s", (sql) => {
    expect(() => {
      assertMigrationSqlIsDeploySafe(sql, "unsafe");
    }).toThrow("destructive SQL");
  });

  test("accepts an explicitly marked contract migration", () => {
    expect(() => {
      assertMigrationSqlIsDeploySafe(
        '-- quieter:contract\nDROP TABLE "mailSyncEntity";',
        "drop_mail_sync_entity"
      );
    }).not.toThrow();
  });

  test("only honors a contract marker at the top of the migration", () => {
    expect(() => {
      assertMigrationSqlIsDeploySafe(
        'SELECT 1;\n-- quieter:contract\nDROP TABLE "user";',
        "late_marker"
      );
    }).toThrow("destructive SQL");
  });
});

describe("staging connection targets", () => {
  test("only linked Hyperdrive can use opaque PostgreSQL targets in staging", () => {
    const opaque =
      "postgresql://user:pass@binding.workers.alt:5432/abcdef123456?sslmode=disable";
    expect(() => {
      assertStagingRuntimeDatabaseUrl(opaque, { isLinkedHyperdrive: true });
    }).not.toThrow();
    expect(() => {
      assertStagingRuntimeDatabaseUrl(opaque, { isLinkedHyperdrive: false });
    }).toThrow("quieter_staging");
    expect(() => {
      assertStagingRuntimeDatabaseUrl("https://binding.workers.alt", {
        isLinkedHyperdrive: true,
      });
    }).toThrow("postgres");
    expect(() => {
      assertStagingRuntimeDatabaseUrl(`${opaque}&dbname=quieter`, {
        isLinkedHyperdrive: true,
      });
    }).toThrow("override");
  });
});
