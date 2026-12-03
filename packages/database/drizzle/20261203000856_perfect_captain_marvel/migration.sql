-- quieter:no-transaction
CREATE INDEX CONCURRENTLY "chat_message_connector_parts_idx" ON "chatMessage" USING gin ("parts" jsonb_path_ops) WHERE "role" = 'assistant' AND ("parts" @> '[{"type":"tool-connector_write"}]'::jsonb OR "parts" @> '[{"type":"tool-linear_write"}]'::jsonb);
