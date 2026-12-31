import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type postgres from "postgres";

import {
  classifyMigrationExpansion,
  isDeploySafeMigrationSql,
} from "./migration-safety.ts";
import { inspectEngineMigrations } from "./search-database.ts";
import type {
  EngineMigrationInventory,
  SearchEngine,
} from "./search-database.ts";

export type UpgradeMode = "clean-install" | "up-to-date" | "upgrade";

export type PendingMigrationCategory =
  | "additive"
  | "contract"
  | "extension-review"
  | "non-additive";

export type PendingMigrationAssessment = {
  allowableWithOptIn: boolean;
  category: PendingMigrationCategory;
  compatibility: "compatible" | "blocked";
  name: string;
  nonTransactional: boolean;
  reason?: string;
};

export type UpgradeIssueCode =
  | "ahead-of-release"
  | "baseline-drift"
  | "blocked-migration"
  | "delivery-enabled"
  | "duplicate-ledger-entry"
  | "hash-mismatch"
  | "invalid-index"
  | "invalid-ledger-entry"
  | "legacy-replication-slot"
  | "missing-earlier-migration"
  | "populated-without-ledger";

export type UpgradeIssue = {
  code: UpgradeIssueCode;
  detail: string;
  migration?: string;
};

export type AppliedLedgerRow = {
  hash: string;
  id: number;
  name: string | null;
};

export type DeliveryState = {
  dispatchEnabledKeys: string[];
  gmailWatchCount: number | null;
  legacyReplicationSlots: string[];
  mailDispatchEventCount: number | null;
  scheduledSendActiveCount: number | null;
};

export type DatabaseEvidence = {
  appliedCount: number;
  coreRowCounts?: Record<string, number>;
  databaseName: string;
  delivery: DeliveryState;
  extensions: { name: string; version: string }[];
  invalidIndexes: string[];
  lastAppliedMigration: string | null;
  ledgerDigest: string | null;
  publicSequenceCount: number;
  publicTableCount: number;
  searchEngine: SearchEngine;
  searchIndexMethod: string | null;
  searchIndexValid: boolean;
  serverVersion: string;
};

export type UpgradePreflightReport = {
  allowContract: boolean;
  appliedCount: number;
  blockedCount: number;
  compatibleExpansion: boolean;
  contractOverrideApplied: boolean;
  evidence: DatabaseEvidence;
  issues: UpgradeIssue[];
  mode: UpgradeMode;
  pending: PendingMigrationAssessment[];
  releaseCount: number;
  searchEngine: SearchEngine;
  status: "ready" | "blocked";
  targetMigration: string | null;
};

export type UpgradeCheckOptions = {
  allowContract?: boolean;
  engine: SearchEngine;
  includeRowCounts?: boolean;
  migrationsDirectory?: string;
  requireDeliveryDisabled?: boolean;
};

const defaultMigrationsDirectory = fileURLToPath(
  new URL("../drizzle", import.meta.url)
);

const coreEvidenceTables = [
  "user",
  "organization",
  "mailbox",
  "managedMailMessage",
  "gmailCapturedMessage",
  "semanticEmbedding",
  "selfHostMailSpend",
] as const;

const isRecoverablePendingIndex = (
  indexName: string,
  pendingNames: ReadonlySet<string>
) =>
  (/^gmail_captured_message_\w+_idx$/u.test(indexName) &&
    pendingNames.has("20261123174247_acoustic_slyde")) ||
  (indexName === "chat_message_connector_parts_idx" &&
    pendingNames.has("20261203000856_perfect_captain_marvel"));

export const computeLedgerDigest = (rows: readonly AppliedLedgerRow[]) => {
  if (rows.length === 0) {
    return null;
  }
  const digest = createHash("sha256");
  for (const row of rows) {
    digest.update(`${row.name ?? ""}:${row.hash}\n`);
  }
  return digest.digest("hex");
};

