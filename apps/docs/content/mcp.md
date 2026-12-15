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

## Trigger an assistant on new mail

Connect with mail access and `offline_access`. With a client that supports [MCP Events](https://developers.openai.com/plugins/build/mcp-events), ask it to monitor a mailbox for new mail. The client can discover `message.received` through `events/list` and subscribe with `arguments.mailboxId`, a verified webhook and `ttlMs: null` for ongoing delivery. A null `refreshBefore` means no renewal is needed. Omitting the lifetime gives a 30-day subscription.

Quieter sends only mailbox, message and thread IDs as event data. The assistant uses `mail.getThread` with a current OAuth token to read the mail. Delivery continues through token refreshes while the app keeps its offline access valid. Quieter stops delivery when the refresh token is revoked or the offline grant expires. Use `events/unsubscribe` to stop, or disconnect the app in Quieter to remove all its subscriptions. Delivery is best effort. Each subscription queues up to 100 events for up to 24 hours. Check `mail.listThreads` for missed messages after an interruption.

### Grok Bot

Grok Bot does not yet support MCP Events. This experimental integration requires custom headers alongside OAuth and still needs verification with a live connector.

Create a [Grok Bot routine with a webhook trigger](https://docs.grok.com/grok-bot/routine-triggers). In the Quieter connector's private headers, set `X-Quieter-Routine-Url` to the routine's HTTPS URL and `X-Quieter-Routine-Key` to its raw key. Keep OAuth enabled. URLs must be on `grok.com`, `x.ai` or their subdomains. Never put the key in chat.

Ask the assistant to call `quieter_mail_routine` with a `mailboxId` and the action `start`. Starting replaces the previous routine for that mailbox and app. Check the run history after the next message arrives. Use `status` to check registration and `lastFailureAt` for failed deliveries. Use `stop` to cancel. Removing the headers leaves the routine active. You can still check its status or stop it. Grok's routine filters and run limits apply.

## Receive mailbox updates

With OAuth and a client that supports [MCP subscriptions](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/subscriptions), call `resources/list` to find each mailbox's change URI. Pass the URIs you want to watch in `notifications.resourceSubscriptions` on a `subscriptions/listen` request.

Check the acknowledgement for the URIs Quieter accepted. If none were accepted, check access before retrying. Each `notifications/resources/updated` event identifies a mailbox without including message content. Refresh the inbox with `mail.listThreads` after acknowledgement and after each update.

The stream can stay open until the access token or its linked session expires. After you renew access or reconnect, subscribe again and refresh to catch up on missed changes.

## Connect with a key

Configure both headers through your client's secret store.

```http
Authorization: Bearer YOUR_KEY
Quieter-Version: 2026-10
```

- A [team API key](/authentication) can send directly with `send_email`. Save an `idempotencyKey` and reuse it with `transactional_get_send_status` if interrupted. Use `transactional_get_delivery` for delivery status and `transactional_list_suppressions` for blocked recipients.
- An [agent key](/agent-inboxes) limits `agent_inboxes_list` to its own inboxes. Sending requires **Allow sending**.
