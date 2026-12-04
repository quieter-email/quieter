# Account reads in the Quieter API

The existing Quieter API includes account reads under `/api/account/`. Use `GET /openapi.json` for the full API contract, including transactional sending. Requests to account operations use `Quieter-Version: 2026-10` and a JSON POST body. Keeping search queries in the body keeps them out of request URLs.

Account reads use the current signed-in Quieter session and its existing resource grants. First-party callers should use their same-origin session. For an external agent acting on your behalf, connect to the existing [OAuth MCP endpoint](mcp.md). An organization API key grants transactional mail access. The sending SDK covers transactional sending and its helpers.

## Discover account operations

`POST /api/account/capabilities` returns the operations available to the current session on a target. To find the available account-level operations, send `{"kind":"user"}`. Mailbox targets contain both `mailboxId` and `organizationId`. Calendar targets use `connectionId`, and team targets use `organizationId`.

The server derives the actor from the signed-in session and checks the current resource grant at execution. Discovery describes current availability. Removing access to a mailbox, calendar connection, or organization also removes access through this API.

| Read | Operation | Access |
| --- | --- | --- |
| Available mailboxes | `mailboxes.list` | Current account and its mailbox grants |
| Search or open mail | `mail.search`, `mail.read_thread` | Explicit mailbox and matching organization, subject to ownership or a managed mailbox grant |
| Calendar accounts | `calendar.accounts` | Current account and its calendar connections |
| Calendars and events | `calendar.list`, `calendar.events`, `calendar.event` | Current actor's explicit calendar connection |
| Connected app availability | `connectors.list` | Current actor |
| Team access | `organization.read` | Current team member |
| Time and date preferences | `settings.read` | Current actor |
| Mailbox Action status | `automation.read` | Actor's access to Actions for the explicit mailbox |

Mail results reuse the application's provider dispatch and enriched message fields. They include canonical source links the user can open in Quieter. For a subsequent search page, pass the returned `nextPageToken` as `pageToken` with the same mailbox and query conditions. A disconnected calendar can return `REAUTHENTICATION_REQUIRED`.

## Authorization and audit

Transactional API keys and MCP OAuth tokens have their own audiences. Account HTTP requests reject bearer and API key credentials. MCP OAuth access uses the existing `quieter:mail` and `quieter:account` grants and their action catalog. Quieter's assistant uses that catalog where it shares actions with MCP and calls the underlying application services with its own session context.

Account HTTP reads record operation and outcome metadata with the actor and applicable resource identifiers. Request content, including search terms and message bodies, is excluded from that audit. Errors use a named code and safe message. Rate limits include retry metadata when available.

Account HTTP covers reads. Existing application and MCP actions handle mail and calendar changes, settings, and approved sends and deletions. The shared OpenAPI document describes the HTTP operations and the credential each requires.
