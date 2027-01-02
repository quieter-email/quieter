# quieter

TypeScript SDK for Quieter transactional mail and agent inboxes. Omitting `baseUrl` selects `https://quieter.email`. A path prefix in `baseUrl` is preserved. Supply the final endpoint directly because requests reject redirects.

## Self-hosted transactional mail

For managed or business deployments, set `QUIETER_API_ORIGIN` in your server environment to the HTTPS origin of `SELF_HOST_API_DOMAIN`, such as `https://api.example.org`. Check `/openapi.json` there and create a team key in that installation's Console. Keep the key on your server. The SDK adds the API paths.

```ts
import { Quieter } from "quieter";

const baseUrl = process.env.QUIETER_API_ORIGIN;
if (!baseUrl) throw new Error("Missing QUIETER_API_ORIGIN");
const quieter = new Quieter({ apiKey: process.env.QUIETER_API_KEY!, baseUrl });
const page = await quieter.listSuppressionsPage({ limit: 1 });
```

Use the same `baseUrl` for `quieter/react`. A missing or blank value passed explicitly to this version throws before the first request. The self-host profiles exclude agent inboxes and MCP. Gmail-only installations have no transactional API.

## Send an email

```ts
import { Quieter } from "quieter";

const quieter = new Quieter({
  apiKey: process.env.QUIETER_API_KEY!,
});
const sent = await quieter.send(
  {
    from: "Demo <demo@example.com>",
    to: "to@example.net",
    subject: "Your receipt",
    text: "Thanks for your order.",
    metadata: { order: "123" },
  },
  { idempotencyKey: "receipt-123" }
);

if (sent.messageId) {
  const delivery = await quieter.getMessage(sent.messageId);
  console.log(delivery.recipients);
}

const blocked = await quieter.listSuppressionsPage({
  recipient: "to@example.net",
});
```

## Give an agent an inbox

Create an agent key in your team settings. Keep the key on your server and use it with a separate client. An agent key can only access the inboxes created for that agent. Your admin must grant sending and access to each custom domain.

```ts
import { Quieter } from "quieter";

const agent = new Quieter({ apiKey: process.env.QUIETER_AGENT_KEY! });
const inbox = await agent.inboxes.create({
  name: "research",
  expiresIn: "24h",
});

const message = await inbox.waitForMessage({ timeout: "5m" });
const file = message.attachments[0];
if (file) {
  const attachment = await agent.inboxes.attachment({
    mailboxId: inbox.mailboxId,
    messageId: message.id,
    attachmentId: file.attachmentId,
  });
  // Decode attachment.base64 only after checking its type and size.
}
```

Use `inbox.emailAddress` to receive mail. By default, Quieter generates a unique address like `research-27c32af80e61@agents.quieter.dev`. Add `domain: "example.com"` to request `research@example.com` on an authorized domain. If that address is taken, choose another name.

Omit `expiresIn` for a permanent inbox. For a temporary inbox, use whole hours or days from `1h` to `30d`. Call `agent.inboxes.update({ mailboxId, expiresIn: "7d" })` to extend its life or pass `expiresIn: null` to keep it. Use `agent.inboxes.retire({ mailboxId })` on an active inbox to stop delivery and agent access. An expired inbox already has both disabled. Retiring an expired or previously retired inbox returns HTTP 404. The human owner keeps the mail history. Custom addresses stay reserved for the current domain claim even after mailbox deletion. This prevents a different agent or a catch-all inbox from receiving future account recovery messages.

### Read mail and reply

Use `agent.inboxes.list()` to retrieve your inboxes. Call `agent.inboxes.search({ mailboxId, query })` to find conversations, including sent and archived mail. Add `inboxOnly: true` to search the current inbox. Pass `nextPageToken` as `pageToken` with the same search options for another page. Use `agent.inboxes.thread({ mailboxId, threadId })` for message bodies, attachment details and the latest unexpired verification code.