export const evaluateUpgradePlan = ({
  allowContract = false,
  applied,
  delivery,
  engine,
  evidence,
  invalidIndexes,
  populated,
  release,
  requireDeliveryDisabled = false,
}: {
  allowContract?: boolean;
  applied: readonly AppliedLedgerRow[];
  delivery: DeliveryState;
  engine: SearchEngine;
  evidence: DatabaseEvidence;
  invalidIndexes: readonly string[];
  populated: boolean;
  release: EngineMigrationInventory;
  requireDeliveryDisabled?: boolean;
}): UpgradePreflightReport => {
  const issues: UpgradeIssue[] = [];

  if (!release.baselineValid) {
    issues.push({
      code: "baseline-drift",
      detail: `PostgreSQL baseline through ${release.baselineCheckpoint} changed. Review migration history before continuing.`,
    });
  }

  if (populated && applied.length === 0) {
    issues.push({
      code: "populated-without-ledger",
      detail: `Database has ${evidence.publicTableCount} public table(s) without drizzle migration history.`,
    });
  }

  const releaseByName = new Map(
    release.migrations.map((migration, index) => [
      migration.name,
      { index, migration },
    ])
  );
  const appliedNames = new Set<string>();
  let maxAppliedIndex = -1;

  for (const row of applied) {
    const name = row.name?.trim() ?? "";
    if (name === "") {
      issues.push({
        code: "invalid-ledger-entry",
        detail: `Migration ledger entry ${row.id} is missing a migration name.`,
      });
      continue;
    }
    if (appliedNames.has(name)) {
      issues.push({
        code: "duplicate-ledger-entry",
        detail: `Migration ${name} appears more than once in drizzle.__drizzle_migrations.`,
        migration: name,
      });
      continue;
    }
    appliedNames.add(name);

    const releaseEntry = releaseByName.get(name);
    if (releaseEntry === undefined) {
      issues.push({
        code: "ahead-of-release",
        detail: `Database contains migration ${name}, which is absent from this release. Code rollback cannot undo migrations.`,
        migration: name,
      });
      continue;
    }
    if (releaseEntry.index > maxAppliedIndex) {
      maxAppliedIndex = releaseEntry.index;
    }
    if (row.hash !== releaseEntry.migration.hash) {
      issues.push({
        code: "hash-mismatch",
        detail: `Applied migration ${name} hash does not match this release for ${engine} search.`,
        migration: name,
      });
    }
  }

  if (maxAppliedIndex >= 0) {
    for (let index = 0; index < maxAppliedIndex; index += 1) {
      const candidate = release.migrations[index];
      if (candidate !== undefined && !appliedNames.has(candidate.name)) {
        issues.push({
          code: "missing-earlier-migration",
          detail: `Earlier migration ${candidate.name} is missing before applied migration ${release.migrations[maxAppliedIndex]?.name ?? ""}.`,
          migration: candidate.name,
        });
      }
    }
  }

  const pendingMigrations = release.migrations.filter(
    (migration) => !appliedNames.has(migration.name)
  );
  const pendingNames = new Set(
    pendingMigrations.map((migration) => migration.name)
  );

  let mode: UpgradeMode =
    pendingMigrations.length === 0 ? "up-to-date" : "upgrade";
  if (applied.length === 0 && !populated) {
    mode = "clean-install";
  }

  let contractOverrideApplied = false;
  const pending: PendingMigrationAssessment[] = pendingMigrations.map(
    (migration) => {
      if (migration.portableError !== undefined) {
        return {
          allowableWithOptIn: false,
          category: "extension-review",
          compatibility: "blocked",
          name: migration.name,
          nonTransactional: migration.nonTransactional,
          reason: migration.portableError,
        };
      }
      if (mode === "clean-install") {
        if (isDeploySafeMigrationSql(migration.sql, migration.name)) {
          return {
            allowableWithOptIn: false,
            category: "additive",
            compatibility: "compatible",
            name: migration.name,
            nonTransactional: migration.nonTransactional,
          };
        }
        return {
          allowableWithOptIn: false,
          category: "non-additive",
          compatibility: "blocked",
          name: migration.name,
          nonTransactional: migration.nonTransactional,
          reason: `Migration ${migration.name} failed deploy-safety validation.`,
        };
      }
      const expansion = classifyMigrationExpansion(
        migration.sql,
        migration.name
      );
      if (expansion.kind === "compatible") {
        return {
          allowableWithOptIn: false,
          category: "additive",
          compatibility: "compatible",
          name: migration.name,
          nonTransactional: migration.nonTransactional,
        };
      }
      return {
        allowableWithOptIn: isDeploySafeMigrationSql(
          migration.sql,
          migration.name
        ),
        category: expansion.reason,
        compatibility: "blocked",
        name: migration.name,
        nonTransactional: migration.nonTransactional,
        reason: expansion.detail,
      };
    }
  );

  for (const item of pending) {
    if (item.compatibility === "compatible") {
      continue;
    }
    if (allowContract && item.allowableWithOptIn) {
      contractOverrideApplied = true;
      continue;
    }
    issues.push({
      code: "blocked-migration",
      detail: item.allowableWithOptIn
        ? `Pending migration ${item.name} (${item.category}) is not a compatible expansion. Review recovery before approving the candidate SHA in reviewed_contract_build. Use --allow-contract only for local rehearsals.`
        : `Pending migration ${item.name} (${item.category}) is blocked: ${item.reason ?? "incompatible SQL"}`,
      migration: item.name,
    });
  }

  for (const indexName of invalidIndexes) {
    if (!isRecoverablePendingIndex(indexName, pendingNames)) {
      issues.push({
        code: "invalid-index",
        detail: `Invalid index public.${indexName} must be rebuilt or dropped before upgrading.`,
      });
    }
  }

  if (requireDeliveryDisabled) {
    if (delivery.dispatchEnabledKeys.length > 0) {
      issues.push({
        code: "delivery-enabled",
        detail: `Mail dispatch settings are enabled (${delivery.dispatchEnabledKeys.join(", ")}). Disable delivery before isolated recovery rehearsal.`,
      });
    }
    if (delivery.legacyReplicationSlots.length > 0) {
      issues.push({
        code: "legacy-replication-slot",
        detail: `Legacy mail replication slots are active (${delivery.legacyReplicationSlots.join(", ")}).`,
      });
    }
  }

  const blockedCount = pending.filter(
    (item) => item.compatibility === "blocked"
  ).length;

  return {
    allowContract,
    appliedCount: applied.length,
    blockedCount,
    compatibleExpansion: blockedCount === 0,
    contractOverrideApplied,
    evidence,
    issues,
    mode,
    pending,
    releaseCount: release.migrations.length,
    searchEngine: engine,
    status: issues.length === 0 ? "ready" : "blocked",
    targetMigration: release.migrations.at(-1)?.name ?? null,
  };
};

