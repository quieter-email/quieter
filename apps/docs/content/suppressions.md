# Blocked recipients

`GET /api/suppressions` lists your team's active blocks, newest first.

## Request

Use a [team API key](/authentication). For [HTTP 422](/errors), look up the error's `recipient`.

```bash
curl --get https://quieter.email/api/suppressions \
  -H "Authorization: Bearer $QUIETER_API_KEY" \
  -H "Quieter-Version: 2026-10" \
  --data-urlencode "recipient=reader@example.net"
```

## Query parameters

All parameters are optional.

- `recipient` matches one exact, URL-encoded address up to 320 characters.
- `limit` accepts 1 to 500 results per page. The default is 100.
- `cursor` continues a previous page.

## Response

An empty `data` array means no matching blocks.

```json
{
  "data": [
    {
      "recipient": "reader@example.net",
      "reason": "bounce",
      "createdAt": "2026-10-12T10:31:00.000Z",
      "sourceProviderMessageId": "msg_1042"
    }
  ]
}
```

`reason` is `bounce`, `complaint`, `manual`, or `unsubscribe`. `sourceProviderMessageId` identifies the [original email](/messages) when available. Otherwise, it is `null`.

To remove a block, open **Blocked recipients** in the [Console](https://quieter.email/console) and select **Unblock**.

## Pagination

Pass `nextCursor` as `cursor` with the same filters until the response omits it. The [SDK](/sdk) exposes this value through `listSuppressionsPage`.

```ts
let cursor: string | undefined;
do {
  const page = await quieter.listSuppressionsPage({ cursor, limit: 100 });
  console.log(page.data.length);
  cursor = page.nextCursor;
} while (cursor);
```
