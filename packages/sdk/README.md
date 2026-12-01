# quieter

TypeScript SDK for the Quieter transactional mail API. Use version 0.0.3 or later with the current API. The client defaults to `https://quieter.email`. Set `baseUrl` explicitly for development, staging, or a gateway. A path prefix in `baseUrl` is preserved.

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

## Recover a send

For automation, persist a unique idempotency key before the first attempt. Send the same payload and key whenever you retry. If you omit the key, the SDK creates one before dispatch. The result, HTTP errors, and transport errors expose that key for recovery.

After a timeout, connection failure, or `send_uncertain` error, call `getSendStatus(key)`.

- `accepted` includes the message ID for `getMessage`. Recipients can be `queued` while delivery feedback is pending.
- `pending` and `unknown` can still become accepted. Keep the same key and poll with backoff.
- `rejected` means the submission failed definitively. You can retry the same payload with the same key.

A newly accepted send returns HTTP 201. An accepted receipt replay returns HTTP 200 with `idempotent: true`. A changed payload returns `idempotency_conflict`. Completed, prepared, and rejected operations are generally retained for seven days from the last update. A missing operation after the retention window leaves the earlier outcome uncertain. Retrying after that window can send and charge again.

## Errors and limits

`QuieterApiError` exposes the HTTP status, server reason code, response body, headers, and `retryAfterSeconds` when supplied. A suppressed send includes the attempted address in `recipient`. Use `listSuppressionsPage` with that exact address or pass a returned `nextCursor` as `cursor`. `listSuppressions` returns the first page as an array.

Every request sends `Quieter-Version: 2026-10`. A key admits up to 120 requests in a one-minute window shared by sends, reads, and team-key MCP. Sends and team-key MCP also share a 60-request source-address limit. For HTTP 429, wait for `retryAfterSeconds` before retrying.

## React Email

Install `react` and `@react-email/render`, then import `Quieter` from `quieter/react` to pass a React Email component to `send`. The core `quieter` entry point supports text and HTML without React.

```tsx
import { Quieter } from "quieter/react";

const quieter = new Quieter({ apiKey: process.env.QUIETER_API_KEY! });

await quieter.send({
  from: "Demo <demo@quieter.email>",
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
