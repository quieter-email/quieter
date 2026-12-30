import {
  createSelfHostDeployment,
  parseSelfHostDatabaseUrl,
} from "@quieter/env/self-host";
import { requireServerEnv } from "@quieter/env/server";
import postgres from "postgres";

import { migrationTimeouts } from "./database-target-guard.ts";
import { checkSearchDatabase } from "./search-database.ts";

export const checkSelfHostDatabase = async () => {
  const config = createSelfHostDeployment();
  const runtime = parseSelfHostDatabaseUrl(
    requireServerEnv("DATABASE_URL"),
    config,
    "runtime"
  );
  const migration = parseSelfHostDatabaseUrl(
    requireServerEnv("DATABASE_MIGRATION_URL"),
    config,
    "migration"
  );
  const check = async (url: URL, migrator: boolean) => {
    const sql = postgres(url.href, { connect_timeout: 10, max: 1 });
    try {
      await checkSearchDatabase(
        sql,
        config.searchEngine,
        migrator ? "installed" : "runtime"
      );
      const [row] = await sql<{ valid: boolean }[]>`
        select current_user = ${migrator ? config.migrationRole : config.runtimeRole}
          and current_database() = ${config.databaseName}
          and current_schema() = 'public'
          and has_schema_privilege('public','USAGE')
          and has_schema_privilege('public','CREATE') = ${migrator}
          and has_database_privilege(current_database(),'CREATE') = ${migrator}
          and pg_has_role(${config.migrationRole},'MEMBER') = ${migrator}
          and not exists (
            select from pg_class c
            where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p')
            and (pg_get_userbyid(c.relowner) <> ${config.migrationRole}
              or not has_table_privilege(${config.runtimeRole}, c.oid, 'SELECT')
              or not has_table_privilege(${config.runtimeRole}, c.oid, 'INSERT')
              or not has_table_privilege(${config.runtimeRole}, c.oid, 'UPDATE')
              or not has_table_privilege(${config.runtimeRole}, c.oid, 'DELETE'))
          )
          and exists (
            select from pg_namespace
            where nspname = ${config.prefix.replace("-", "_")}
            and pg_get_userbyid(nspowner) = ${config.migrationRole}
          )
          as valid
      `;
      if (!row?.valid) {
        throw new Error(
          `Check the ${migrator ? "migration" : "runtime"} role, installation schema and required extensions.`
        );
      }
    } finally {
      await sql.end();
    }
  };
  await check(runtime, false);
  await check(migration, true);
  migration.searchParams.set("options", migrationTimeouts);
  return migration.href;
};
