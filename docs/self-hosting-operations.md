# Operate a self-hosted installation

**Release 1 (experimental).** Use the guides from the commit you deploy. Record the full commit SHA, profile, fork ID, hostnames, database engine, provider accounts, AWS region if applicable, and backup reference. Keep credentials out of that record. One fork owns one installation, with SST stage `operator-REPOSITORY_ID`.

Rehearse on an isolated test domain before accepting customer mail. Live deployment, delivery and payment processing still need verification on operator accounts.

## Choose the installation

Every profile starts with [web setup](self-hosting-deployment.md). For a business installation, configure all services **before the first deploy**. The private profiles cannot switch to public signup in place.

| Profile or option | You prepare and maintain | The protected workflow provisions |
| --- | --- | --- |
| `web` and all profiles | Protected fork, Cloudflare account and zone, database and roles, CA certificate, Google sign-in client, owner account | Web Worker and hostname, Hyperdrive, SST state and secret bindings |
| [`gmail`](self-hosting-gmail.md) | Separate Gmail client, Gmail API, user consent and any required verification | Gmail client bindings and token encryption keys |
| [`gmail-live`](self-hosting-gmail.md#add-live-updates) | Gmail prerequisites, Google Pub/Sub topic, push subscription and service account | Push Worker and hostname, Durable Objects, queues and repair schedule |
| [`managed`](self-hosting-managed.md) | AWS account, SES receiving region and production access, OIDC role, raw mail bucket retention and access, sender setup, DNS and receipt rule activation | Private R2 bucket via **prepare-storage**, API and live Workers, dispatch, maintenance, queues, S3, inactive SES rule set and feedback, SNS, SQS, Lambda and alarms |
| [`business`](self-hosting-business.md) | Live Gmail and managed prerequisites, public signup approval, independent mail relay, site and policies, Polar organization, products, token and webhook | Combined mail services and operator billing configuration |
| [Optional IMAP](self-hosting-managed.md#optional-imap) | Managed or business profile, hostname and renewed TLS certificate and key | VPC, image, two Fargate tasks, network load balancer and DNS record |

## Approve a release

1. Restrict the `self-host` GitHub environment to protected `main`. Review the [workflow](../.github/workflows/self-host.yml) and the code it executes. It needs `contents: read` and `id-token: write`. For AWS, trust only the fork's environment and restrict provisioning to the intended account and region. Keep SES rule set activation with the mail administrator.
2. Verify [Cloudflare token permissions and database grants](self-hosting-deployment.md). Use separate runtime and migration logins. PlanetScale Postgres with TIN is the default. Choose [PostgreSQL without TIN](self-hosting-postgres.md) on first install only. For managed mail, scope the app's R2 token to its raw mail bucket. Reserve access to the private `sst-state` bucket for deployment and recovery.
3. Before upgrading, complete a [backup and isolated restore rehearsal](self-hosting-recovery.md). Run **preview** and check the target accounts, hostnames, installed build and migration history. Investigate unexpected changes before proceeding. Copy the installed build from preview into `previous_build` when deploying a new revision over an existing build.
4. Approve **deploy** on the reviewed commit. Run [diagnostics](self-hosting-diagnostics.md) and the mailbox checks in your profile guide. Record the new healthy SHA. If checks fail, preserve the failed build ID and follow [application rollback](self-hosting-rollback.md). Keep applied migrations in place.

## Monitor capacity and cost

- **All profiles.** Alert on health failures, Worker errors, database storage and connection limits, Hyperdrive usage and R2 growth. Budget for compute, storage, requests, network transfers and backups. Monitor the independent relay separately if configured.
- **Gmail.** Check Google API quotas and failed refreshes. For live sync, monitor watch renewal, the oldest unacknowledged push and dead letters. Maintain a single watch owner per mailbox. Review restricted scope approval before expanding access.
- **Managed mail.** Monitor the SES daily and per-second quotas, bounce and complaint rates, dispatch failures and IMAP certificate expiry. Route [CloudWatch alarms](../infra/mail.ts) to an operator. They flag receipt backlogs older than 30 minutes and nonempty receipt or feedback dead-letter queues. The receipt queue retains messages for four days and the two dead-letter queues for 14 days. S3 landing objects expire after 21 days. Preserve canonical mail in R2.
- **Business.** Check webhook failures, unpaid accounts, refunds and disputed orders. A sandbox subscription can unlock real provider usage. The [monthly mail limit](self-hosting-managed.md#monthly-mail-limit) restricts outbound submissions. Incoming mail, storage, relay traffic and always-on IMAP infrastructure can still incur charges.

## Rotate credentials

Create a replacement with the same scope where overlap is supported. Update the corresponding secret in the protected GitHub environment, preview, redeploy and verify the affected operation before revoking the old credential. Where overlap is unavailable, schedule a maintenance window.

- Keep database role names and OAuth client IDs unchanged. After a password change, check both the migration preview and an authenticated database read. Check Google sign-in and Gmail access independently.
- Replace the R2 access key ID and secret together. Send a test message with an attachment and retrieve it. Replace the IMAP certificate and key together and verify the chain on port 993.
- Test an invitation after a relay key change. Coordinate webhook secret changes with Polar, check failed deliveries and verify that subscription state matches the provider.

**Preserve generated keys.** Keep both `GmailTokenEncryptionKey` and `GmailTokenEncryptionKeyCurrent` with the database they protect. A new random key cannot decrypt existing grants. The [release script](../scripts/self-host-release.ts) also preserves session, live signing, ingest and IMAP secrets. If any are missing, stop and recover the original set. Replacing these keys requires a separate migration or reauthorization plan.

## Stop service and retain mail

For [local evaluation](self-hosting.md), stop the app and run `vp run self-host:local --stop`. Keep the stopped container and `.env.local`.

Hosted suspension is manual. Record each change so you can reverse it.

1. Notify users. For managed or business installations, move incoming MX to a verified replacement and keep both paths available during DNS propagation. Check every domain before changing regional SES routing. Keep receiving until outstanding receipts and feedback have been processed.
2. For managed or business installations, set `SELF_HOST_MONTHLY_MAIL_CENTS=0` and redeploy to stop new managed sends. For business, stop new purchases and reconcile existing subscriptions, refunds and pending webhooks. Keep the webhook endpoint available until reconciliation finishes.
3. Block user traffic at the web, API and live hostnames, close IMAP access and terminate existing connections. Pause Pub/Sub push delivery and scheduled work, including Worker cron triggers and AWS cleanup jobs. Allow pending mail processing to finish, investigate dead letters and then pause queue consumers.
4. Check for continued background activity, including Durable Object alarms. If work continues, restrict runtime database access and outbound provider permissions before the final backup. Record any temporary restrictions. Retained resources can still cost money.
5. To resume, restore the same targets, permissions, keys and schedules. Resume consumers and push delivery. Verify sign-in, Gmail history and billing reconciliation with operator access. Restore the normal mail limit, test delivery on an isolated domain and reconcile mail received by the replacement before switching MX back and reopening traffic.

**Permanent deletion requires a separate, explicit decision.** The [SST configuration](../sst.self-host.config.ts) enables protection and retention. Keep the database, raw mail, keys, state and backups by default. Before any destructive cleanup, require written approval listing the installation ID, exact resources to delete, verified recovery copy and retention deadline. Exclude shared resources. Revoke unused provider grants and check remaining charges. Never delete deployment state to bypass a failed ownership check.
