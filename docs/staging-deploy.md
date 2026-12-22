# Deploy a staging batch

Use one protected branch per batch and one persistent staging site at the root of your staging domain. PRs into the batch run [Staging checks](../.github/workflows/staging-checks.yml). Only a trusted merge or a manual dispatch from the active branch can run [Deploy staging](../.github/workflows/staging-deploy.yml). This workflow deploys the general test environment. It does not activate a build for a personal inbox.

## Restrict access before creating the first batch

1. Land the workflows on `main` through the full release process. Restrict the Production GitHub environment to the single **branch** `main`. Remove any wildcard, tag or protected-branches policy. Move production credentials out of repository and organization secrets accessible to other branches. Keep production cloud role trust restricted to the protected production environment.
2. Create the Staging GitHub environment. Restrict it to one exact branch, such as `staging/42`. Set the **repository** variable `QUIETER_STAGING_BRANCH` to that branch. Use 1 to 64 characters after `staging/`. Start with a letter or digit. The remaining characters can also include underscores and hyphens.
3. Require PRs, up-to-date branches, trusted reviews and the `Staging checks` status on the batch branch. Block direct pushes, force pushes and unreviewed workflow, build script, permission and infrastructure changes. Restrict who can create matching branches. Anyone who can alter deployed code can use staging credentials. Do not rely on workflow checks alone to enforce this boundary.
4. Require `Staging release provenance` on `main` after the workflow is available. Keep all existing required checks and the single-PR merge queue. Changes to workflows, shared actions and the branch-policy verifier must ship through `main` first.
5. Check the two environment policies with `vp exec node scripts/verify-staging-environments.ts staging/42` using an authenticated GitHub CLI. A mismatch stops the workflow before the deployment job starts.

## Configure isolated resources

Use a separate AWS account in `eu-central-1` for SST state, mail transport, domain cleanup and storage. Restrict the staging OIDC role to the audience `sts.amazonaws.com` and subject `repo:quieter-email/quieter:environment:staging`. Check the account ID with `aws sts get-caller-identity` before using any SST command. Never share the SES receiving account or domains with production. Set up test domains with manual DNS records. Staging disables one-click Domain Connect setup, templates and callbacks because the provider registration targets production.

Use a separate Cloudflare account and an independent DNS zone that you control. Set the Staging environment variable `QUIETER_STAGING_DOMAIN` to its lowercase bare DNS name, such as `example.org`. Omit the scheme, path, port and trailing dot. The workflow rejects `quieter.email`, `quieter.dev` and their subdomains. Scope the staging token to the staging account and zone only, including zone read access. The workflow checks that the zone is active in that account before SST preview and again before migrations.

Host the app at the zone root, live updates on `updates.<zone>` and mail dispatch on `dispatch.<zone>`. Register OAuth callbacks for the root HTTPS origin. Choose an IMAP host under the same zone if enabled. Confirm DNS and TLS for these hosts before granting mailbox access.

Use separate R2, Hyperdrive, queue and Durable Object resources. Create a fresh `quieter_staging` database with [separate application and migration roles](database-safety.md). Install the `vector` extension before running historical migrations, which create vector columns. Do not copy production data.

Add the following **Staging environment secrets** to GitHub. Never store these values in workflow YAML.

| Secret | Purpose |
| --- | --- |
| `STAGING_AWS_ROLE_TO_ASSUME` | Staging OIDC deploy role ARN |
| `STAGING_CLOUDFLARE_API_TOKEN` | Staging Workers, storage and zone management |
| `STAGING_SENTRY_AUTH_TOKEN` | Upload staging source maps |
| `STAGING_DATABASE_MIGRATION_URL` | Direct TLS Postgres URL on port 5432, database `quieter_staging` |
| `QUIETER_STAGING_DATABASE_HOST` | Expected database hostname, matching the SST secret |

Set these **Staging environment variables** in GitHub.

- Provide the expected account IDs as `QUIETER_STAGING_AWS_ACCOUNT_ID`, `QUIETER_PRODUCTION_AWS_ACCOUNT_ID`, `QUIETER_STAGING_CLOUDFLARE_ACCOUNT_ID` and `QUIETER_PRODUCTION_CLOUDFLARE_ACCOUNT_ID`. The two accounts must differ for each provider.
- Set `QUIETER_STAGING_GOOGLE_PROJECT_ID`, `QUIETER_STAGING_GOOGLE_PROJECT_NUMBER`, `GMAIL_PUBSUB_TOPIC`, `GMAIL_PUBSUB_SUBSCRIPTION`, `GMAIL_PUBSUB_PUSH_AUDIENCE` and `GMAIL_PUBSUB_PUSH_SERVICE_ACCOUNT` from the staging Google project. Use a staging push subscription. Grant Gmail publish access to the staging topic. Register distinct sign-in and Gmail OAuth clients with the staging callback origins.
- Set `R2_ACCOUNT_ID` to the staging Cloudflare account. Set `R2_BUCKET` to a name beginning with `quieter-staging-`. Leave `R2_ENDPOINT` empty to use the account default or specify `https://<staging-account-id>.r2.cloudflarestorage.com`. Set `QUIETER_AUTH_MAIL_SENDER` to an address at the verified staging zone root.
- Configure sandbox `POLAR_PRODUCT_MANAGED_ID` and `POLAR_PRODUCT_PRO_ID`, plus `SENTRY_ORG` and `SENTRY_PROJECT` for staging. Use separate analytics and monitoring projects.
- Review the [deployment variables](../.github/workflows/staging-deploy.yml) for optional IMAP, storage, mail dispatch, telemetry and AI quota settings. Set an AI spend limit in the staging model account. The workflow enables Gmail AI, forces sandbox billing and uses retained web release slots.