const readDeliveryState = async (
  sql: postgres.Sql,
  includeRowCounts: boolean
): Promise<DeliveryState> => {
  const [tables] = await sql<
    {
      hasDispatchEvents: boolean;
      hasDispatchSettings: boolean;
      hasGmailWatch: boolean;
      hasScheduledSend: boolean;
    }[]
  >`
    select to_regclass('public."mailDispatchSettings"') is not null as "hasDispatchSettings",
      to_regclass('public."mailDispatchEvent"') is not null as "hasDispatchEvents",
      to_regclass('public."scheduledMailSend"') is not null as "hasScheduledSend",
      to_regclass('public."gmailWatchState"') is not null as "hasGmailWatch"
  `;

  const enabledRows = tables?.hasDispatchSettings
    ? await sql<{ key: string }[]>`
          select key from public."mailDispatchSettings" where enabled order by key
        `
    : [];
  const enabledKeys = enabledRows.map((row) => row.key);

  const slots = await sql<{ slot_name: string }[]>`
      select slot_name
      from pg_replication_slots
      where database = current_database()
        and starts_with(slot_name, 'quieter_mail_dispatch')
      order by slot_name
    `;
  const legacySlots = slots.map((row) => row.slot_name);

  let mailDispatchEventCount: number | null = null;
  let scheduledSendActiveCount: number | null = null;
  let gmailWatchCount: number | null = null;

  if (includeRowCounts) {
    if (tables?.hasDispatchEvents) {
      const [row] = await sql<{ count: number }[]>`
        select count(*)::int as count from public."mailDispatchEvent"
      `;
      mailDispatchEventCount = row?.count ?? 0;
    }
    if (tables?.hasScheduledSend) {
      const [row] = await sql<{ count: number }[]>`
        select count(*)::int as count
        from public."scheduledMailSend"
        where status in ('preparing', 'scheduled', 'sending', 'uncertain')
      `;
      scheduledSendActiveCount = row?.count ?? 0;
    }
    if (tables?.hasGmailWatch) {
      const [row] = await sql<{ count: number }[]>`
        select count(*)::int as count from public."gmailWatchState"
      `;
      gmailWatchCount = row?.count ?? 0;
    }
  }

  return {
    dispatchEnabledKeys: enabledKeys,
    gmailWatchCount,
    legacyReplicationSlots: legacySlots,
    mailDispatchEventCount,
    scheduledSendActiveCount,
  };
};

