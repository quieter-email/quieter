# Deploy staging from `main`

Merge feature PRs into `main` to deploy [staging](https://staging.quieter.email). To release everything tested there, [promote `main` to `prod`](#deploy-and-promote). Both branches stay in place after each release. A deployment never changes [where a Gmail mailbox is live](#switch-live-gmail-updates).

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
- Set `QUIETER_STAGING_GOOGLE_PROJECT_ID`, `QUIETER_STAGING_GOOGLE_PROJECT_NUMBER`, `GMAIL_PUBSUB_TOPIC`, `GMAIL_PUBSUB_SUBSCRIPTION` and `GMAIL_PUBSUB_PUSH_SERVICE_ACCOUNT` from the staging Google project. Set both `GMAIL_PUBSUB_PUSH_AUDIENCE` and the staging subscription’s custom OIDC audience to `https://staging.quieter.email/gmail/pubsub`. Use the `gmailPubSubIngressUrl` output from SST as the subscription’s push endpoint. Grant Gmail publish access to the staging topic. Register distinct sign-in and Gmail OAuth clients with the staging callback origins. Add each tester's Google account under test users on the staging consent screen, or publish the app. Google blocks everyone else before they reach quieter, and it [expires refresh tokens after seven days](https://developers.google.com/identity/protocols/oauth2#expiration) while the app's publishing status is Testing.
- Set `R2_BUCKET` to a name beginning with `quieter-staging-`. Leave `R2_ENDPOINT` empty to use the account default or specify `https://<account-id>.r2.cloudflarestorage.com`. Set `QUIETER_AUTH_MAIL_SENDER` to an address at the verified `staging.quieter.email` domain.
- Configure sandbox `POLAR_PRODUCT_MANAGED_ID`, `POLAR_PRODUCT_PRO_ID`, and optionally `POLAR_PRODUCT_CREDITS_ID` and `POLAR_AUTO_TOP_UP_ENABLED` for [credits](billing.md#top-up-credits), plus `SENTRY_ORG` and `SENTRY_PROJECT` for staging. Use separate analytics and monitoring projects. Automatic deployments report errors without uploading web source maps. For readable stack traces, run **Deploy staging** manually on `main` and reproduce the error on that build.
- Review the [deployment variables](../.github/workflows/staging-deploy.yml) for optional IMAP, storage, mail dispatch, telemetry and AI quota settings. Set an AI spend limit in the staging model account. The workflow enables Gmail AI, forces sandbox billing and uses retained web release slots.

Set runtime credentials in the staging SST secret store using the [secret catalog](../packages/env/src/sst-secrets.ts). Use distinct encryption keys, OAuth grants, billing tokens, R2 keys and a nonempty site password. The staging `DatabaseUrl` must point at the same host and database as the migration role. Both URLs must use `sslmode=verify-full`. SST preview validates the direct database target used by mail feedback and domain cleanup before the migration runs. Configure these additional SST secrets.

| SST secret | Value |
| --- | --- |
| `QuieterStagingDatabaseHost` | Staging database hostname |
| `QuieterGmailLiveSecret` | Random secret of at least 32 bytes, identical in production and staging. It signs staging's requests to [switch live Gmail updates](#switch-live-gmail-updates). |

Generate the shared secret once with `openssl rand -base64 32` and set it in both SST stages. Production binds it only to `MailDispatchWorker`. Staging binds it to the web app, Gmail processing and mail maintenance. This is the only secret the two environments share. Keep every other key, OAuth client and token separate. To rotate it, update both stages and redeploy both. Staging pauses live Gmail work while the values differ.

## Recover stalled mail delivery

If enrollment stalls or a dispatch event is over five minutes old, the deployment can stop after migrations and before updating the Workers. Pause promotion and check which migrations completed.

1. Set both staging variables `QUIETER_GMAIL_EVENTS_ENABLED` and `QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED` to `false`. Run **Deploy staging** on `main` with the repair and **bootstrap** off. Fallback scans resume only after the deployment applies.
2. Check staging dispatch logs and queue retries. Inspect the age and kinds of outstanding `mailDispatchEvent` rows in `quieter_staging`. Let the repaired Worker drain them. Keep pending events and enrollment records intact.
3. Keep both flags off until the signed dispatch probe and **Enable and verify staging mail delivery** pass. Verify receipt and a single expected automation with a dedicated test mailbox. Set both flags to `true` and deploy again to recheck enrollment before disabling scans.

## Approve test accounts

Staging admits only accounts whose verified email address is in the `stagingAccess` table of `quieter_staging`. The table starts empty, so nobody can sign in after the first deployment. Signing in never adds an address, and staging never checks production. Approval gives ordinary account access, including [mailboxes and connections](#connect-accounts-on-staging). It does not open Operations, which still needs a separate `platformAdmin` row.

Each session read, new sign-in, connected app token, IMAP login and team API key checks this table. Production ignores it. A team API key works only while an owner of that team is approved.

Run these statements against `quieter_staging` on the staging host with the staging migration role. Confirm `SELECT current_database();` returns `quieter_staging` first. Approve only an address the tester controls, in lowercase.

```sql
INSERT INTO "stagingAccess" ("email") VALUES ('tester@example.org');
SELECT "email", "grantedAt" FROM "stagingAccess" ORDER BY "email";
```

Use Google sign-in for the first approved account. The verified Google address must match the approved address. Changing to an unapproved address ends access.

Check the regional SES sending status. While Ireland is in the SES sandbox, managed mail reaches only [verified addresses](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html). Request production access in `eu-west-1` before sending managed mail or sign-in links to anyone else. Leave `QuieterMailApiKey` unset for bootstrap and use Google sign-in for the first approved account. Email sign-in stays disabled without this key. To enable email links, register and verify the domain of `QUIETER_AUTH_MAIL_SENDER` in the staging team that will issue the API key. Confirm that team's `mailDomain` record is ready for outbound mail. Create the team key, store it in `QuieterMailApiKey` and deploy. Keep at least one team owner approved so the key can send sign-in mail.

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

Removing the approval blocks the next request through the live router without a deployment. The other statements stop old sessions and connected apps from returning if the address is approved again. A request already running can finish, and an open live update connection can last up to five minutes. Gmail callbacks and credential access check the verified owner again. Previously queued work and managed mail may still need separate cleanup. Rotate any team API key the tester could read if another approved owner remains.

## Deploy and promote

1. Open a feature PR against `main`. After the fast checks and review, merge it to start [Deploy staging](../.github/workflows/staging-deploy.yml). Leave **bootstrap** off for an existing site. Deployments run one at a time. A superseded commit stops before migration. The nightly job runs the full **Checks** workflow on `main` outside the deployment path.
2. Confirm the deployment summary shows the expected build and tree IDs. **Verify staging** checks server health, the database, assets, public APIs, live updates and signed mail dispatch. Sign in, receive test mail and confirm a live refresh, one expected automation and isolated billing. To test Gmail processing with your own mailbox, [switch its live updates](#switch-live-gmail-updates) to staging and back.
3. Pause merges to `main` and open one release PR with base `prod` and head `main`. [Release verification](../.github/workflows/staging-release.yml) requires successful deployment and smoke checks for the exact `main` commit. It also checks that the proposed production tree matches the tested tree. Wait for the full PR and merge queue checks.
4. Merge through the production queue. Keep `main` for the next feature. A production hotfix goes through the full checks on `prod`. Merge it back into `main` through a PR and retest before promoting again.

If the proposed tree changes, deploy and test the updated `main` before retrying. If smoke checks fail, stop promotion. Revert the affected changes through a new PR to `main` or deploy a compatible forward fix. Keep applied migrations intact. Retain the queue records and previous build until recovery is verified. Do not run production web recovery scripts on staging.

### First deployment only

Leave `QUIETER_GMAIL_EVENTS_ENABLED` and `QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED` empty or set both to `false` so fallback scans keep running. Manually dispatch **Deploy staging** on `main` with **bootstrap** selected. The workflow checks that the Cloudflare account has no existing staging router before initializing three private web Workers. Later deployments update a Worker outside the live router’s current and previous slots. If publication fails, both builds remain available under the original retention policy.

[Approve the first test account](#approve-test-accounts). After the signed dispatch probe, the workflow enables the staging database producer and waits for Gmail and maintenance enrollment. Once **Enable and verify staging mail delivery** passes, set both event flags to `true` for the next deployment. That deployment checks enrollment again before removing fallback scans. If verification fails, keep both flags off, repair the staging dispatch Worker and retry without bootstrap once the router exists. Configure authenticated Gmail push delivery to the staging ingress and test with a dedicated mailbox.

## Connect accounts on staging

Any approved tester can connect any Gmail mailbox, connector, calendar or webhook on `staging.quieter.email`, and can send mail to any address. These act on real accounts. Mail sent from staging is delivered, and calendar changes and webhook posts reach their real destinations. Staging does not copy settings from production, so connect the accounts and create the rules again there.

The environments stay separate in these ways.

- `stagingAccess` decides who can sign in, and `AppSitePassword` protects the site.
- `QuieterStagingDatabaseHost` pins staging to its own database host. Staging has its own Google project, OAuth clients and encryption keys.
- Billing always uses the sandbox.
- Managed mail sends and receives only in `eu-west-1`, on `staging.quieter.email` and its subdomains.

## Switch live Gmail updates

A Gmail account can be connected in production and staging at the same time. Both can read, search and send. Only one is live. The live environment labels new mail and runs automations, so a message is never handled twice. The other refreshes its open inbox every minute.

| Google account | Where it is live | Can it switch? |
| --- | --- | --- |
| Connected in production by someone with Operations access (a `platformAdmin` row) | Production until switched | Yes, from either site |
| Connected in production by any other customer | Production | No. Staging can never take a customer's live updates. |
| Connected only on staging | Staging | No |

To switch, open the mailbox in Settings on either site and use **Live updates**. The inbox also shows a notice with **Switch here** while the other environment is live. In production, these controls appear only with Operations access. The desktop app does not show them.

1. Connect the mailbox in both environments and set up its staging rules.
2. Choose **Switch to staging** and confirm.
3. If production is still finishing work, staging starts when that work ends or its permit expires, after 16 minutes at most. A mailbox whose owner gained Operations access in the last 16 minutes also waits.
4. Send a test message. Confirm one set of labels and one automation run, on staging only.
5. Choose **Switch to production** when you finish.

### How a switch works

Production's database is the only record of who is live. `gmailLive` stores the current environment for each Google account and a number that increases with each switch. `gmailLivePermit` records work in progress. An environment takes a permit before live Gmail work and releases it afterwards. The new environment waits for permits from before the switch.

Staging asks production through `POST https://dispatch.quieter.email/gmail/live`. Each request is signed with `QuieterGmailLiveSecret` and expires within 30 seconds. Production applies the rules in the table above to every request.

The newly live environment starts from the mailbox's current Gmail position. It stores that position in `liveAfterHistoryId` and the time in `liveSince`, then closes unfinished automatic work from its earlier turn. Mail that arrived before that point still appears in the inbox, but is not labeled or automated again. This includes mail that arrives while a switch is waiting. Check those messages by hand if they matter.

### Return to production

Use **Switch to production** in production settings. This changes only production's database, so it works while the staging site, Workers or database are down. If staging stopped partway through a job, production starts once that permit expires.

Disconnecting the mailbox on staging also returns it to production. Removing the owner's Operations access returns it the next time either environment checks.

If staging cannot reach production, its settings show **Live updates unavailable** and live Gmail work waits and retries. Reading and sending still work. Check that production's `MailDispatchWorker` is healthy and that `QuieterGmailLiveSecret` matches in both stages. For the first release, deploy the migration, secret and endpoint to production before expecting staging to process live Gmail.