Set runtime credentials in the staging SST secret store using the [secret catalog](../packages/env/src/sst-secrets.ts). Use distinct encryption keys, OAuth grants, billing tokens, R2 keys and a nonempty site password. The staging `DatabaseUrl` must point at the same host and database as the migration role. Both URLs must use `sslmode=verify-full`. SST preview validates the direct database target used by mail feedback and domain cleanup before the migration runs. Configure these additional SST secrets.

| SST secret | Value |
| --- | --- |
| `QuieterStagingDatabaseHost` | Staging database hostname |
| `QuieterStagingGmailSubjects` | Comma-separated verified subjects of dedicated test accounts |
| `QuieterPersonalGmailSubject` | Excluded personal Gmail subject. Keep it out of the test list. |
| `QuieterStagingRecipients` | Comma-separated approved test addresses |
| `QuieterStagingConnectorAccounts` | Optional approved `provider:providerAccountId` entries |
| `QuieterStagingWebhookSha256` | Optional lowercase SHA-256 digests of canonical test webhook URLs |

Use dedicated test workspaces. Leave external connector and webhook permissions empty until their destinations are verified. Reserve the same dedicated Gmail subjects in production before connecting them to staging.

## Approve test accounts

Staging admits only accounts whose verified email address is in the `stagingAccess` table of `quieter_staging`. The table starts empty, so nobody can sign in after the first deployment. Signing in never adds an address, and staging never checks production. Approval gives ordinary account access. It does not open Operations, which still needs a separate `platformAdmin` row.

Each session read, new sign-in, connected app token, IMAP login and team API key checks this table. Production ignores it. A team API key works only while an owner of that team is approved.

Run these statements against `quieter_staging` on the staging host with the staging migration role. Confirm `SELECT current_database();` returns `quieter_staging` first. Approve only an address the tester controls, in lowercase.

```sql
INSERT INTO "stagingAccess" ("email") VALUES ('tester@example.org');
SELECT "email", "grantedAt" FROM "stagingAccess" ORDER BY "email";
```

Use Google sign-in for the first approved account. The verified Google address must match the approved address. Changing to an unapproved address ends access.

To enable email links, register and verify the domain of `QUIETER_AUTH_MAIL_SENDER` in the staging team that will issue the API key. Confirm that team's `mailDomain` record is ready for outbound mail. Create the team key, store it in `QuieterMailApiKey`, add each tester's address to `QuieterStagingRecipients` and deploy. Keep at least one team owner approved so the key can send sign-in mail.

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

Removing the approval blocks the next request on both retained web builds without a deployment. The other statements stop old sessions and connected apps from returning if the address is approved again. A request already running can finish, and an open live update connection can last up to five minutes. Gmail callbacks and credential access check the verified owner again. Previously queued work and managed mail may still need separate cleanup. Rotate any team API key the tester could read if another approved owner remains. Remove the address from `QuieterStagingRecipients` at the next deployment.

## Deploy and promote

