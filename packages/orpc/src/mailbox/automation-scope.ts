import { db } from "@quieter/database/client";
import {
  gmailCredential,
  mailbox,
  personalGmailOwnership,
} from "@quieter/database/schema";
import type { PersistedMailboxProvider } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { and, eq, exists, isNotNull, ne, notExists, or } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

export type MailboxAutomationScope = {
  mailboxId?: string;
  provider?: PersistedMailboxProvider;
};

export const productionOwnedMailboxFilter = (mailboxId: AnyPgColumn) =>
  serverEnv.QUIETER_DEPLOYMENT_ENV === "production"
    ? notExists(
        db
          .select({ id: personalGmailOwnership.mailboxId })
          .from(personalGmailOwnership)
          .where(
            and(
              eq(personalGmailOwnership.mailboxId, mailboxId),
              or(
                ne(personalGmailOwnership.owner, "production"),
                isNotNull(personalGmailOwnership.target)
              )
            )
          )
      )
    : undefined;

const outsidePersonalGmail = (mailboxId: AnyPgColumn) => {
  const subject = serverEnv.QUIETER_PERSONAL_GMAIL_SUBJECT?.trim();
  return and(
    // Eligibility precedes the first ownership row. Keep that first switch out of global claims.
    subject
      ? notExists(
          db
            .select({ id: gmailCredential.mailboxId })
            .from(gmailCredential)
            .where(
              and(
                eq(gmailCredential.mailboxId, mailboxId),
                eq(gmailCredential.googleSubject, subject)
              )
            )
        )
      : undefined,
    productionOwnedMailboxFilter(mailboxId)
  );
};

export const mailboxAutomationFilter = (
  mailboxId: AnyPgColumn,
  scope: MailboxAutomationScope
) =>
  and(
    scope.mailboxId === undefined ? undefined : eq(mailboxId, scope.mailboxId),
    scope.mailboxId === undefined &&
      scope.provider !== "managed" &&
      serverEnv.QUIETER_DEPLOYMENT_ENV === "production"
      ? outsidePersonalGmail(mailboxId)
      : undefined,
    scope.provider !== undefined && mailboxId === mailbox.id
      ? eq(mailbox.provider, scope.provider)
      : undefined,
    scope.provider !== undefined && mailboxId !== mailbox.id
      ? exists(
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
      : undefined
  );