Agents cannot access drafts, spam or trash. Attachment downloads support files up to 4 MiB when the entire original email, including encoded attachments, fits within 8 MiB. Larger downloads return HTTP 413.

Thread pages are oldest first. Pass the returned `nextPageToken` as `pageToken` until it is absent. To fetch one search result directly, use `agent.inboxes.thread({ mailboxId, threadId, messageId })`. Each page holds up to 15 messages with up to 2 MiB of text and HTML bodies combined. If a single body exceeds that limit, the page contains just that message, with `bodyOmitted: true` and its attachment metadata. An authorized person can open the original in Quieter.

`waitForMessage` polls the inbox and returns a matching message with the same body limit. Existing mail can match. To wait for new mail, set `after` to the last message’s `receivedAt` timestamp. For a fresh inbox, use `inbox.createdAt`. Both come from Quieter, so a fast local clock won’t skip replies. Quieter filters by the time it received each message, so a delayed reply can still match even if its sender dated it earlier. To use the same cutoff with `search`, pass `receivedAfter: after.toISOString()`.

```ts
const { mailboxId } = inbox;
const after = new Date(message.receivedAt ?? inbox.createdAt);
await agent.inboxes.send({
  mailboxId,
  to: ["venue@example.com"],
  subject: "Availability",
  text: "Is the hall available on May 12?",
});

const reply = await agent.inboxes.waitForMessage({
  mailboxId,
  after,
  query: "from:venue@example.com",
  timeout: "5m",
});

await agent.inboxes.send({
  mailboxId,
  to: ["venue@example.com"],
  replyToMessageId: reply.id,
  subject: "Re: Availability",
  text: "Thank you for the information.",
});
```

Pass a `signal` to cancel the wait. Cancellation needs `AbortSignal.any` (Node.js 20.3 or later). The default timeout is one minute. Use whole seconds or minutes up to 24 hours. A timeout raises `TimeoutError`. Polling honors HTTP 429 responses and counts against your agent's request limit.

A send that would exceed the team’s rolling 24-hour limit returns HTTP 429 with code `agent_send_limit`. Wait at least `error.retryAfterSeconds` before retrying. Other agents share this budget, so a retry can still reach the limit.

Before creating an inbox or sending mail, save a UUID as `operationId` for the job. The SDK generates one if omitted. A successful response includes `operationId`. On an HTTP or transport error, read `error.idempotencyKey` and retry with that same `operationId` and unchanged input. The SDK never retries writes automatically. Retry sends only within seven days of the first attempt. After that, the receipt can expire and another attempt can send and charge again.

### Subscribe to incoming mail

Call `agent.inboxes.subscribe({ mailboxId, url })` with a public HTTPS endpoint on port 443. Save the returned `secret` securely. Subscribing again replaces the endpoint, rotates the secret and discards pending deliveries. Call `agent.inboxes.unsubscribe({ mailboxId })` to stop notifications.

For each POST, reject timestamps more than five minutes from the current time. Compute HMAC-SHA256 with the UTF-8 secret over the exact `X-Quieter-Timestamp` value, a period and the raw body bytes. Compare the lowercase hex digest with `X-Quieter-Signature` in constant time before parsing the JSON. The timestamp is in Unix seconds.

A `message.received` event contains `id`, `mailboxId`, `messageId` and `threadId`. Deduplicate events by `id`. Return a 2xx response after recording the event. Use `agent.inboxes.thread` to retrieve the message.

Notifications are best effort. A subscription holds up to 100 pending events. While the queue is full, new notifications are skipped. Subsequent signed events include `skippedEvents`, the total skipped for this subscription. Treat a missing count as zero. Store the highest count seen per subscription, since retries can arrive out of order. Reconcile periodically even without a signal, since delivery can also fail completely.

