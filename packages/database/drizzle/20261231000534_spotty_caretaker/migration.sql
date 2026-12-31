-- quieter:no-transaction
CREATE INDEX CONCURRENTLY "managed_mail_message_discarded_idx" ON "managedMailMessage" ("discardedAt","id") WHERE "discardedAt" is not null;