const readCoreRowCounts = async (sql: postgres.Sql) => {
  const counts: Record<string, number> = {};
  for (const tableName of coreEvidenceTables) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- Small fixed allowlist on a single connection.
    const [exists] = await sql<{ present: boolean }[]>`
      select to_regclass(${`public."${tableName}"`}) is not null as present
    `;
    if (!exists?.present) {
      continue;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- Small fixed allowlist on a single connection.
    const [row] = await sql<{ count: number }[]>`
      select count(*)::int as count from public.${sql(tableName)}
    `;
    counts[tableName] = row?.count ?? 0;
  }
  return counts;
};

export const disableIsolatedDelivery = async (sql: postgres.Sql) => {
  const [exists] = await sql<{ present: boolean }[]>`
    select to_regclass('public."mailDispatchSettings"') is not null as present
  `;
  let disabledKeys: string[] = [];
  if (exists?.present) {
    const disabled = await sql<{ key: string }[]>`
        update public."mailDispatchSettings"
        set enabled = false
        where enabled
        returning key
      `;
    disabledKeys = disabled.map((row) => row.key).toSorted();
  }
  return {
    delivery: await readDeliveryState(sql, true),
    disabledKeys,
  };
};

export const inspectSelfHostUpgradeReadiness = async (
  sql: postgres.Sql,
  options: UpgradeCheckOptions
): Promise<UpgradePreflightReport> => {
  const migrationsDirectory = path.resolve(
    options.migrationsDirectory ?? defaultMigrationsDirectory
  );
  const release = await inspectEngineMigrations(
    migrationsDirectory,
    options.engine
  );

  const [meta] = await sql<
    {
      databaseName: string;
      hasLedger: boolean;
      publicSequenceCount: number;
      publicTableCount: number;
      searchIndexMethod: string | null;
      searchIndexValid: boolean;
      serverVersion: string;
    }[]
  >`
    select current_database() as "databaseName",
      current_setting('server_version') as "serverVersion",
      exists(
        select from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'drizzle' and c.relname = '__drizzle_migrations'
      ) as "hasLedger",
      (
        select count(*)::int
        from pg_class
        where relnamespace = 'public'::regnamespace and relkind in ('r', 'p')
      ) as "publicTableCount",
      (
        select count(*)::int
        from pg_class
        where relnamespace = 'public'::regnamespace and relkind = 'S'
      ) as "publicSequenceCount",
      am.amname as "searchIndexMethod",
      coalesce(
        i.indisvalid and i.indisready and i.indpred is null and i.indnkeyatts = 1
          and i.indrelid = to_regclass('public."semanticEmbedding"')
          and am.amname = ${options.engine === "tin" ? "tin" : "gin"}
          and pg_get_indexdef(i.indexrelid, 1, true) = ${options.engine === "tin" ? '"searchText"' : `to_tsvector('simple'::regconfig, "searchText")`},
        false
      ) as "searchIndexValid"
    from (select to_regclass('public.semantic_embedding_text_idx') as id) expected
    left join pg_class c on c.oid = expected.id
    left join pg_index i on i.indexrelid = c.oid
    left join pg_am am on am.oid = c.relam
  `;

  const extensions = await sql<{ name: string; version: string }[]>`
    select extname as name, extversion as version
    from pg_extension
    where extname in ('vector', 'pg_trgm', 'tin')
    order by extname
  `;

  const invalidRows = await sql<{ name: string }[]>`
      select c.relname as name
      from pg_index i
      join pg_class c on c.oid = i.indexrelid
      where c.relnamespace = 'public'::regnamespace
        and not i.indisvalid
      order by c.relname
    `;
  const invalidIndexes = invalidRows.map((row) => row.name);

  const applied = meta?.hasLedger
    ? await sql<AppliedLedgerRow[]>`
        select id, name, hash
        from drizzle.__drizzle_migrations
        order by id asc
      `
    : [];

  const delivery = await readDeliveryState(
    sql,
    options.includeRowCounts === true
  );
  const coreRowCounts =
    options.includeRowCounts === true
      ? await readCoreRowCounts(sql)
      : undefined;

  const evidence: DatabaseEvidence = {
    appliedCount: applied.length,
    ...(coreRowCounts === undefined ? {} : { coreRowCounts }),
    databaseName: meta?.databaseName ?? "",
    delivery,
    extensions: [...extensions],
    invalidIndexes,
    lastAppliedMigration: applied.at(-1)?.name ?? null,
    ledgerDigest: computeLedgerDigest(applied),
    publicSequenceCount: meta?.publicSequenceCount ?? 0,
    publicTableCount: meta?.publicTableCount ?? 0,
    searchEngine: options.engine,
    searchIndexMethod: meta?.searchIndexMethod ?? null,
    searchIndexValid: meta?.searchIndexValid ?? false,
    serverVersion: meta?.serverVersion ?? "",
  };

  return evaluateUpgradePlan({
    allowContract: options.allowContract,
    applied,
    delivery,
    engine: options.engine,
    evidence,
    invalidIndexes,
    populated: (meta?.publicTableCount ?? 0) > 0,
    release,
    requireDeliveryDisabled: options.requireDeliveryDisabled,
  });
};

