import { managedMailMessage } from "@quieter/database/schema";
import { sql } from "drizzle-orm";

/** What the text of a message takes up in the database, after compression. */
export const storedTextBytes = sql<number>`(${sql.join(
  [
    managedMailMessage.bodyHtml,
    managedMailMessage.bodyText,
    managedMailMessage.headers,
    managedMailMessage.renderedBodyText,
    managedMailMessage.searchText,
  ].map((column) => sql`coalesce(pg_column_size(${column}), 0)`),
  sql` + `
)})`;
