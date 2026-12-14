# TypeScript SDK

Send transactional mail from your server with [quieter](https://www.npmjs.com/package/quieter).

## Install the SDK

```bash
npm install quieter
```

Store a [team API key](/authentication) as `QUIETER_API_KEY` on your server.

## Ask your coding agent

```prompt
Read https://docs.quieter.email/sdk.md and https://docs.quieter.email/send-status.md. Add a server-side receipt sender. Use QUIETER_API_KEY without printing it. Derive the idempotency key from the order ID and reuse it for retries. Mock the API call. Don't send mail or access live data.
```

## Send a receipt

Use a [verified sender](/domains), your own inbox, and a unique order ID. Running this example sends real mail.

```ts
import { Quieter } from "quieter";

const apiKey = process.env.QUIETER_API_KEY;
if (!apiKey) throw new Error("Set QUIETER_API_KEY before sending.");
const quieter = new Quieter({ apiKey });

const orderId = "1042";
const key = `receipt-${orderId}`;
const receipt = await quieter.send(
  {
    from: "River Books <orders@example.com>",
    to: "reader@example.net",
    subject: `Receipt for order ${orderId}`,
    text: `We received your payment for order ${orderId}.`,
    metadata: { orderId },
  },
  { idempotencyKey: key }
);

if (receipt.messageId) {
  console.log(receipt.messageId);
}
```

For React Email, import `Quieter` from `quieter/react` and pass your email component as `react`.

## Recover a send

Use `quieter.getMessage(receipt.messageId)` to [check delivery](/messages).

Catch `QuieterTransportError` when the send response is lost. Call `await quieter.getSendStatus(error.idempotencyKey)` and [check the result](/send-status) before retrying.

Check `QuieterApiError.code` for [API errors](/errors). For HTTP 429, respect `retryAfterSeconds` when present.
