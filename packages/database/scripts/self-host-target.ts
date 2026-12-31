import {
  createSelfHostDeployment,
  parseSelfHostDatabaseUrl,
} from "@quieter/env/self-host";
import { requireServerEnv } from "@quieter/env/server";
import postgres from "postgres";

import { migrationTimeouts } from "./database-target-guard.ts";
import { checkSearchDatabase } from "./search-database.ts";
import type { SearchEngine } from "./search-database.ts";

export type SelfHostRoleCheckInput = {
  databaseName: string;
  engine: SearchEngine;
  installationSchema?: string;
  migrationRole: string;
  migrator: boolean;
  runtimeRole: string;
};

export const checkSelfHostDatabaseConnection = async (
  sql: postgres.Sql,
  input: SelfHostRoleCheckInput
) => {
  await checkSearchDatabase(
    sql,
    input.engine,
    input.migrator ? "installed" : "runtime"
  );
  const [row] = await sql<
    {
      databaseOk: boolean;
      defaultSequencePrivilegesOk: boolean;
      defaultTablePrivilegesOk: boolean;
      installationSchemaOk: boolean;
      ledgerOwnerOk: boolean;
      privilegesOk: boolean;
      schemaOk: boolean;
      sequencesOk: boolean;
      tablesOk: boolean;
      userOk: boolean;
    }[]
  >`
    select current_user = ${input.migrator ? input.migrationRole : input.runtimeRole} as "userOk",
      current_database() = ${input.databaseName} as "databaseOk",
      current_schema() = 'public' as "schemaOk",
      has_schema_privilege('public', 'USAGE')
        and has_schema_privilege('public', 'CREATE') = ${input.migrator}
        and has_database_privilege(current_database(), 'CREATE') = ${input.migrator}
        and pg_has_role(${input.migrationRole}, 'MEMBER') = ${input.migrator} as "privilegesOk",
      not exists (
        select from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
        and (pg_get_userbyid(c.relowner) <> ${input.migrationRole}
          or not has_table_privilege(${input.runtimeRole}, c.oid, 'SELECT')
          or not has_table_privilege(${input.runtimeRole}, c.oid, 'INSERT')
          or not has_table_privilege(${input.runtimeRole}, c.oid, 'UPDATE')
          or not has_table_privilege(${input.runtimeRole}, c.oid, 'DELETE'))
      ) as "tablesOk",
      not exists (
        select from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind = 'S'
        and (pg_get_userbyid(c.relowner) <> ${input.migrationRole}
          or not has_sequence_privilege(${input.runtimeRole}, c.oid, 'USAGE')
          or not has_sequence_privilege(${input.runtimeRole}, c.oid, 'SELECT'))
      ) as "sequencesOk",
      not exists (
        select from pg_namespace n
        where n.nspname = 'drizzle'
        and pg_get_userbyid(n.nspowner) <> ${input.migrationRole}
      )
      and not exists (
        select from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'drizzle' and c.relkind in ('r', 'p', 'S')
        and pg_get_userbyid(c.relowner) <> ${input.migrationRole}
      ) as "ledgerOwnerOk",
      (${input.installationSchema === undefined} or exists (
        select from pg_namespace
        where nspname = ${input.installationSchema ?? ""}
        and pg_get_userbyid(nspowner) = ${input.migrationRole}
      )) as "installationSchemaOk",
      (${input.migrator} or (
        select count(distinct acl.privilege_type) = 4
        from pg_default_acl d
        cross join lateral aclexplode(d.defaclacl) acl
        where d.defaclrole = (select oid from pg_roles where rolname = ${input.migrationRole})
          and d.defaclnamespace in ('public'::regnamespace, 0::oid)
          and d.defaclobjtype = 'r'
          and (acl.grantee = 0::oid or pg_has_role(acl.grantee, 'USAGE'))
          and acl.privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
      )) as "defaultTablePrivilegesOk",
      (${input.migrator} or (
        select count(distinct acl.privilege_type) = 2
        from pg_default_acl d
        cross join lateral aclexplode(d.defaclacl) acl
        where d.defaclrole = (select oid from pg_roles where rolname = ${input.migrationRole})
          and d.defaclnamespace in ('public'::regnamespace, 0::oid)
          and d.defaclobjtype = 'S'
          and (acl.grantee = 0::oid or pg_has_role(acl.grantee, 'USAGE'))
          and acl.privilege_type in ('USAGE', 'SELECT')
      )) as "defaultSequencePrivilegesOk"
  `;
  const failures: string[] = [];
  if (!row?.userOk || !row.databaseOk || !row.schemaOk || !row.privilegesOk) {
    failures.push("role separation and schema privileges");
  }
  if (!row?.tablesOk) {
    failures.push("public table ownership or runtime grants");
  }
  if (!row?.sequencesOk) {
    failures.push("public sequence ownership or runtime grants");
  }
  if (!row?.ledgerOwnerOk) {
    failures.push("drizzle migration ledger ownership");
  }
  if (!row?.installationSchemaOk) {
    failures.push("installation marker schema ownership");
  }
  if (!row?.defaultTablePrivilegesOk || !row.defaultSequencePrivilegesOk) {
    failures.push("default privileges for future tables and sequences");
  }
  if (failures.length > 0) {
    throw new Error(
      `Check the ${input.migrator ? "migration" : "runtime"} role (${failures.join(", ")}).`
    );
  }
};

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
      await checkSelfHostDatabaseConnection(sql, {
        databaseName: config.databaseName,
        engine: config.searchEngine,
        installationSchema: config.prefix.replace("-", "_"),
        migrationRole: config.migrationRole,
        migrator,
        runtimeRole: config.runtimeRole,
      });
    } finally {
      await sql.end();
    }
  };
  await check(runtime, false);
  await check(migration, true);
  migration.searchParams.set("options", migrationTimeouts);
  return migration.href;
};
