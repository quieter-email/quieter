# Delivery status

`GET /api/messages/{messageId}` shows what happened to each recipient.

## Request

Use your [team API key](/authentication). Set `MESSAGE_ID` to the `messageId` from the [send receipt](/send) or [send status](/send-status).

```bash
curl "https://quieter.email/api/messages/$MESSAGE_ID" \
  -H "Authorization: Bearer $QUIETER_API_KEY" \
  -H "Quieter-Version: 2026-10"
```

## Response

Poll this endpoint for updates when `deliveryTrackingAvailable` is true. HTTP 404 means your team has no matching message.

```json
{
  "messageId": "msg_1042",
  "deliveryTrackingAvailable": true,
  "metadata": { "orderId": "1042" },
  "recipients": [
    {
      "recipient": "reader@example.net",
      "status": "queued",
      "lastEventAt": "2026-10-12T10:30:00.000Z"
    }
  ],
  "events": [],
  "openTracking": null
}
```

## Recipient states

- `queued` awaits delivery feedback.
- `sent` is on its way.
- `delayed` indicates a temporary problem.
- `delivered` means the receiving server accepted the email.
- `bounced` means delivery failed.
- `rejected` means the delivery service declined the email.
- `complained` indicates a spam report.

## Events and opens

`events` lists the newest changes first, including `opened` and `unsubscribed`. For a bounce, inspect `reason`, `diagnosticCode`, and `providerStatus` when present.

`openTracking` is `null` until the tracking image loads. It then reports `firstLoadedAt`, `lastLoadedAt`, and `reportedLoadCount`. Automatic image loads can count as opens.
