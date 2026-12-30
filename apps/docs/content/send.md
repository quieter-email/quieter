# Send an email

`POST /api/send` sends one email from a [verified domain](/domains).

## Request

Set `QUIETER_API_KEY` to your [team API key](/authentication). Replace both addresses and choose a unique `Idempotency-Key` for each new email.

```bash
curl https://quieter.email/api/send \
  -H "Authorization: Bearer $QUIETER_API_KEY" \
  -H "Quieter-Version: 2026-10" \
  -H "Idempotency-Key: receipt-1042" \
  -H "Content-Type: application/json" \
  -d '{
    "from": "River Books <orders@example.com>",
    "to": "reader@example.net",
    "subject": "Receipt for order 1042",
    "text": "We received your payment for order 1042.",
    "metadata": { "orderId": "1042" }
  }'
```

## Required fields

- `from` accepts one address with an optional display name.
- `to` accepts one address or an array of addresses.
- `subject` requires a nonempty string.
- `text` is required even when you send `html`.

## Optional fields

- `cc`, `bcc`, and `replyTo` accept the same format as `to`.
- `html` adds an HTML body.
- `openTracking: false` disables the tracking image for one HTML email if the team allows **Per-message control**. Otherwise the team setting applies.
- `metadata` appears in [delivery status](/messages). Include up to 16 keys of 1 to 64 characters. Values can be strings up to 512 characters, numbers, booleans, or `null`.
- `tags` accepts an array of string `name` and `value` pairs. Names and values can use up to 256 ASCII letters, numbers, underscores and dashes. Quieter reserves `quieter_send_id`.

## Attachments

Include up to 100 files with a `filename` and base64 `content`. The entire JSON body must fit in 25 MiB.

```json
{
  "attachments": [
    {
      "filename": "receipt.txt",
      "contentType": "text/plain",
      "content": "UGFpZAo="
    }
  ]
}
```

For inline images, set `disposition` to `inline`. For example, reference `contentId: "logo"` as `cid:logo` in `html`.

## Custom headers

`headers` accepts an object with string values or an array of `name` and `value` pairs. Quieter rejects line breaks and reserved headers such as `From` and `Subject`.

For one-time code autofill, use either `otpToken` or one `OTP-Token` header.

```json
{
  "otpToken": { "code": "042719", "origin": "https://example.com" }
}
```

## Idempotency

Save the `Idempotency-Key` before sending. Use 1 to 255 characters. The optional body field `idempotencyKey` must match. If you omit both, quieter generates a key you may never receive after a timeout.

After a timeout, [check send status](/send-status). Retry with the original key and unchanged body.

## Response

HTTP 201 confirms acceptance. A repeat returns HTTP 200 with the original `messageId` and `idempotent: true`.

```json
{
  "sent": true,
  "idempotencyKey": "receipt-1042",
  "idempotent": false,
  "messageId": "msg_1042"
}
```

If `messageId` is missing or null, [check send status](/send-status) with the original key. A [blocked recipient](/suppressions) stops the entire send with HTTP 422.
