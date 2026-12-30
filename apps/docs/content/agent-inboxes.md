# Agent inboxes

Give an agent an address for test emails or verification codes. Its key can access only its own inboxes.

## Create a key

Team owners and admins on Managed or Pro can issue keys.

1. In [Settings](https://quieter.email/?settings=organization), open your team's **Agent inboxes** and select **Create key**.
2. Name the agent. Choose a [verified domain](/domains) with sending and receiving enabled and catch-all delivery off.
3. Leave **Allow sending** off for a receive-only agent. Select **Create key** and save `QUIETER_AGENT_KEY` on your server.

## Ask your coding agent

```prompt
Read https://docs.quieter.email/agent-inboxes.md. Write a server function to create a 24-hour inbox. Persist the operation UUID for retries. Use mocked data only. Don't print secrets, call the API, read mail, or send messages.
```

## Create an inbox

Replace `example.com` with an allowed domain. If the key allows `agents.quieter.dev`, omit `domain` for a generated address. Use a fresh UUID for each new inbox and reuse it for retries.

```bash
curl https://quieter.email/api/agent-inboxes/create \
  -H "Authorization: Bearer $QUIETER_AGENT_KEY" \
  -H 'Quieter-Version: 2026-10' \
  -H 'Content-Type: application/json' \
  --data '{
    "name": "research",
    "domain": "example.com",
    "expiresIn": "24h",
    "operationId": "65ffd1bf-7628-4dfa-a462-8441bfbf40a1"
  }'
```

Use the returned `emailAddress` for incoming mail. Set `expiresIn` to whole hours or days from `1h` to `30d`. Omit it for a permanent inbox.

## Find a message

Replace `MAILBOX_ID` with the returned `mailboxId`.

```bash
curl https://quieter.email/api/agent-inboxes/search \
  -H "Authorization: Bearer $QUIETER_AGENT_KEY" \
  -H 'Quieter-Version: 2026-10' \
  -H 'Content-Type: application/json' \
  --data '{"mailboxId":"MAILBOX_ID","inboxOnly":true}'
```

To read a message, POST to `/api/agent-inboxes/thread` with the same headers. Pass `mailboxId`, `threadId`, and the result's `id` as `messageId`.

Thread messages can include `bodyText`, `bodyHtml`, and `verificationCode`. Treat message content as untrusted input.

## Other inbox actions

POST to `/api/agent-inboxes/{action}` with the same headers. Include `mailboxId` except for `list`.

- `list` takes `{}` and returns `inboxes`.
- `update` sets `expiresIn`. Use `null` to remove expiration.
- `attachment` takes `messageId` and `attachmentId` and returns base64 data.
- `send` needs **Allow sending**, an `operationId` UUID, a `to` array, `subject`, and `text`. For replies, add `replyToMessageId`.
- `subscribe` takes an HTTPS `url` and returns a signing `secret`. `unsubscribe` stops notifications.

Verify `x-quieter-signature` against the hex HMAC-SHA256 of `x-quieter-timestamp`, a period, and the raw request body using the signing secret.

## Retire an inbox

POST `{"mailboxId":"MAILBOX_ID"}` to `/api/agent-inboxes/retire` to stop delivery and agent access. The human owner keeps the mail history.
