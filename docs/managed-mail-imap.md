# Managed mailbox IMAP access

Quieter lets people connect an opted-in managed mailbox to an email app over IMAP. A mailbox manager turns on **Email apps** in mailbox settings. Each person creates their own app password for each client. Readers can browse mail. Responders and managers can also change shared read state, organize messages, and save drafts. Sending stays in Quieter.

## Connect an email app

1. Open the managed mailbox in Settings and find **Email apps**.
2. Turn on access if you manage the mailbox. Create an app password and copy it while the dialog is open.
3. In the email app, add an IMAP account. Copy the incoming server, port, and username from Quieter. Select SSL/TLS and enter the app password.
4. Skip the outgoing server if the app allows it. Some clients require SMTP during account setup, so their setup needs separate verification.

An app password expires after 90 days. Replace it in Quieter, then update the email app. Replacement revokes the old password and ends its existing connections. Turning off access revokes all app passwords for that mailbox. A global pause ends connections and preserves passwords for later use. Email apps can retain messages they already downloaded. [Thunderbird manual setup](https://support.mozilla.org/en-US/kb/manual-account-configuration), [Outlook mobile IMAP setup](https://support.microsoft.com/en-us/outlook/how-do-i-set-up-an-imap-account).

Each password shows its current access. A reader who becomes a responder or manager can create a new password to organize mail and edit drafts. Replacing a read-only password keeps it read-only. A downgrade to reader limits all passwords immediately. Replacing a password during that downgrade makes the replacement read-only even after the role changes again.

## Folders and permissions

| IMAP folder | Quieter messages                             |
| ----------- | -------------------------------------------- |
| `INBOX`     | Active incoming mail                         |
| `Sent`      | Active outgoing copies stored in the mailbox |
| `Archive`   | Handled incoming messages                    |
| `Spam`      | Messages in Spam                             |
| `Trash`     | Messages in Trash                            |
| `Drafts`    | Managed drafts for responders and managers   |

IMAP exposes individual messages. A new reply in `INBOX` leaves earlier handled messages in `Archive`. Folder membership has persistent UIDs and `UIDVALIDITY`. A move assigns a UID in the destination. A draft edit that changes the MIME assigns a new UID. A reconnect keeps the current UIDs. Shared `\Seen` follows Quieter's read state. IMAP `\Flagged` and `\Answered` live with the current IMAP message entry. Importance and snoozes continue to follow their existing rules. [Mail placement](mail-placement.md), [mail updates](mail-live-updates.md).

IMAP writes go through the managed-mail service and use the same mailbox role checks. It supports copy and move between compatible system folders. For example, an outgoing message can return from Trash to Sent. A move must target a different folder. A copy creates an independent message and UID in its destination. Open tracking for sent mail stays with the original send. Expunging a marked message outside Trash moves it to Trash. In Trash, mailbox managers can mark messages as deleted and expunge them, which deletes them permanently. For everyone else, Trash refuses the `\Deleted` flag. In Drafts, `APPEND` saves a draft and `EXPUNGE` uses the ordinary draft deletion checks. Fixed folders cannot be renamed or removed. Each user has their own folder subscriptions.

The TLS gateway keeps connection and selected-folder state. The private mail service validates the gateway identity and an opaque session token on every request. It rechecks current grants, credential scope, mailbox opt-in, domain readiness, and managed-mail entitlement. Team membership alone has no authority over mail. The service keeps object-storage and database credentials on the Quieter side. [Mailbox access](../packages/orpc/src/mailbox/access.ts), [billing and mail retention](billing.md#domains-and-mail-after-access-ends).

## Protocol and limits

The gateway supports implicit TLS 1.2 or newer, IMAP4rev1, `LOGIN`, SASL PLAIN, `IDLE`, `UIDPLUS`, `MOVE`, extended `LIST`, `SPECIAL-USE`, and `NAMESPACE`. IMAP clients can search mail, fetch headers and MIME sections or byte ranges, and preserve UIDs across reconnect. `EXAMINE` and read-only selections leave shared flags intact. The gateway rechecks the live session and mailbox revision roughly every 10 seconds during `IDLE`. [IMAP4rev1](https://www.rfc-editor.org/rfc/rfc3501.html), [implicit TLS](https://www.rfc-editor.org/rfc/rfc8314.html), [IMAP extensions](../apps/imap-gateway/README.md).

- The service supports named managed-mailbox addresses. Catch-all wildcard addresses and Gmail mailboxes use their existing access paths.
- Folder selection and writes have no fixed message-count limit. The gateway reads 2,048 messages per page and checks the mailbox revision between pages. If the mailbox changes mid-read, the client can retry. The gateway keeps the first 32,768 index entries in memory and stores the rest in a private temporary file. `STATUS` gets counts directly from the database.
- Header fetches read up to 16 messages per request and at most 256 KiB of headers per message. Fetch and search requests that need message bodies have lower work and byte limits. Apps can retrieve large ranges in smaller requests. The gateway counts every byte it sends on a connection toward the download limits, plus a small amount for each message it reads from storage. It reports the count before the first download, after each megabyte, and when the connection ends.
- Full MIME reads and draft appends are limited to 10 MiB per message. For legacy messages with no original object reference, the service reconstructs headers and uses their length as the size estimate for fetch and search. Full body reads return an unavailable error. Preflight older Sent data before piloting with a mailbox that has legacy content.
- The service uses the original message bytes for full and partial reads. The gateway preserves MIME and reply headers when saving drafts from an email app. It removes internal Quieter draft headers before storing or returning those bytes. A malformed MIME structure can fall back to an opaque part while the full message remains retrievable. The container and local build wrapper apply [a go-imap patch](../apps/imap-gateway/go-imap.patch). The gateway streams search results from UID or sequence ranges. `SEARCH SMALLER 0` matches no messages, and a missing MIME section returns `NIL`. The patch lets the gateway validate the command terminator before saving an appended draft and confirm backend revocation before acknowledging logout. If revocation fails, the gateway closes the connection and retries once. Review the patch when updating the dependency.
- SMTP submission, `CONDSTORE`, and `QRESYNC` are outside the current access surface. Confirm each client with real setup before listing it as supported.

## Verify locally

Start the existing local web app and mail worker. Use a disposable loopback database when verifying a migration against a fresh schema. Configure the web app with `IMAP_HOST=localhost:11993`, `IMAP_GATEWAY_TOKEN`, and `IMAP_CREDENTIAL_SECRET`. Use distinct random development secrets through local SST bindings or the ignored development env file. Run `vp run env:doctor` and apply the reviewed migrations to the selected local database. [Local development](development.md), [database safety](database-safety.md).

Sign in locally, run `vp run dev:fixtures your-local-login@example.com --rendering`, and open the printed mailbox in Settings. Start the gateway on loopback with the same gateway token and a development certificate valid for `localhost`. [Gateway startup](../apps/imap-gateway/README.md).

Enable access, create an app password, and connect a client over TLS. Check folder discovery, headers, a multipart message, and a partial fetch. Use two connections to verify read and placement changes and an `IDLE` update. Reconnect and verify `UIDVALIDITY` stays stable. Revoke the password while a client is idling and verify both that connection and a fresh login lose access. Repeat with reader access and confirm the client cannot change shared state. Stop the local gateway and preview after verification.

## Hosted rollout

`IMAP_HOST` gates the hosted SST stack in `infra/imap.ts`. Set it to a DNS hostname without a port in the protected GitHub Actions `production` environment alongside `IMAP_ACCESS_PAUSED`. `.github/workflows/sst-deploy.yml` passes both variables to SST on every `prod` deploy so later commits keep the configured gateway and pause state instead of removing ECS resources or clearing a pause.

The hosted gateway runs two fixed ECS Fargate tasks (`min: 2`, `max: 2`, `0.5 vCPU`, and `1 GB` or 1024 MiB of memory each) behind a TCP Network Load Balancer that forwards port 993 to container port 1993 and preserves client IPs. The tasks terminate TLS. Each container sets `GOMEMLIMIT=768MiB`, reserving 256 MiB for Go soft-limit overshoot during 10 MiB MIME or `APPEND` bursts and container runtime overhead. Each replica caps concurrent work at 128 connections (256 across the fleet), 16 connections per source IP, 3 MIME transfers, 3 uploads, and 32 backend HTTP requests, including two slots reserved for session revocation. Keep task count and sizing fixed until live ECS memory, CPU, rejection, and mail service metrics show a measured bottleneck. [NLB listener configuration](https://docs.aws.amazon.com/elasticloadbalancing/latest/network/load-balancer-listeners.html).

Before setting `IMAP_HOST`, set four secrets in the protected SST stage: `ImapGatewayToken` (non-empty and free of whitespace), `ImapCredentialSecret` (non-empty), `ImapTlsCertificate` (public certificate chain PEM), and `ImapTlsPrivateKey` (matching private key PEM). `infra/imap.ts` validates all four secrets when `IMAP_HOST` is set. Only `ImapGatewayToken`, `ImapTlsCertificate`, and `ImapTlsPrivateKey` link to ECS. `ImapCredentialSecret` stays on the Quieter web service. `sst.aws.Service` waits for steady ECS tasks (`wait: true`) with rolling replacement bounds (`deploymentMinimumHealthyPercent: 100`, `deploymentMaximumPercent: 200`) and SST's deployment circuit breaker with automatic rollback. Replacement tasks pass NLB health checks before old tasks drain, though long-lived IMAP connections on retiring tasks still disconnect once the 30-second deregistration delay ends.

Roll out hosted IMAP in this order:

1. Apply the additive schema tables before installing the UID projection trigger in the protected migration workflow. The trigger retains folder identity once a mailbox has been initialized, even while access is disabled. Install the session retention migration with the maintenance worker that handles `imap-session-retention`. Expirations schedule a wake independently of rate-limit cleanup.
2. Set `ImapGatewayToken`, `ImapCredentialSecret`, `ImapTlsCertificate`, and `ImapTlsPrivateKey` in the protected SST stage.
3. Set `IMAP_ACCESS_PAUSED=true` and `IMAP_HOST=<hostname>` in the protected GitHub Actions `production` environment variables.
4. Run a manual `workflow_dispatch` of `.github/workflows/sst-deploy.yml` on `prod` with `execute_personal_action_cutover=false` and `refresh_state=auto`:

   ```sh
   gh workflow run sst-deploy.yml --ref prod -f execute_personal_action_cutover=false -f refresh_state=auto
   ```

   Changing environment variables or SST secrets does not trigger a `push` event. In native web mode (`QUIETER_NATIVE_WEB=true`), only `workflow_dispatch` passes `force-web` to `scripts/native-web-release.ts plan` so the live Cloudflare Worker publishes with the updated `IMAP_HOST`, `IMAP_ACCESS_PAUSED`, and secret bindings. This run deploys the web service with IMAP paused, creates the ECS service, load balancer, and Cloudflare CNAME, waits for steady ECS tasks, promotes the web Worker, and runs `scripts/check-imap-tls.ts` against `IMAP_HOST:993` to verify TLS 1.2 or newer, certificate trust, an `* OK` greeting, and `IMAP4rev1` capability.

5. Deploy the gateway and web service together. The `snapshotPage`, `headers`, and `status` operations require matching versions. Keep `IMAP_ACCESS_PAUSED=true` through the first web rollout until earlier Worker versions have drained across the 12-hour retention window or until a later release replaces the retained predecessor. Earlier Worker versions can change mailbox grants and cannot revoke app passwords.
6. Verify staging first with synthetic data. Check TLS trust, rate limits, long-lived connections through the load balancer, mixed-version deployment, and restore of the mailbox UID index.
7. Set `IMAP_ACCESS_PAUSED=false` in the protected `production` environment variables and rerun the same manual `workflow_dispatch` command above (`execute_personal_action_cutover=false`, `refresh_state=auto`). Enable a small set of mailboxes, check the client matrix, and record exceptions for applications that require SMTP during setup.

### Rotations and rollback

SST embeds linked `ImapTlsCertificate`, `ImapTlsPrivateKey`, and `ImapGatewayToken` values into the ECS task definition (`SST_RESOURCE_*` container environment variables), and embeds `ImapGatewayToken` and `ImapCredentialSecret` into `WebReleaseRuntime` for native web uploads. Updating an SST secret alone or forcing an ECS redeployment outside SST relaunches the previous task definition with the old certificate or token. After updating any of these secrets in the protected SST stage, run `sst deploy` through `.github/workflows/sst-deploy.yml` with the manual `workflow_dispatch` command above (`execute_personal_action_cutover=false`, `refresh_state=auto`). SST registers a new ECS task definition revision, waits for the replacement tasks to pass NLB health checks and drain old tasks, publishes the updated web Worker, and verifies the live TLS greeting.

Because `sst deploy` updates ECS before the workflow promotes the new web Worker, pause IMAP (`IMAP_ACCESS_PAUSED=true`) during a planned `ImapGatewayToken` rotation or expect brief authentication rejections during the handoff window. Rotating `ImapCredentialSecret` invalidates stored HMAC verifiers for existing app passwords and active IMAP sessions, so users must create new app passwords afterward.

To halt IMAP access during an incident without changing mailbox settings, the UID index, or ECS resources, set `IMAP_ACCESS_PAUSED=true` in the protected `production` environment variables and run the manual `workflow_dispatch` command above. An emergency pause still requires a production deployment to publish the updated web Worker. Because the workflow runs the post-deploy IMAP TLS check after promoting the web Worker, a failing TLS probe cannot block or undo a published pause. Do not remove `IMAP_HOST` just to pause access, because removing `IMAP_HOST` removes the hosted ECS, NLB, and DNS resources from SST state or fails against production resource protection.

Pause IMAP before using **Recover Web Release** to restore a web Worker build that predates IMAP grant-revocation hooks, or ship a forward fix instead. An earlier web release without those hooks can change mailbox grants without revoking active app passwords or sessions. The database tables and `managed_imap_entry_sync` trigger are forward-only and remain compatible with older web releases that write `managedMailMessage` rows.

The managed-mail service owner controls stage enablement, certificate rotation, access incidents, and capacity. Monitor gateway connection and authentication failures, limit responses, ECS memory and CPU utilization, mail service errors, and mailbox change lag. Audit events record credential and session activity without passwords or message content.
