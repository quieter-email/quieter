# Authentication

Use a team API key for transactional email. It can’t read inboxes. For mailbox access, use an [agent key](/agent-inboxes) or [OAuth](/mcp).

## Create a key

Team owners and admins on Managed or Pro can create keys.

1. In the [Console](https://quieter.email/console), select your team and open **API keys**.
2. Select **Create**, name the key, choose an expiration, and select **Create**.
3. Save the key as `QUIETER_API_KEY` in your server's secret store. Quieter shows it once.

## Check access

Send `Quieter-Version: 2026-10` with every API key request. Quieter echoes the supported version. This check reads [blocked recipients](/suppressions) and prints only the HTTP status.

```bash
curl -sS -o /dev/null -w '%{http_code}\n' \
  'https://quieter.email/api/suppressions?limit=1' \
  -H "Authorization: Bearer $QUIETER_API_KEY" \
  -H 'Quieter-Version: 2026-10'
```

HTTP 200 confirms access. For 401, check the key. For 400, check the [version header](/errors).

## Rotate a key

Create a second key, update your server, and verify access. Select **Remove key** for the old key. Revoke leaked keys immediately.
