-- quieter:no-transaction
CREATE INDEX CONCURRENTLY "agent_webhook_credential_idx" ON "agentWebhook" ("credentialId");