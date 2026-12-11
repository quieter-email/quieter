# Managed mailbox IMAP access

Quieter lets people connect an opted-in managed mailbox to an email app over IMAP. A mailbox manager turns on **Email apps** in mailbox settings. Each person creates their own app password for each client. Readers can browse mail. Responders and managers can also change shared read state, organize messages, and save drafts. Sending stays in Quieter.

## Connect an email app

1. Open the managed mailbox in Settings and find **Email apps**.
2. Turn on access if you manage the mailbox. Create an app password and copy it while the dialog is open.
3. In the email app, add an IMAP account. Copy the incoming server, port, and username from Quieter. Select SSL/TLS and enter the app password.
4. Skip the outgoing server if the app allows it. Some clients require SMTP during account setup, so their setup needs separate verification.

An app password expires after 90 days. Replace it in Quieter, then update the email app. Replacement revokes the old password and ends its existing connections. Turning off access revokes all app passwords for that mailbox. A global pause ends connections and preserves passwords for later use. Email apps can retain messages they already downloaded. [Thunderbird manual setup](https://support.mozilla.org/en-US/kb/manual-account-configuration), [Outlook mobile IMAP setup](https://support.microsoft.com/en-us/outlook/how-do-i-set-up-an-imap-account).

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

IMAP writes go through the managed-mail service and use the same mailbox role checks. It supports copy and move between compatible system folders. For example, an outgoing message can return from Trash to Sent. A copy creates an independent message and UID in its destination. Expunging a marked message outside Trash moves it to Trash. Trash does not allow permanent deletion. In Drafts, `APPEND` saves a draft and `EXPUNGE` uses the ordinary draft deletion checks. Fixed folders cannot be renamed or removed. Each user has their own folder subscriptions.

The TLS gateway keeps connection and selected-folder state. The private mail service validates the gateway identity and an opaque session token on every request. It rechecks current grants, credential scope, mailbox opt-in, domain readiness, and managed-mail entitlement. Team membership alone has no authority over mail. The service keeps object-storage and database credentials on the Quieter side. [Mailbox access](../packages/orpc/src/mailbox/access.ts), [billing and mail retention](billing.md#domains-and-mail-after-access-ends).

## Protocol and limits

The gateway supports implicit TLS 1.2 or newer, IMAP4rev1, `LOGIN`, SASL PLAIN, `IDLE`, `UIDPLUS`, `MOVE`, extended `LIST`, `SPECIAL-USE`, and `NAMESPACE`. IMAP clients can search mail, fetch headers and MIME sections or byte ranges, and preserve UIDs across reconnect. `EXAMINE` and read-only selections leave shared flags intact. The gateway rechecks the live session and mailbox revision roughly every 10 seconds during `IDLE`. [IMAP4rev1](https://www.rfc-editor.org/rfc/rfc3501.html), [implicit TLS](https://www.rfc-editor.org/rfc/rfc8314.html), [IMAP extensions](../apps/imap-gateway/README.md).

- The service supports named managed-mailbox addresses. Catch-all wildcard addresses and Gmail mailboxes use their existing access paths.
- A folder can contain up to 20,000 messages in an IMAP selection. Header reads use a bounded range of the stored message. Fetch and search requests that need message bodies have lower work and byte limits. Apps can retrieve large ranges in smaller requests.
- Full MIME reads and draft appends are limited to 10 MiB per message. A stored message without recoverable MIME can appear in the folder but its contents may be unavailable. Preflight older Sent data before piloting with a mailbox that has legacy content.
- The service uses the original message bytes for full and partial reads. For Quieter drafts, it consistently removes internal draft headers from the wire representation. A malformed MIME structure can fall back to an opaque part while the full message remains retrievable.
- SMTP submission, `CONDSTORE`, and `QRESYNC` are outside the current access surface. Confirm each client with real setup before listing it as supported.

## Verify locally

Start the existing local web app and mail worker. Use a disposable loopback database when verifying a migration against a fresh schema. Configure the web app with `IMAP_HOST=localhost:11993`, `IMAP_GATEWAY_TOKEN`, and `IMAP_CREDENTIAL_SECRET`. Use distinct random development secrets through local SST bindings or the ignored development env file. Run `vp run env:doctor` and apply the reviewed migrations to the selected local database. [Local development](development.md), [database safety](database-safety.md).

Sign in locally, run `vp run dev:fixtures your-local-login@example.com --rendering`, and open the printed mailbox in Settings. Start the gateway on loopback with the same gateway token and a development certificate valid for `localhost`. [Gateway startup](../apps/imap-gateway/README.md).

Enable access, create an app password, and connect a client over TLS. Check folder discovery, headers, a multipart message, and a partial fetch. Use two connections to verify read and placement changes and an `IDLE` update. Reconnect and verify `UIDVALIDITY` stays stable. Revoke the password while a client is idling and verify both that connection and a fresh login lose access. Repeat with reader access and confirm the client cannot change shared state. Stop the local gateway and preview after verification.

## Hosted rollout

The hosted SST service is gated by `IMAP_HOST`. Set it to a DNS hostname without a port. The service uses two ECS Fargate tasks and a TCP Network Load Balancer that forwards port 993 and preserves client IPs. The tasks terminate TLS. Set `ImapGatewayToken`, `ImapCredentialSecret`, `ImapTlsCertificate`, and `ImapTlsPrivateKey` in the protected SST stage. `ImapTlsCertificate` contains the public certificate chain, and the private key stays linked to the gateway. Replace running tasks as part of certificate rotation. [NLB listener configuration](https://docs.aws.amazon.com/elasticloadbalancing/latest/network/load-balancer-listeners.html).

Apply the additive tables before installing the UID projection trigger in the protected migration workflow. The trigger retains folder identity once a mailbox has been initialized, even while access is disabled. Start staging with synthetic data. Verify TLS trust, rate limits, long-lived connections through the load balancer, mixed-version deployment, and restore of the mailbox UID index. Then enable a small set of mailboxes and check the client matrix. Record exceptions for applications that require SMTP during setup.

The managed-mail service owner controls stage enablement, certificate rotation, access incidents, and capacity. Monitor gateway connection and authentication failures, limit responses, mail service errors, and mailbox change lag. Audit events record credential and session activity without passwords or message content. Set `IMAP_ACCESS_PAUSED=true` on the web service to deny new sessions and end existing ones without changing the mailbox, UID index, or ECS resources.
