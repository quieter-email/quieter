# Connect an MCP client

Add `https://quieter.email/api/mcp` as a Streamable HTTP server in your Model Context Protocol client.

## Connect with OAuth

For Codex, run these commands.

```bash
codex mcp add quieter --url https://quieter.email/api/mcp
codex mcp login quieter
```

Sign in and approve only the mailboxes and permissions you need. Revoke access under [Settings](https://quieter.email/settings), **Account**, **Connected apps**.

## Ask your agent

```prompt
Use quieter_find_actions to look up mail.listThreads. Show me its inputs and how to filter by mailbox. Don't read mail, change anything, or reveal credentials.
```

## List mailboxes

After OAuth approval, ask your client to call `quieter_read` with this input. Use a returned `mailboxId` with `mail.listThreads`.

```json
{ "action": "mail.listMailboxes", "input": {} }
```

## Connect with a key

Configure both headers through your client's secret store.

```http
Authorization: Bearer YOUR_KEY
Quieter-Version: 2026-10
```

- A [team API key](/authentication) can send directly with `send_email`. Save an `idempotencyKey` and reuse it with `transactional_get_send_status` if interrupted. Use `transactional_get_delivery` for delivery status and `transactional_list_suppressions` for blocked recipients.
- An [agent key](/agent-inboxes) limits `agent_inboxes_list` to its own inboxes. Sending requires **Allow sending**.
