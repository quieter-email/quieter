import { db } from "@quieter/database/client";
import { mailbox, personalGmailOwnership } from "@quieter/database/schema";
import type { PersistedMailboxProvider } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { and, eq, exists, notExists } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

export type MailboxAutomationScope = {
  mailboxId?: string;
  provider?: PersistedMailboxProvider;
};

export const mailboxAutomationFilter = (
  mailboxId: AnyPgColumn,
  scope: MailboxAutomationScope
) =>
  and(
    scope.mailboxId === undefined ? undefined : eq(mailboxId, scope.mailboxId),
    // Only the mailbox executor can supply a pinned build to controlled Gmail work.
    scope.mailboxId === undefined &&
      scope.provider !== "managed" &&
      serverEnv.QUIETER_DEPLOYMENT_ENV === "production"
      ? notExists(
          db
            .select({ id: personalGmailOwnership.mailboxId })
            .from(personalGmailOwnership)
            .where(eq(personalGmailOwnership.mailboxId, mailboxId))
        )
      : undefined,
    scope.provider === undefined
      ? undefined
      : exists(
          db
            .select({ id: mailbox.id })
            .from(mailbox)
            .where(
              and(
                eq(mailbox.id, mailboxId),
                eq(mailbox.provider, scope.provider)
              )
            )
        )
  );
