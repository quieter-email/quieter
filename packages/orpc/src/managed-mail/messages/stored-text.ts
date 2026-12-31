import { managedMailMessage } from "@quieter/database/schema";
import { sql } from "drizzle-orm";
import type { SQLWrapper } from "drizzle-orm";

const sumColumnBytes = (columns: SQLWrapper[]) =>
  sql<number>`(${sql.join(
    columns.map((column) => sql`coalesce(pg_column_size(${column}), 0)`),
    sql` + `
  )})`;

/** What the text of a message takes up in the database, after compression. */
export const storedTextBytes = sumColumnBytes([
  managedMailMessage.bodyHtml,
  managedMailMessage.bodyText,
  managedMailMessage.headers,
  managedMailMessage.renderedBodyText,
  managedMailMessage.searchText,
]);