1. Create the active batch from current `main`. For the first deployment only, manually dispatch **Deploy staging** against that branch with **bootstrap** selected. The workflow checks that the Cloudflare account has no existing staging router before initializing three private web Workers. Each later deployment updates only a Worker outside the live router’s current and previous slots. If publication fails, both builds remain available under the original retention policy. [Approve the first test account](#approve-test-accounts). Configure authenticated Gmail push delivery to the staging ingress and test with a dedicated mailbox.
2. Target feature PRs at the active batch. Merge after the fast checks and review. Deployment runs serialize. A superseded commit stops before migration. A running migration and deployment finish together. The nightly job dispatches the full **Checks** workflow against the protected batch outside the deployment path.
3. Check **Verify staging** for the build and tree IDs. It checks server health, the database, assets, public APIs, live updates and signed mail dispatch. Manually sign in, receive test mail and confirm a live refresh, one expected automation and isolated billing. Rehearse switching only with disposable mailboxes before enrolling a real one.
4. Freeze the batch. Open one PR from that branch to `main`. [Release verification](../.github/workflows/staging-release.yml) requires a successful deployment with smoke checks for the exact head and compares its Git tree with the merge candidate. The existing production PR and merge queue checks still run in full. Direct hotfix PRs retain the existing checks.
5. After a squash merge, start a fresh branch from updated `main`. Change the staging environment branch policy and the repository variable together. Recheck the policies. Unset the repository variable when no batch is active.

If `main` advances and changes the combined tree, merge current `main` into the batch through a PR and retest it. The batch must match the workflows, shared actions and branch-policy verifier on `main`. If smoke checks fail, stop promotion. Revert the affected changes through a new batch PR or deploy a compatible forward fix. Keep applied migrations intact. Retain the queue records and previous build until recovery is verified. Do not run production web recovery scripts on staging.

## Test a personal Gmail account

Use dedicated Gmail accounts for the complete staging app. Ordinary staging accepts Google sign-in but cannot store or refresh the personal Gmail grant. To test a real mailbox, the trusted production site offers a separate inbox in Gmail settings. The owner must have Operations access in production and match the explicitly enrolled Google subject. An approved staging tester does not gain access to this inbox. This keeps the token, history cursor, watch, work queue, receipts and live connection in production.

The approved build can narrow the set of label rules and Actions eligible for a message. Disable Actions that send mail, schedule reminders, snooze or run bulk jobs before switching. Both the review and the execution path check this restriction. The trusted service still calls the models and executes approved writes. This exercises a subset of a staging change. It does not expose a production inbox to every branch deployment. Personal mode uses production rules and shared history. Edits to those rules stay disabled during the handoff. The inbox shows recent threads, supports read state, labels, archive and plain text drafts, and confirms immediate sends to one recipient. Sends have no Undo Send. Test scheduling, attachments and the full staging UX on dedicated accounts.

1. Deploy the additive migration and coordinator through the protected production release process with personal access disabled. Inventory the existing watch, reconnect paths and every deployment that can write mail. Retire versions that predate the ownership checks before enrolling anyone. Enable the Gmail processing and signed mail dispatch workers first.
2. Use **Prepare personal Gmail candidate** on protected main with the exact successfully deployed staging head and a blank digest. Review the emitted bundle, including all dependencies. The Worker has no linked credentials and no public route. It can receive private message fields needed to evaluate a rule. Reject untrusted network calls, logs or storage. Dispatch again with the reviewed SHA-256. Publication requires approval on the production environment.
3. Confirm the consenting owner already has Operations access in production (a `platformAdmin` entry). A staging tester entry grants no personal access. For this owner, set the verified numeric Google subject in the production SST secret `QuieterPersonalGmailSubject` and the production environment recovery secret `QUIETER_PERSONAL_GMAIL_SUBJECT`. Set `QuieterPersonalBuildId` to the approved 40-character commit. Keep the same subject excluded on staging. Set production `QuieterStagingGmailSubjects` to the dedicated test list. Apply the protected production release. The service binding is pinned until the next approved release.
4. Sign in to production as that owner. In Gmail settings check the mailbox, build, labels, Actions and connected destinations. Resolve blockers in the active app. Confirm **Switch to staging**. While switching, writes pause and ingestion continues. If work was still active, check the status and confirm again after it finishes. Returning to production during an unfinished outbound switch cancels the pause. Signing in, opening a second tab or merging a PR never changes ownership.
5. Exercise a disposable account first. Replay a notification, repeat an Action, try a stale write, race a switch, disconnect the candidate and verify one receipt, no team AI charge, and a working production return. Check live updates in both views and desktop reminder deduplication. No personal mode activation until this passes on the deployed infrastructure.
6. Return to production and verify the owner and pending work before changing or removing the pin. Retain the old Worker through the recovery window. Real sends, connector changes and other effects are not undone by a return. Personal AI accounting reserves up to $1 per team over a rolling 24 hours. Settled calls use their actual cost. An unresolved call keeps its reservation. An untouched Action may wait for credit, but a started Action that runs out of time requires review. Keep a provider-side spending limit since an individual call can exceed its estimated cost.

## Recover a switch

Use **Return to production** in production settings even if the staging site or database is unavailable. If that path is unavailable, run [Recover personal Gmail](../.github/workflows/personal-gmail-recovery.yml) on current protected main, with production approval. This requires the existing direct migration URL and the enrolled subject. Restore the matching subject before recovery if it was removed. Revoking Operations access hides the settings and pauses personal staging. The protected workflow can still return the mailbox to production after revocation.

1. Run `inspect` to see the current version, pending direction, blocker descriptions and opaque operation IDs. Run `return` with that version. It uses the same coordinator and checks as the browser.
2. If a Worker was interrupted, first verify it has stopped. Inspect provider state, send records, Action receipts and usage for that operation. Do not retry an uncertain effect. Wait or investigate if the outcome is unknown.
3. Only after reconciling the outcome, use `reconcile` with that version, the exact operation UUID and the explicit confirmation. It can clear one operation older than one hour while draining or in production. Age alone never authorizes removal. This does not clear an uncertain send or transfer ownership.
4. For an uncertain Action or Gmail compose receipt, confirm the provider outcome independently. Use `record-outcome` only with the full receipt reference from `inspect`, the current version and a verified `applied` or `not-applied` result. The workflow records the reviewed receipt version and run ID. It leaves the original receipt intact and never replays the operation. Any change to that receipt requires fresh review. Leave unknown outcomes blocked.
5. Run `inspect` again, then `return` if needed. Verify production is active and only the canonical queue resumes. If the coordinator database is unavailable restore it first. Never start another watch or consumer to work around a pause.