export const assertUpgradeReady = (report: UpgradePreflightReport) => {
  if (report.status === "ready") {
    return;
  }
  const summary = report.issues
    .map((issue) => `[${issue.code}] ${issue.detail}`)
    .join("; ");
  throw new Error(`Database upgrade preflight blocked: ${summary}`);
};

export const formatUpgradeReport = (
  report: UpgradePreflightReport,
  format: "json" | "text"
) => {
  if (format === "json") {
    return `${JSON.stringify(report, null, 2)}\n`;
  }
  const lines = [
    `Database ${report.evidence.databaseName} (PostgreSQL ${report.evidence.serverVersion}, ${report.searchEngine} search)`,
    `State: ${report.mode}, status: ${report.status}, applied: ${report.appliedCount}/${report.releaseCount}, pending: ${report.pending.length} (blocked: ${report.blockedCount})`,
    `Head: ${report.evidence.lastAppliedMigration ?? "none"} -> ${report.targetMigration ?? "none"}`,
    `Extensions: ${report.evidence.extensions.map((ext) => `${ext.name} ${ext.version}`).join(", ") || "none"}`,
    `Search index: ${report.evidence.searchIndexMethod ?? "absent"} (valid: ${report.evidence.searchIndexValid})`,
    `Delivery dispatch enabled keys: ${report.evidence.delivery.dispatchEnabledKeys.join(", ") || "none"}`,
  ];
  if (report.evidence.ledgerDigest !== null) {
    lines.push(`Ledger digest: ${report.evidence.ledgerDigest}`);
  }
  if (report.contractOverrideApplied) {
    lines.push(
      "The operator approved the pending contract migrations for this run."
    );
  }
  if (report.mode === "upgrade" && report.pending.length > 0) {
    lines.push(
      `Pending migrations: ${report.pending.map((item) => `${item.name} (${item.compatibility}/${item.category})`).join(", ")}`
    );
  }
  if (report.issues.length > 0) {
    lines.push(
      `Issues: ${report.issues.map((issue) => `[${issue.code}] ${issue.detail}`).join(" | ")}`
    );
  }
  return `${lines.join("\n")}\n`;
};
