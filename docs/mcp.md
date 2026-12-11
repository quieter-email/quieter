# Connect an MCP client

Add `https://quieter.email/api/mcp` as a remote Streamable HTTP server in your MCP client. Select OAuth and sign in to Quieter when the client opens your browser. Review the app name, callback destination, and access before connecting. You can disconnect the client under **Settings → Account → Connected apps**.

For Codex, use:

```bash
codex mcp add quieter --url https://quieter.email/api/mcp
codex mcp login quieter
```

Quieter uses resource-bound OAuth tokens, PKCE, and dynamic client registration. The connected client acts with your current Quieter access. Gmail stays private to its owner, and managed mailboxes use the same grants as the web app. Team settings and transactional sending require the relevant team permissions.

New connections start with full access to the requested features and all current and future mailboxes. Use **All mailboxes** or search the mailbox picker to change the selection. You can turn off sending and deleting mail, plus account management and billing details for apps that request broader access. Team-wide transactional tools require access to all current and future mailboxes. Reconnect from the same app to edit its saved selection. Confirming updates the access used by its existing tokens.

## Find and run actions

Call `quieter_find_actions` to list domains. Pass a domain or a query to narrow the list. Pass an exact name in `action` to get its input schema and tool, or pass up to 10 names in `actions` to look them up together. The batch groups names outside the current client grant with unknown names in `unavailable`. Use `mail.listMailboxes` to get the `mailboxId` for mail actions. Search with `mail.listThreads` and open full message bodies with `mail.getThread`. Share the `webUrl` from a mail result when you want the user to open it in Quieter.

The resource `quieter://guide/workflows` and prompt `quieter-workflows` provide agent guidance for links, drafts, and approvals. Clients that only support tools can get the same guide from `quieter_find_actions`.

For normal or important emails to other people, preview the recipients, subject, message, and any attachments, then repeat the call with the returned approval token once the user confirms. Casual or implicit go-aheads count as approval. Use `send_without_review` when the user asks you to send right away, including after edits, or for test emails and messages that do not reach another person.

Small deletions the user requested can proceed directly with `explicit` authorization. Ambiguous targets, deletions with ten or more messages, collection-level deletions, and mail-forwarding rules require confirmation. Quieter binds each approval token to the client, account, and action payload.

Provider linking, passkeys, payment, and account security actions that require browser interaction return a link for the user to open. Create and rotate team keys from the team settings link so disconnecting an OAuth client ends its delegated access. Regular product actions run through MCP with the account's existing permissions.

## Connect a transactional automation

For an existing automation, configure the same endpoint with `Authorization: Bearer YOUR_API_KEY` and `Quieter-Version: 2026-10`. Team keys support `send_email`, `transactional_get_delivery`, `transactional_get_send_status`, and `transactional_list_suppressions`. Save an idempotency key before calling `send_email` and reuse that key and payload on retry. For an uncertain result, call `transactional_get_send_status` with the same key. Suppression reads accept an exact recipient or a page cursor. The team API key authorizes direct transactional automation. Interactive agents should use OAuth so Quieter can return message previews.

## Verify locally

Start Quieter with the normal local development setup and apply migrations to a disposable development database. Use the local web origin with `/api/mcp` for the MCP URL and set `BETTER_AUTH_URL` to the matching origin. The server uses its existing `BETTER_AUTH_SECRET` to sign the authorization request and action previews. Check that an unauthenticated call returns a browser sign-in challenge. After signing in and granting access, open a test mailbox, request a send preview, and disconnect the client in Account Settings. A subsequent request with the old access token should return HTTP 401.

For deployment, apply the additive OAuth migration through the protected migration workflow before starting the updated Worker.
