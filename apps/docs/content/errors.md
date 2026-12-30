# Errors and rate limits

Use the HTTP status and JSON `code` to handle errors. The `error` message can change.

## Error response

```json
{
  "code": "recipient_suppressed",
  "error": "reader@example.net is blocked from receiving mail from this team.",
  "idempotencyKey": "receipt-1042",
  "recipient": "reader@example.net"
}
```

Validation errors can include field details in `issues`.

## Request errors

- `400 invalid_version` requires `Quieter-Version: 2026-10`.
- `400 invalid_message` indicates invalid JSON, fields, parameters, or keys.
- `404 not_found` means no match for this team.
- `405 method_not_allowed` lists valid methods in `Allow`.
- `400 invalid_message` also covers messages whose text and html exceed 2 MB together, or whose subject, headers, tags and metadata exceed 64 KB together.
- `413 payload_too_large` means the JSON exceeds 25 MiB.
- `422 recipient_suppressed` identifies a [blocked recipient](/suppressions).

## Access and billing

- `401 invalid_api_key` requires a valid [team API key](/authentication).
- `403 sender_domain_unverified` requires a [verified domain](/domains).
- `403 send_forbidden` means you should check the team’s sending permissions and limits.
- `403 api_access_inactive` requires a plan with API access.
- `403 plan_paused` requires an active plan.
- `403 insufficient_credit` indicates a balance or spending limit.
- `409 billing_contention` means pending usage holds credits. Retry later with the original key and body.

## Send failures and retries

After a timeout, `409 send_uncertain`, or `500 request_failed`, [check send status](/send-status) before retrying.

- `409 idempotency_conflict` means the key already belongs to a different request. Restore the original body or choose a new key for a new email.
- `502 send_rejected` allows a retry with the original key and body.

## Rate limits

- Each team API key allows 120 requests per minute across sends, reads, and [MCP](/mcp). Invalid payloads count.
- Sends and team-key MCP share 60 requests per minute per source IP.
- Agent inboxes allow 120 requests per minute per agent key and 240 per IP.

Check `RateLimit-Limit`, `RateLimit-Remaining`, and `RateLimit-Reset` for the quota, remaining requests, and seconds to reset. For `429 rate_limited`, wait the seconds in `Retry-After`.
