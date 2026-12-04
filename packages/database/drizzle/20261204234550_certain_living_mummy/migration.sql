-- quieter:no-transaction
CREATE INDEX CONCURRENTLY "semantic_index_request_mailbox_kind_idx" ON "semanticIndexRequest" ("mailboxId","kind");