When the count increases or after an outage, page through `search` with `receivedAfter` slightly before the last processed receipt time. Search returns one summary per conversation. Fetch every page of each matching `thread`, process all its inbound messages and deduplicate by message ID. Advance the checkpoint only after processing all pages. Return HTTP 410 to unsubscribe.

## Recover a transactional send

For automation, persist a unique idempotency key before the first attempt. Send the same payload and key whenever you retry. If you omit the key, the SDK creates one before dispatch. The result, HTTP errors, and transport errors expose that key for recovery.

After a timeout, connection failure, or `send_uncertain` error, call `getSendStatus(key)`.

- `accepted` includes the message ID for `getMessage`. Recipients can be `queued` while delivery feedback is pending.
- `pending` and `unknown` can still become accepted. Keep the same key and poll with backoff.
- `rejected` means the submission failed definitively. You can retry the same payload with the same key.

A newly accepted send returns HTTP 201. An accepted receipt replay returns HTTP 200 with `idempotent: true`. A changed payload returns `idempotency_conflict`. Completed, prepared, and rejected operations are generally retained for seven days from the last update. A missing operation after the retention window leaves the earlier outcome uncertain. Retrying after that window can send and charge again.

## Errors and limits

`QuieterApiError` exposes the HTTP status, server reason code, response body, headers, and `retryAfterSeconds` when supplied. A suppressed send includes the attempted address in `recipient`. Use `listSuppressionsPage` with that exact address or pass a returned `nextCursor` as `cursor`. `listSuppressions` returns the first page as an array.

Every request sends `Quieter-Version: 2026-10`. A transactional key admits up to 120 requests in a one-minute window shared by sends, reads, and team-key MCP. Sends and team-key MCP also share a 60-request source-address limit. For HTTP 429, wait for `retryAfterSeconds` before retrying.

## React Email

Install `react` and `@react-email/render`, then import `Quieter` from `quieter/react` to pass a React Email component to `send`. The core `quieter` entry point supports text and HTML without React.

```tsx
import { Quieter } from "quieter/react";

const quieter = new Quieter({ apiKey: process.env.QUIETER_API_KEY! });

await quieter.send({
  from: "Demo <demo@example.com>",
  to: ["to@example.com"],
  subject: "Welcome",
  text: "Welcome, Ada.",
  react: <WelcomeEmail name="Ada" />,
});
```

Version 0.0.3 moves React input to `quieter/react`. Existing React callers need to change that import. API credentials and the fetch implementation are private, and internal attachment-normalization helpers are no longer exported. `openTracking` is supported by the shared send contract.

## Unsubscribe by topic

Set `List-ID` to a stable identifier for the topic and `List-Unsubscribe` to your own URL in angle brackets. Send a separate message to each recipient so the URL can identify their subscription to that topic. Your endpoint handles the opt-out.

```ts
await quieter.send({
  from: "Updates <updates@example.com>",
  to: "person@example.net",
  subject: "Product updates",
  text: "Here's what's new.",
  headers: {
    "List-ID": "<product-updates.example.com>",
    "List-Unsubscribe":
      "<https://example.com/unsubscribe/product-updates/signed-token>",
  },
});
```

For one-click unsubscribe, also send `"List-Unsubscribe-Post": "List-Unsubscribe=One-Click"` when your HTTPS endpoint handles the one-click POST. The receiving client checks that DKIM covers both unsubscribe headers. See [RFC 8058](https://www.rfc-editor.org/rfc/rfc8058.html#section-3).

## Verification codes

Send an [experimental OTP-Token header](https://mikewest.github.io/otp-token/draft-goto-otp-token.html) with a verification email. Use the canonical origin of your site without a trailing slash. The React client accepts the same option.

```ts
await quieter.send({
  from: "Example <login@example.com>",
  to: "person@example.com",
  subject: "Your verification code",
  text: "Your verification code is 123456",
  otpToken: { code: "123456", origin: "https://example.com" },
});
```
