-- quieter:no-transaction
CREATE INDEX CONCURRENTLY "mailbox_agent_run_action_created_idx" ON "mailboxAgentRun" ("mailboxId","actorUserId","actionId","createdAt");
