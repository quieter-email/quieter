# Send status

`GET /api/send-status` checks whether quieter accepted an email after a timeout or lost response.

## Request

Use your [team API key](/authentication) and the original `Idempotency-Key` from the [send](/send).

```bash
curl https://quieter.email/api/send-status \
  -H "Authorization: Bearer $QUIETER_API_KEY" \
  -H "Quieter-Version: 2026-10" \
  -H "Idempotency-Key: receipt-1042"
```

## Response

```json
{
  "status": "accepted",
  "messageId": "msg_1042"
}
```

- `accepted` includes a `messageId` for [delivery status](/messages).
- `pending` means the send is in progress.
- `unknown` means the outcome is uncertain.
- `rejected` allows a retry with the same key and body.

For `pending` or `unknown`, check again after 1, 2, then 4 seconds. If still unresolved, stop automatic retries and check **Emails** in the [Console](https://quieter.email/console). A new key risks sending twice.

## Receipt retention

Check status within seven days. HTTP 404 means there’s no matching record. Once a record expires, retrying can send and charge again.
