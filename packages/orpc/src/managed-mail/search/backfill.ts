import { db } from "@quieter/database/client";
import { mailbox, managedMailMessage } from "@quieter/database/schema";
import { createRenderedMailBodyText } from "@quieter/mail/capture";
import { and, eq, gt, isNull, ne } from "drizzle-orm";

import { createManagedMessageSearchText } from "./normalization";

const batchSize = 16;

export const backfillManagedSearchProjection = async (
  cursor: string | null
): Promise<string | null> =>
  await db.transaction(async (tx) => {
    const rows = await tx
      .select({
        bodyHtml: managedMailMessage.bodyHtml,
        bodyText: managedMailMessage.bodyText,
        direction: managedMailMessage.direction,
        id: managedMailMessage.id,
        mailboxId: managedMailMessage.mailboxId,
        mailboxState: managedMailMessage.mailboxState,
        snippet: managedMailMessage.snippet,
        subject: managedMailMessage.subject,
      })
      .from(managedMailMessage)
      .innerJoin(
        mailbox,
        and(
          eq(mailbox.id, managedMailMessage.mailboxId),
          eq(mailbox.provider, "managed")
        )
      )
      .where(
        and(
          isNull(managedMailMessage.renderedBodyText),
          ne(managedMailMessage.bodyHtml, ""),
          cursor === null ? undefined : gt(managedMailMessage.id, cursor)
        )
      )
      .orderBy(managedMailMessage.id)
      .limit(batchSize)
      .for("no key update", { of: managedMailMessage });

    for (const row of rows) {
      const renderedBodyText = createRenderedMailBodyText(row.bodyHtml ?? "");
      const searchText = createManagedMessageSearchText({
        bodyText: row.bodyText,
        renderedBodyText,
        // The sent-message preview can contain script and style text.
        snippet:
          row.direction === "inbound" || row.mailboxState === "draft"
            ? row.snippet
            : null,
        subject: row.subject,
      });
      await tx
        .update(managedMailMessage)
        .set({ renderedBodyText, searchText })
        .where(
          and(
            eq(managedMailMessage.mailboxId, row.mailboxId),
            eq(managedMailMessage.id, row.id)
          )
        );
    }

    return rows.length === batchSize ? (rows.at(-1)?.id ?? null) : null;
  });
