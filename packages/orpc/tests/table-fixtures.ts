import { getTableConfig } from "drizzle-orm/pg-core";
import type { PgTable } from "drizzle-orm/pg-core";

/**
 * Creates bare tables from the real schema: every column and the primary key,
 * without defaults, foreign keys or checks, so a test only inserts what it uses.
 */
export const createTableStatements = (tables: PgTable[]) =>
  tables
    .map((table) => {
      const { columns, name, primaryKeys } = getTableConfig(table);
      const keys =
        primaryKeys[0]?.columns ?? columns.filter(({ primary }) => primary);
      const definitions = columns.map(
        // Enums become text, which the tests can write directly.
        (column) =>
          `"${column.name}" ${column.enumValues === undefined ? column.getSQLType() : "text"}`
      );
      return `CREATE TABLE "${name}" (${[
        ...definitions,
        `PRIMARY KEY (${keys.map((column) => `"${column.name}"`).join(", ")})`,
      ].join(", ")});`;
    })
    .join("\n");
