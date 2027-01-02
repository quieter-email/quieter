import type postgres from "postgres";

// Only these pending migrations may drop an interrupted concurrent build.
const recoverableIndexes = [
  ...[
    "gmail_captured_message_pending_body_idx",
    "gmail_captured_message_body_text_idx",
    "gmail_captured_message_body_search_idx",
  ].map((indexName) => ({
    indexName,
    migrationName: "20261123174247_acoustic_slyde",
    tableName: "gmailCapturedMessage",
  })),
  {
    indexName: "chat_message_connector_parts_idx",
    migrationName: "20261203000856_perfect_captain_marvel",
    tableName: "chatMessage",
  },
  {
    definition:
      'CREATE INDEX managed_mail_message_discarded_idx ON public."managedMailMessage" USING btree ("discardedAt", id) WHERE ("discardedAt" IS NOT NULL)',
    indexName: "managed_mail_message_discarded_idx",
    migrationName: "20261231000534_spotty_caretaker",
    tableName: "managedMailMessage",
  },
];

export type ConcurrentIndexEvidence = {
  definition: string;
  name: string;
  tableName: string;
  valid: boolean;
};

export const readConcurrentIndexes = (sql: postgres.Sql, indexName?: string) =>
  sql<ConcurrentIndexEvidence[]>`
    select c.relname as name, t.relname as "tableName",
      pg_get_indexdef(c.oid) as definition,
      i.indisvalid and i.indisready as valid
    from pg_index i
    join pg_class c on c.oid = i.indexrelid
    join pg_class t on t.oid = i.indrelid
    where c.relnamespace = 'public'::regnamespace
      and ${
        indexName === undefined
          ? sql`(not i.indisvalid or not i.indisready or c.relname in ${sql(recoverableIndexes.map((entry) => entry.indexName))})`
          : sql`c.relname = ${indexName}`
      }
    order by c.relname
  `;

export const pendingIndexTarget = (
  name: string,
  pending: ReadonlySet<string>
) =>
  recoverableIndexes.find(
    (entry) => entry.indexName === name && pending.has(entry.migrationName)
  );

export const matchesIndexTarget = (
  index: ConcurrentIndexEvidence,
  target: (typeof recoverableIndexes)[number]
) =>
  target.tableName === index.tableName &&
  (!("definition" in target) || index.definition === target.definition);

export const findRecoverableConcurrentIndexForStatement = (
  migrationName: string,
  statement: string
) =>
  recoverableIndexes.find(
    (entry) =>
      entry.migrationName === migrationName &&
      statement.startsWith(
        `CREATE INDEX CONCURRENTLY "${entry.indexName}" ON "${entry.tableName}" `
      )
  );
