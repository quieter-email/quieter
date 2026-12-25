# Deploy staging from `main`

Merge feature PRs into `main` to deploy [staging](https://staging.quieter.email). To release everything tested there, [promote `main` to `prod`](#deploy-and-promote). Both branches stay in place after each release. Deploying staging never switches a personal Gmail inbox.

## Restrict deployment access

1. Restrict each GitHub environment to one exact branch. Allow only `main` for Staging and only `prod` for Production and `npm-publish`. Remove wildcard, tag and protected-branches policies. Move production credentials out of repository and organization secrets accessible to other branches. Keep production cloud role trust restricted to the production environment.
2. Protect `main` with PRs, up-to-date branches, trusted reviews and the [Staging checks](../.github/workflows/staging-checks.yml) status. Block direct pushes, force pushes, deletion and unreviewed changes to workflows, build scripts, permissions and infrastructure. Anyone who can alter deployed code can use staging credentials.
3. Protect `prod` with the [production merge queue](deployment.md#merge-queue), the full suite and `Staging release provenance`. Use merge commits for promotions so Git retains the shared history. Allow merge commits on both branches, including in classic branch protection. Keep automatic deletion of merged branches off.
4. Ship changes to workflows, shared actions and `scripts/verify-staging-environments.ts` through a reviewed PR to `prod` first. Merge `prod` back into `main` through a PR. Staging checks and deployment compare these files with `prod`. Keep dependency and toolchain caching limited to staging. GitHub can [restore caches from the default branch](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching#restrictions-for-accessing-a-cache) on other branches.
5. With GitHub CLI authenticated, run `vp exec node scripts/verify-staging-environments.ts`. A policy mismatch stops the workflow before the deployment job starts.

## Use the existing accounts and cluster

Use the existing Cloudflare account and `quieter.email` zone. Reserve `staging.quieter.email` for the app, `staging-updates.quieter.email` for live updates and `staging-dispatch.quieter.email` for mail dispatch. If using IMAP, set `IMAP_HOST` to `staging-imap.quieter.email`. Check for conflicting DNS records, custom domains and routes before bootstrap. Register OAuth redirects under `https://staging.quieter.email`. Confirm TLS before granting mailbox access.

Create a dedicated deploy token with the minimum Worker, resource and zone permissions, including zone read. If enforcing TLS 1.3 on dispatch, allow hostname TLS settings for the zone. The workflow verifies the active parent zone and all three Worker hostnames before preview and again before migrations. A token with account-wide Worker edit access can also change production. Keep deploy access restricted to trusted reviewers. Give runtime credentials access only to staging resources. Use separate Workers, Hyperdrive, R2 buckets, queues and Durable Objects.

Use the existing AWS account. Keep production in `eu-central-1` and use `eu-west-1` for staging SST state, mail transport, storage and cleanup. SES can [activate only one receiving rule set](https://docs.aws.amazon.com/ses/latest/dg/receiving-email-concepts.html) in a region. Confirm that [Ireland](https://docs.aws.amazon.com/general/latest/gr/ses.html) has no conflicting receiving setup before bootstrap. Create and activate the `quieter-staging-mail` receipt rule set in Ireland before deploying. Stop if another set is active. Grant the staging deploy role `ses:DescribeActiveReceiptRuleSet`. Both deployment and domain setup check the active set and refuse to replace it. Limit the `quieter-staging-deploy` role to staging resources, including IAM roles, SST state and secrets. Restrict its OIDC trust to audience `sts.amazonaws.com` and subject `repo:quieter-email/quieter:environment:staging`. Check the account and role with `aws sts get-caller-identity` before using SST. Use `--stage staging` and never put production values in fallback secrets. Set up manual DNS for managed mail at `staging.quieter.email` or its subdomains. Domain Connect is disabled because its provider registration targets production.

Before deploying, create the IAM permissions boundary `quieter-staging-runtime` in the shared account. Allow only the runtime permissions required by staging, including SES in `eu-west-1`, staging storage and passing the staging receipt role to SES. SST attaches it to every staging IAM user and role. Require that boundary in the deploy role's create permissions. Prevent that role from editing itself, the boundary or production resources, removing the boundary or passing other roles. Verify the policy against the preview before bootstrap.

Create an empty **logical database** named `quieter_staging` on the existing PlanetScale Postgres cluster alongside `quieter` and [`quieter_dev`](development.md). No new cluster or PlanetScale branch is needed. Use [separate application and migration roles](database-safety.md) restricted to `quieter_staging`. Verify their effective grants separately. Neither role should be able to read or change production or dev data, and the application role must not own the schema or be able to assume the migrator role. Preview checks that the two URLs use the same host and different usernames before applying migrations. Enable `vector`, `tin` and `pg_trgm` in the empty database before applying migrations with the restricted migrator. Start with test data. Use the existing cluster hostname for both staging host secrets, port 6432 for the runtime secret and 5432 for migrations. Lambda uses the pooled URL. SST configures [Hyperdrive](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-database-providers/planetscale/) with the same app role and database on direct port 5432 to avoid double pooling. Both URLs must end in `/quieter_staging?sslmode=verify-full`.

Compute, connections, storage capacity and availability are shared. Keep staging traffic small and avoid load tests. To move staging later, provision the same logical database and roles on a new cluster, pause merges to `main` and staging jobs, transfer staging data and update both host secrets and connection URLs together. Redeploy to update Hyperdrive and verify the new target before resuming jobs. Production configuration stays unchanged.

Add the following **Staging environment secrets** to GitHub. Never store these values in workflow YAML.

| Secret | Purpose |
| --- | --- |
| `STAGING_AWS_ROLE_TO_ASSUME` | ARN of the shared account’s `quieter-staging-deploy` role |
| `STAGING_CLOUDFLARE_API_TOKEN` | Staging Workers, storage and zone management |
| `STAGING_SENTRY_AUTH_TOKEN` | Upload source maps on manual staging deployments |
| `STAGING_DATABASE_MIGRATION_URL` | Direct TLS Postgres URL on port 5432, database `quieter_staging` |
| `QUIETER_STAGING_DATABASE_HOST` | Expected database hostname, matching the SST secret |

Set these **Staging environment variables** in GitHub.

- Set `QUIETER_AWS_ACCOUNT_ID` and `CLOUDFLARE_DEFAULT_ACCOUNT_ID` to the existing account IDs. The workflow also uses the Cloudflare ID for R2.
- Set `QUIETER_STAGING_GOOGLE_PROJECT_ID`, `QUIETER_STAGING_GOOGLE_PROJECT_NUMBER`, `GMAIL_PUBSUB_TOPIC`, `GMAIL_PUBSUB_SUBSCRIPTION` and `GMAIL_PUBSUB_PUSH_SERVICE_ACCOUNT` from the staging Google project. Set both `GMAIL_PUBSUB_PUSH_AUDIENCE` and the staging subscription’s custom OIDC audience to `https://staging.quieter.email/gmail/pubsub`. Use the `gmailPubSubIngressUrl` output from SST as the subscription’s push endpoint. Grant Gmail publish access to the staging topic. Register distinct sign-in and Gmail OAuth clients with the staging callback origins.
- Set `R2_BUCKET` to a name beginning with `quieter-staging-`. Leave `R2_ENDPOINT` empty to use the account default or specify `https://<account-id>.r2.cloudflarestorage.com`. Set `QUIETER_AUTH_MAIL_SENDER` to an address at the verified `staging.quieter.email` domain.
- Configure sandbox `POLAR_PRODUCT_MANAGED_ID` and `POLAR_PRODUCT_PRO_ID`, plus `SENTRY_ORG` and `SENTRY_PROJECT` for staging. Use separate analytics and monitoring projects. Automatic deployments report errors without uploading web source maps. For readable stack traces, run **Deploy staging** manually on `main` and reproduce the error on that build.
- Review the [deployment variables](../.github/workflows/staging-deploy.yml) for optional IMAP, storage, mail dispatch, telemetry and AI quota settings. Set an AI spend limit in the staging model account. The workflow enables Gmail AI, forces sandbox billing and uses retained web release slots.

Set runtime credentials in the staging SST secret store using the [secret catalog](../packages/env/src/sst-secrets.ts). Use distinct encryption keys, OAuth grants, billing tokens, R2 keys and a nonempty site password. The staging `DatabaseUrl` must point at the same host and database as the migration role. Both URLs must use `sslmode=verify-full`. SST preview validates the direct database target used by mail feedback and domain cleanup before the migration runs. Configure these additional SST secrets.

| SST secret | Value |
| --- | --- |
| `QuieterStagingDatabaseHost` | Staging database hostname |
| `QuieterStagingGmailSubjects` | Set an explicit empty value to block every Gmail connection during bootstrap. To enable test mailboxes, list their verified numeric Google subjects separated by commas. |
| `QuieterPersonalGmailSubject` | Excluded personal Gmail subject. Keep it out of the test list. |
| `QuieterStagingRecipients` | Comma-separated approved test addresses |
| `QuieterStagingConnectorAccounts` | Optional approved `provider:providerAccountId` entries |
| `QuieterStagingWebhookSha256` | Optional lowercase SHA-256 digests of canonical test webhook URLs |

Use dedicated test workspaces. Leave external connector and webhook permissions empty until their destinations are verified. Reserve the same dedicated Gmail subjects in production before connecting them to staging.

## Recover stalled mail delivery

If enrollment stalls or a dispatch event is over five minutes old, the deployment can stop after migrations and before updating the Workers. Pause promotion and check which migrations completed.

1. Set both staging variables `QUIETER_GMAIL_EVENTS_ENABLED` and `QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED` to `false`. Run **Deploy staging** on `main` with the repair and **bootstrap** off. Fallback scans resume only after the deployment applies.
2. Check staging dispatch logs and queue retries. Inspect the age and kinds of outstanding `mailDispatchEvent` rows in `quieter_staging`. Let the repaired Worker drain them. Keep pending events and enrollment records intact.
3. Keep both flags off until the signed dispatch probe and **Enable and verify staging mail delivery** pass. Verify receipt and a single expected automation with a dedicated test mailbox. Set both flags to `true` and deploy again to recheck enrollment before disabling scans.

## Approve test accounts

Staging admits only accounts whose verified email address is in the `stagingAccess` table of `quieter_staging`. The table starts empty, so nobody can sign in after the first deployment. Signing in never adds an address, and staging never checks production. Approval gives ordinary account access. It does not open Operations, which still needs a separate `platformAdmin` row.

Each session read, new sign-in, connected app token, IMAP login and team API key checks this table. Production ignores it. A team API key works only while an owner of that team is approved.

Run these statements against `quieter_staging` on the staging host with the staging migration role. Confirm `SELECT current_database();` returns `quieter_staging` first. Approve only an address the tester controls, in lowercase.

```sql
INSERT INTO "stagingAccess" ("email") VALUES ('tester@example.org');
SELECT "email", "grantedAt" FROM "stagingAccess" ORDER BY "email";
```

Use Google sign-in for the first approved account. The verified Google address must match the approved address. Changing to an unapproved address ends access.

Check the regional SES sending status. If the regional sandbox blocks delivery, request sending access in Ireland and keep the staging recipient restrictions in place. Leave `QuieterMailApiKey` unset for bootstrap and use Google sign-in for the first approved account. Email sign-in stays disabled without this key. To enable email links, register and verify the domain of `QUIETER_AUTH_MAIL_SENDER` in the staging team that will issue the API key. Confirm that team's `mailDomain` record is ready for outbound mail. Create the team key, store it in `QuieterMailApiKey`, add each tester's address to `QuieterStagingRecipients` and deploy. Keep at least one team owner approved so the key can send sign-in mail.

To revoke a tester, disconnect their mailboxes and turn off their automations first. Run the following transaction with their address.

```sql
BEGIN;
DELETE FROM "stagingAccess" WHERE "email" = 'tester@example.org';
DELETE FROM "oauthAccessToken" WHERE "userId" IN (SELECT "id" FROM "user" WHERE lower("email") = 'tester@example.org');
DELETE FROM "oauthRefreshToken" WHERE "userId" IN (SELECT "id" FROM "user" WHERE lower("email") = 'tester@example.org');
DELETE FROM "oauthConsent" WHERE "userId" IN (SELECT "id" FROM "user" WHERE lower("email") = 'tester@example.org');
DELETE FROM "session" WHERE "userId" IN (SELECT "id" FROM "user" WHERE lower("email") = 'tester@example.org');
COMMIT;
```

Removing the approval blocks the next request through the live router without a deployment. The other statements stop old sessions and connected apps from returning if the address is approved again. A request already running can finish, and an open live update connection can last up to five minutes. Gmail callbacks and credential access check the verified owner again. Previously queued work and managed mail may still need separate cleanup. Rotate any team API key the tester could read if another approved owner remains. Remove the address from `QuieterStagingRecipients` at the next deployment.

## Deploy and promote

1. Open a feature PR against `main`. After the fast checks and review, merge it to start [Deploy staging](../.github/workflows/staging-deploy.yml). Leave **bootstrap** off for an existing site. Deployments run one at a time. A superseded commit stops before migration. The nightly job runs the full **Checks** workflow on `main` outside the deployment path.
2. Confirm the deployment summary shows the expected build and tree IDs. **Verify staging** checks server health, the database, assets, public APIs, live updates and signed mail dispatch. Sign in, receive test mail and confirm a live refresh, one expected automation and isolated billing. Rehearse switching with disposable mailboxes before enrolling a real one.
3. Pause merges to `main` and open one release PR with base `prod` and head `main`. [Release verification](../.github/workflows/staging-release.yml) requires successful deployment and smoke checks for the exact `main` commit. It also checks that the proposed production tree matches the tested tree. Wait for the full PR and merge queue checks.
4. Merge through the production queue. Keep `main` for the next feature. A production hotfix goes through the full checks on `prod`. Merge it back into `main` through a PR and retest before promoting again.

If the proposed tree changes, deploy and test the updated `main` before retrying. If smoke checks fail, stop promotion. Revert the affected changes through a new PR to `main` or deploy a compatible forward fix. Keep applied migrations intact. Retain the queue records and previous build until recovery is verified. Do not run production web recovery scripts on staging.

### First deployment only

Leave `QUIETER_GMAIL_EVENTS_ENABLED` and `QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED` empty or set both to `false` so fallback scans keep running. Manually dispatch **Deploy staging** on `main` with **bootstrap** selected. The workflow checks that the Cloudflare account has no existing staging router before initializing three private web Workers. Later deployments update a Worker outside the live router’s current and previous slots. If publication fails, both builds remain available under the original retention policy.

[Approve the first test account](#approve-test-accounts). After the signed dispatch probe, the workflow enables the staging database producer and waits for Gmail and maintenance enrollment. Once **Enable and verify staging mail delivery** passes, set both event flags to `true` for the next deployment. That deployment checks enrollment again before removing fallback scans. If verification fails, keep both flags off, repair the staging dispatch Worker and retry without bootstrap once the router exists. Configure authenticated Gmail push delivery to the staging ingress and test with a dedicated mailbox.

## Test a personal Gmail account

Use dedicated Gmail accounts for the complete staging app. Ordinary staging accepts Google sign-in but cannot store or refresh the personal Gmail grant. To test a real mailbox, the trusted production site offers a separate inbox in Gmail settings. The owner must have Operations access in production and match the explicitly enrolled Google subject. An approved staging tester does not gain access to this inbox. This keeps the token, history cursor, watch, work queue, receipts and live connection in production.

Both the Gmail processing and mail maintenance Workers must return the expected results for sample label and Action decisions from the pinned build before a switch. Existing webhook and MCP subscriptions keep their single production delivery queue. They pause during the handoff and continue after ownership settles.

The approved build can narrow the set of label rules and Actions eligible for a message. Disable Actions that send mail, schedule reminders, snooze or run bulk jobs before switching. Both the review and the execution path check this restriction. The trusted service still calls the models and executes approved writes. This exercises a subset of a staging change. It does not expose a production inbox to every branch deployment. Personal mode uses production rules and shared history. Edits to those rules stay disabled during the handoff. The inbox shows recent threads, supports read state, labels, archive and plain text drafts, and confirms immediate sends to one recipient. Sends have no Undo Send. Test scheduling, attachments and the full staging UX on dedicated accounts.

1. Deploy the additive migration and coordinator through the protected production release process with personal access disabled. Inventory the existing watch, reconnect paths and every deployment that can write mail. Retire versions that predate the ownership checks before enrolling anyone. Deploy the current-policy router first. When enabling the subject, drain requests and background work started under the previous secret bindings before approving the first switch. Return the mailbox to production and drain it before changing the subject or restoring an older version. Enable the Gmail processing and signed mail dispatch workers first.
2. Pause merges to `main` until publication finishes. Both runs require the current staging commit. Use **Prepare personal Gmail candidate** on protected `prod` with the exact successfully deployed `main` commit and a blank digest. Review the emitted bundle, including all dependencies. The Worker has no linked credentials and no public route. It can receive private message fields needed to evaluate a rule. Reject untrusted network calls, logs or storage. Dispatch again with the reviewed SHA-256. Publication requires approval on the production environment.
3. Confirm the consenting owner already has Operations access in production (a `platformAdmin` entry). A staging tester entry grants no personal access. For this owner, set the verified numeric Google subject in the production SST secret `QuieterPersonalGmailSubject` and the production environment recovery secret `QUIETER_PERSONAL_GMAIL_SUBJECT`. Set `QuieterPersonalBuildId` to the approved 40-character commit. Keep the same subject excluded on staging. Set production `QuieterStagingGmailSubjects` to the dedicated test list. Apply the protected production release. The service binding is pinned until the next approved release.
4. Sign in to production as that owner. In Gmail settings check the mailbox, build, automatic processing, labels, Actions and connected destinations. During this session, changed team defaults, membership or label rules can only narrow those approvals. Return to production and review again to expand them. Resolve blockers in the active app. Confirm **Switch to staging**. While switching, writes pause and ingestion continues. If work was still active, check the status and confirm again after it finishes. Returning to production immediately stops new staging work, even if a job still holds a lease. Existing work must finish or be reconciled before the return completes. Returning to production during an unfinished outbound switch cancels the pause. Signing in, opening a second tab or merging a PR never changes ownership.
5. Exercise a disposable account first. Replay a notification, repeat an Action, try a stale write, race a switch, disconnect the candidate and verify one receipt, no team AI charge, and a working production return. Check live updates in both views and desktop reminder deduplication. No personal mode activation until this passes on the deployed infrastructure.
6. Return to production and verify the owner and pending work before changing or removing the pin. Retain the old Worker through the recovery window. Real sends, connector changes and other effects are not undone by a return. Personal AI accounting reserves up to $1 per team over a rolling 24 hours. Settled calls use their actual cost. An unresolved call keeps its reservation. An untouched Action may wait for credit, but a started Action that runs out of time requires review. Keep a provider-side spending limit since an individual call can exceed its estimated cost.

## Recover a switch

Use **Return to production** in production settings even if the staging site or database is unavailable. If that path is unavailable, run [Recover personal Gmail](../.github/workflows/personal-gmail-recovery.yml) on protected `prod`, with production approval. This requires the existing direct migration URL and the enrolled subject. Restore the matching subject before recovery if it was removed. Revoking Operations access hides the settings and pauses personal staging. If the owner was still in production when access was revoked, the next production admission cancels the unfinished switch to staging. The protected workflow can still return the mailbox to production after revocation. Keep production Mail Dispatch enabled and its Gmail processing binding healthy. If dispatch is disabled, ownership stays paused until the switch can queue a wake. Restore dispatch and repeat the return. A queued wake waits for the processing Worker to accept it. The protected workflow relies on the dispatch repair job, which runs every five minutes. A revoked Gmail grant still requires reconnection in production before sync can resume. Protected recovery keeps previously scheduled reminders and their pending jobs intact for the production clock. It waits for active reminder leases. Personal staging cannot create or reschedule reminders.

If an AI credit hold blocks recovery, follow [Recover one interrupted AI reservation](billing.md#recover-one-interrupted-ai-reservation). A missing provider ID alone cannot establish that the call never ran. Resolve the hold under its own approval and evidence rules before retrying the switch.

1. Run `inspect` to see the current version, pending direction, blocker descriptions and opaque operation IDs. Run `return` with that version. A protected pause can begin with abandoned work. It stays paused until every interrupted run and uncertain receipt is resolved.
2. If a Worker was interrupted, first verify it has stopped. Inspect provider state, send records, Action receipts and usage for that operation. Do not retry an uncertain effect. Wait or investigate if the outcome is unknown.
3. For an expired Action run or orphaned pending effects, copy the exact `action-run/<id>/<revision>` reference from `inspect`. After verifying the Worker stopped, use `fence-action` with that version and confirmation. Leave the outcome unknown. This invalidates the run lease and moves pending effects to uncertain status without executing them. Inspect again and verify each effect independently.
4. Only after reconciling the outcome, use `reconcile` with that version, the exact operation UUID and the explicit confirmation. You can list up to 25 comma-separated UUIDs after checking each operation independently. The entire list must match pending operations older than one hour while draining or in production. A mismatch leaves every entry intact. Age alone never authorizes removal. This does not clear an uncertain send or transfer ownership.
5. `inspect` lists uncertain Action, compose, command and placement receipts. Interrupted compose submissions, commands and placements can appear after one hour. Delay alone proves nothing about delivery. Verify the Worker has stopped and the mailbox is draining or in production. Use the current version, copy each full reference without the status in parentheses and confirm the operation.
   - For one verified receipt, use `record-outcome` with `applied` or `not-applied`. Leave unverified Action and compose receipts blocked.
   - For commands or placements whose outcomes you cannot verify, wait for all active mailbox operations to finish and for a full production deployment of the current `prod` commit to succeed. Use `retire-unknown` with 1 to 25 comma-separated `placement/...` or `command/...` references marked `retirable` in `inspect`. Leave `outcome` as `unknown`. Retirement permanently prevents retries. If any reference fails validation, the workflow records none of them.

   Both operations record the receipt version and workflow run ID. They preserve the original receipt and ownership and never replay the operation. If a receipt changes later, review it again. Rollbacks must retain the expanded `personal_gmail_reconciliation_outcome` constraint.

6. Run `inspect` again, then `return` if needed. Verify production is active and only the canonical queue resumes. If the coordinator database is unavailable restore it first. Never start another watch or consumer to work around a pause.
