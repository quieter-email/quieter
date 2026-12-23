# Deploy a staging batch

Use one protected branch per batch and one persistent staging site at `https://staging.quieter.email`. PRs into the batch run [Staging checks](../.github/workflows/staging-checks.yml). Only a trusted merge or a manual dispatch from the active branch can run [Deploy staging](../.github/workflows/staging-deploy.yml). This workflow deploys the general test environment. It does not activate a build for a personal inbox.

## Restrict access before creating the first batch

1. Land the workflows on `main` through the full release process. Restrict the Production GitHub environment to the single **branch** `main`. Remove any wildcard, tag or protected-branches policy. Move production credentials out of repository and organization secrets accessible to other branches. Keep production cloud role trust restricted to the protected production environment.
2. Create the Staging GitHub environment. Restrict it to one exact branch, such as `staging/42`. Set the **repository** variable `QUIETER_STAGING_BRANCH` to that branch. Use 1 to 64 characters after `staging/`. Start with a letter or digit. The remaining characters can also include underscores and hyphens.
3. Require PRs, up-to-date branches, trusted reviews and the `Staging checks` status on the batch branch. Block direct pushes, force pushes and unreviewed workflow, build script, permission and infrastructure changes. Restrict who can create matching branches. Anyone who can alter deployed code can use staging credentials. Do not rely on workflow checks alone to enforce this boundary.
4. Require `Staging release provenance` on `main` after the workflow is available. Keep all existing required checks and the single-PR merge queue. Changes to workflows, shared actions and the branch-policy verifier must ship through `main` first.
5. Check the two environment policies with `vp exec node scripts/verify-staging-environments.ts staging/42` using an authenticated GitHub CLI. A mismatch stops the workflow before the deployment job starts.

## Use the existing accounts and cluster

Use the existing Cloudflare account and `quieter.email` zone. Reserve `staging.quieter.email` for the app, `staging-updates.quieter.email` for live updates and `staging-dispatch.quieter.email` for mail dispatch. If using IMAP, set `IMAP_HOST` to `staging-imap.quieter.email`. Check for conflicting DNS records, custom domains and routes before bootstrap. Register OAuth redirects under `https://staging.quieter.email`. Confirm TLS before granting mailbox access.

Create a dedicated deploy token with the minimum Worker, resource and zone permissions, including zone read. If enforcing TLS 1.3 on dispatch, allow hostname TLS settings for the zone. The workflow verifies the active parent zone and all three Worker hostnames before preview and again before migrations. A token with account-wide Worker edit access can also change production. Keep deploy access restricted to trusted reviewers. Give runtime credentials access only to staging resources. Use separate Workers, Hyperdrive, R2 buckets, queues and Durable Objects.

Use the existing AWS account. Keep production in `eu-central-1` and use `eu-west-1` for staging SST state, mail transport, storage and cleanup. SES can [activate only one receiving rule set](https://docs.aws.amazon.com/ses/latest/dg/receiving-email-concepts.html) in a region. Confirm that [Ireland](https://docs.aws.amazon.com/general/latest/gr/ses.html) has no conflicting receiving setup before bootstrap. Create and activate the `quieter-staging-mail` receipt rule set in Ireland before deploying. Stop if another set is active. Grant the staging deploy role `ses:DescribeActiveReceiptRuleSet`. Both deployment and domain setup check the active set and refuse to replace it. Limit the `quieter-staging-deploy` role to staging resources, including IAM roles, SST state and secrets. Restrict its OIDC trust to audience `sts.amazonaws.com` and subject `repo:quieter-email/quieter:environment:staging`. Check the account and role with `aws sts get-caller-identity` before using SST. Use `--stage staging` and never put production values in fallback secrets. Set up manual DNS for managed mail at `staging.quieter.email` or its subdomains. Domain Connect is disabled because its provider registration targets production.

Before deploying, create the IAM permissions boundary `quieter-staging-runtime` in the shared account. Allow only the runtime permissions required by staging, including SES in `eu-west-1`, staging storage and passing the staging receipt role to SES. SST attaches it to every staging IAM user and role. Require that boundary in the deploy role's create permissions. Prevent that role from editing itself, the boundary or production resources, removing the boundary or passing other roles. Verify the policy against the preview before bootstrap.

Create an empty **logical database** named `quieter_staging` on the existing PlanetScale Postgres cluster alongside `quieter` and [`quieter_dev`](development.md). No new cluster or PlanetScale branch is needed. Use [separate application and migration roles](database-safety.md) restricted to `quieter_staging`. Verify their effective grants separately. Neither role should be able to read or change production or dev data, and the application role must not own the schema or be able to assume the migrator role. Preview checks that the two URLs use the same host and different usernames before applying migrations. Enable `vector`, `tin` and `pg_trgm` in the empty database before applying migrations with the restricted migrator. Start with test data. Use the existing cluster hostname for both staging host secrets, port 6432 for the runtime secret and 5432 for migrations. Lambda uses the pooled URL. SST configures [Hyperdrive](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-database-providers/planetscale/) with the same app role and database on direct port 5432 to avoid double pooling. Both URLs must end in `/quieter_staging?sslmode=verify-full`.

Compute, connections, storage capacity and availability are shared. Keep staging traffic small and avoid load tests. To move staging later, provision the same logical database and roles on a new cluster, pause the batch and staging jobs, transfer staging data and update both host secrets and connection URLs together. Redeploy to update Hyperdrive and verify the new target before resuming jobs. Production configuration stays unchanged.

Add the following **Staging environment secrets** to GitHub. Never store these values in workflow YAML.

| Secret | Purpose |
| --- | --- |
| `STAGING_AWS_ROLE_TO_ASSUME` | ARN of the shared account’s `quieter-staging-deploy` role |
| `STAGING_CLOUDFLARE_API_TOKEN` | Staging Workers, storage and zone management |
| `STAGING_SENTRY_AUTH_TOKEN` | Upload staging source maps |
| `STAGING_DATABASE_MIGRATION_URL` | Direct TLS Postgres URL on port 5432, database `quieter_staging` |
| `QUIETER_STAGING_DATABASE_HOST` | Expected database hostname, matching the SST secret |

Set these **Staging environment variables** in GitHub.

- Set `QUIETER_AWS_ACCOUNT_ID` and `CLOUDFLARE_DEFAULT_ACCOUNT_ID` to the existing account IDs. The workflow also uses the Cloudflare ID for R2.
- Set `QUIETER_STAGING_GOOGLE_PROJECT_ID`, `QUIETER_STAGING_GOOGLE_PROJECT_NUMBER`, `GMAIL_PUBSUB_TOPIC`, `GMAIL_PUBSUB_SUBSCRIPTION` and `GMAIL_PUBSUB_PUSH_SERVICE_ACCOUNT` from the staging Google project. Set both `GMAIL_PUBSUB_PUSH_AUDIENCE` and the staging subscription’s custom OIDC audience to `https://staging.quieter.email/gmail/pubsub`. Use the `gmailPubSubIngressUrl` output from SST as the subscription’s push endpoint. Grant Gmail publish access to the staging topic. Register distinct sign-in and Gmail OAuth clients with the staging callback origins.
- Set `R2_BUCKET` to a name beginning with `quieter-staging-`. Leave `R2_ENDPOINT` empty to use the account default or specify `https://<account-id>.r2.cloudflarestorage.com`. Set `QUIETER_AUTH_MAIL_SENDER` to an address at the verified `staging.quieter.email` domain.
- Configure sandbox `POLAR_PRODUCT_MANAGED_ID` and `POLAR_PRODUCT_PRO_ID`, plus `SENTRY_ORG` and `SENTRY_PROJECT` for staging. Use separate analytics and monitoring projects.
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

1. Set both staging variables `QUIETER_GMAIL_EVENTS_ENABLED` and `QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED` to `false`. Run **Deploy staging** on the active batch with the repair and **bootstrap** off. Fallback scans resume only after the deployment applies.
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

1. Create the active batch from current `main`. Leave `QUIETER_GMAIL_EVENTS_ENABLED` and `QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED` empty or set both to `false` for bootstrap. This keeps fallback scans running. For the first deployment only, manually dispatch **Deploy staging** against that branch with **bootstrap** selected. The workflow checks that the Cloudflare account has no existing staging router before initializing three private web Workers. Each later deployment updates only a Worker outside the live router’s current and previous slots. If publication fails, both builds remain available under the original retention policy. [Approve the first test account](#approve-test-accounts). After the signed dispatch probe, the workflow enables the staging database producer and waits for Gmail and maintenance enrollment. Only after **Enable and verify staging mail delivery** passes, set both event flags to `true` for the next deployment. That deployment checks enrollment again before removing fallback scans. If verification fails, keep both flags off, repair the staging dispatch Worker and retry without bootstrap once the router exists. Configure authenticated Gmail push delivery to the staging ingress and test with a dedicated mailbox.
2. Target feature PRs at the active batch. Merge after the fast checks and review. Deployment runs serialize. A superseded commit stops before migration. A running migration and deployment finish together. The nightly job dispatches the full **Checks** workflow against the protected batch outside the deployment path.
3. Check the deployment summary for the build and tree IDs. **Verify staging** checks server health, the database, assets, public APIs, live updates and signed mail dispatch. Manually sign in, receive test mail and confirm a live refresh, one expected automation and isolated billing. Rehearse switching only with disposable mailboxes before enrolling a real one.
4. Freeze the batch. Open one PR from that branch to `main`. [Release verification](../.github/workflows/staging-release.yml) requires a successful deployment with smoke checks for the exact head and compares its Git tree with the merge candidate. The existing production PR and merge queue checks still run in full. Direct hotfix PRs retain the existing checks.
5. After a squash merge, start a fresh branch from updated `main`. Change the staging environment branch policy and the repository variable together. Recheck the policies. Unset the repository variable when no batch is active.

If `main` advances and changes the combined tree, merge current `main` into the batch through a PR and retest it. The batch must match the workflows, shared actions and branch-policy verifier on `main`. If smoke checks fail, stop promotion. Revert the affected changes through a new batch PR or deploy a compatible forward fix. Keep applied migrations intact. Retain the queue records and previous build until recovery is verified. Do not run production web recovery scripts on staging.

## Test a personal Gmail account

Use dedicated Gmail accounts for the complete staging app. Ordinary staging accepts Google sign-in but cannot store or refresh the personal Gmail grant. To test a real mailbox, the trusted production site offers a separate inbox in Gmail settings. The owner must have Operations access in production and match the explicitly enrolled Google subject. An approved staging tester does not gain access to this inbox. This keeps the token, history cursor, watch, work queue, receipts and live connection in production.

Both the Gmail processing and mail maintenance Workers must return the expected results for sample label and Action decisions from the pinned build before a switch. Existing webhook and MCP subscriptions keep their single production delivery queue. They pause during the handoff and continue after ownership settles.

The approved build can narrow the set of label rules and Actions eligible for a message. Disable Actions that send mail, schedule reminders, snooze or run bulk jobs before switching. Both the review and the execution path check this restriction. The trusted service still calls the models and executes approved writes. This exercises a subset of a staging change. It does not expose a production inbox to every branch deployment. Personal mode uses production rules and shared history. Edits to those rules stay disabled during the handoff. The inbox shows recent threads, supports read state, labels, archive and plain text drafts, and confirms immediate sends to one recipient. Sends have no Undo Send. Test scheduling, attachments and the full staging UX on dedicated accounts.

1. Deploy the additive migration and coordinator through the protected production release process with personal access disabled. Inventory the existing watch, reconnect paths and every deployment that can write mail. Retire versions that predate the ownership checks before enrolling anyone. Deploy the current-policy router first. When enabling the subject, drain requests and background work started under the previous secret bindings before approving the first switch. Return the mailbox to production and drain it before changing the subject or restoring an older version. Enable the Gmail processing and signed mail dispatch workers first.
2. Use **Prepare personal Gmail candidate** on protected main with the exact successfully deployed staging head and a blank digest. Review the emitted bundle, including all dependencies. The Worker has no linked credentials and no public route. It can receive private message fields needed to evaluate a rule. Reject untrusted network calls, logs or storage. Dispatch again with the reviewed SHA-256. Publication requires approval on the production environment.
3. Confirm the consenting owner already has Operations access in production (a `platformAdmin` entry). A staging tester entry grants no personal access. For this owner, set the verified numeric Google subject in the production SST secret `QuieterPersonalGmailSubject` and the production environment recovery secret `QUIETER_PERSONAL_GMAIL_SUBJECT`. Set `QuieterPersonalBuildId` to the approved 40-character commit. Keep the same subject excluded on staging. Set production `QuieterStagingGmailSubjects` to the dedicated test list. Apply the protected production release. The service binding is pinned until the next approved release.
4. Sign in to production as that owner. In Gmail settings check the mailbox, build, automatic processing, labels, Actions and connected destinations. During this session, changed team defaults, membership or label rules can only narrow those approvals. Return to production and review again to expand them. Resolve blockers in the active app. Confirm **Switch to staging**. While switching, writes pause and ingestion continues. If work was still active, check the status and confirm again after it finishes. Returning to production immediately stops new staging work, even if a job still holds a lease. Existing work must finish or be reconciled before the return completes. Returning to production during an unfinished outbound switch cancels the pause. Signing in, opening a second tab or merging a PR never changes ownership.
5. Exercise a disposable account first. Replay a notification, repeat an Action, try a stale write, race a switch, disconnect the candidate and verify one receipt, no team AI charge, and a working production return. Check live updates in both views and desktop reminder deduplication. No personal mode activation until this passes on the deployed infrastructure.
6. Return to production and verify the owner and pending work before changing or removing the pin. Retain the old Worker through the recovery window. Real sends, connector changes and other effects are not undone by a return. Personal AI accounting reserves up to $1 per team over a rolling 24 hours. Settled calls use their actual cost. An unresolved call keeps its reservation. An untouched Action may wait for credit, but a started Action that runs out of time requires review. Keep a provider-side spending limit since an individual call can exceed its estimated cost.

## Recover a switch

Use **Return to production** in production settings even if the staging site or database is unavailable. If that path is unavailable, run [Recover personal Gmail](../.github/workflows/personal-gmail-recovery.yml) on current protected main, with production approval. This requires the existing direct migration URL and the enrolled subject. Restore the matching subject before recovery if it was removed. Revoking Operations access hides the settings and pauses personal staging. If the owner was still in production when access was revoked, the next production admission cancels the unfinished switch to staging. The protected workflow can still return the mailbox to production after revocation. Keep production Mail Dispatch enabled and its Gmail processing binding healthy. If dispatch is disabled, ownership stays paused until the switch can queue a wake. Restore dispatch and repeat the return. A queued wake waits for the processing Worker to accept it. The protected workflow relies on the dispatch repair job, which runs every five minutes. A revoked Gmail grant still requires reconnection in production before sync can resume. Protected recovery keeps previously scheduled reminders and their pending jobs intact for the production clock. It waits for active reminder leases. Personal staging cannot create or reschedule reminders.

If an AI credit hold blocks recovery, follow [Recover one interrupted AI reservation](billing.md#recover-one-interrupted-ai-reservation). A missing provider ID alone cannot establish that the call never ran. Resolve the hold under its own approval and evidence rules before retrying the switch.

1. Run `inspect` to see the current version, pending direction, blocker descriptions and opaque operation IDs. Run `return` with that version. A protected pause can begin with abandoned work. It stays paused until every interrupted run and uncertain receipt is resolved.
2. If a Worker was interrupted, first verify it has stopped. Inspect provider state, send records, Action receipts and usage for that operation. Do not retry an uncertain effect. Wait or investigate if the outcome is unknown.
3. For an expired Action run or orphaned pending effects, copy the exact `action-run/<id>/<revision>` reference from `inspect`. After verifying the Worker stopped, use `fence-action` with that version and confirmation. Leave the outcome unknown. This invalidates the run lease and moves pending effects to uncertain status without executing them. Inspect again and verify each effect independently.
4. Only after reconciling the outcome, use `reconcile` with that version, the exact operation UUID and the explicit confirmation. You can list up to 25 comma-separated UUIDs after checking each operation independently. The entire list must match pending operations older than one hour while draining or in production. A mismatch leaves every entry intact. Age alone never authorizes removal. This does not clear an uncertain send or transfer ownership.
5. For an uncertain Action, Gmail compose, mailbox command or placement receipt, confirm the provider outcome independently. An interrupted compose submission, placement or dispatched command can appear in `inspect` after one hour. That delay alone proves nothing about delivery. Verify the Worker has stopped and the mailbox is draining or already in production before recording its outcome. Copy just the receipt reference, without the parenthesized status. Use `record-outcome` only with the full receipt reference from `inspect`, the current version and a verified `applied` or `not-applied` result. The workflow records the reviewed receipt version and run ID. It leaves the original receipt intact and never replays the operation. Any change to that receipt requires fresh review. Leave unknown outcomes blocked.
6. Run `inspect` again, then `return` if needed. Verify production is active and only the canonical queue resumes. If the coordinator database is unavailable restore it first. Never start another watch or consumer to work around a pause.
