# Development

For a local evaluation without shared accounts, follow [Try Quieter on your machine](self-hosting.md). The instructions below cover team development.

## Prerequisites

Agent debugging access has separate requirements from the application runtime. Run `vp run agent:doctor` with the connectors needed for your task and complete their read probes. Local Sentry and PostHog capture stays off by default. See [Agent tooling](agent-tooling.md).

- Vite+ (`vp`), which manages the pinned Node runtime and dependency installs
- Git
- Access to the allowlisted PlanetScale `quieter_dev` logical database
- AWS SSO access when loading development SST Secrets
- OAuth and provider credentials for integrations you want to test

Normal development uses `quieter_dev` on the existing PlanetScale cluster, with its exact hostname pinned by `QUIETER_LOCAL_PLANETSCALE_HOST`. It has separate data and database roles but shares compute, storage capacity, and availability with production. Do not provision another paid branch/cluster for development. Loopback PostgreSQL remains supported for optional disposable tests; it is not a daily prerequisite. Arbitrary hosted databases and the production `quieter` logical database remain rejected.

See [Development integration plan](development-integrations.md) for the accepted provider setup, shared-Gmail ownership rules, secret handling, and work still needed for complete local feature coverage.

See [OAuth connectors](oauth-connectors.md) for Notion, Todoist, ClickUp, Outlook Calendar and OneDrive registration, development secrets and manual acceptance steps.

## Install

The web app uses Cloudflare's beta `cf` Vite plugin with `apps/web/cloudflare.config.ts`. The background runtime uses native multi-config `wrangler dev` with `packages/cloudflare/wrangler.local.jsonc` and `wrangler.processing.local.jsonc`, retaining shared `.wrangler/state` persistence. SST remains the deployment authority. The separate `wrangler.types.jsonc` fixture serves Worker type generation and tests. Type generation explicitly loads the empty `packages/cloudflare/wrangler.types.env` fixture, keeping its output independent of local `.dev.vars` files. Run `vp exec sst install` after dependency installation to generate infrastructure types. The updated `cf` delegate launcher works on Windows without a patch. Worker tests run on Vitest 5 via `@cloudflare/vitest-plugin`.

Dependency installation checks peers strictly and does not auto-install optional integration trees. Declare required peers in the consuming workspace. The Vite peer-version exception maps the pinned Vite+ core alias; update it with Vite+. Run `vp pm audit` when updating dependencies, and upgrade related authentication or Cloudflare packages together.

```bash
git clone https://github.com/quieter-email/quieter.git
cd quieter
vp install --frozen-lockfile
cp .env.example .env.local
```

On Windows PowerShell, use this copy command:

```powershell
Copy-Item .env.example .env.local
```

Use the Linux commands inside WSL if you develop there. Install Vite+ and sign in to the development AWS profile in the same environment where you run the commands. SST also supports native Windows in beta. See [SST CLI platform support](https://sst.dev/docs/reference/cli/).

Keep production database credentials and persistent queue endpoints out of `.env.local`. Run `vp run env:doctor` after editing `.env.local`. It rejects unknown remote databases, production-shaped background infrastructure, and non-sandbox Polar credentials.

## Development database

Use the dev application role through PgBouncer for `DATABASE_URL` and the dev migrator role through the direct endpoint for `DATABASE_MIGRATION_URL`. Set `QUIETER_LOCAL_PLANETSCALE_HOST` to the exact approved hostname before pulling secrets. The template pins `eu-central-1.pg.psdb.cloud` for the shared `quieter_dev` database. Confirm the hostname with your development database administrator if your approved access uses a different endpoint.

```text
DATABASE_URL=postgresql://app:password@your-host.pg.psdb.cloud:6432/quieter_dev?sslmode=verify-full
DATABASE_MIGRATION_URL=postgresql://migrator:password@your-host.pg.psdb.cloud:5432/quieter_dev?sslmode=verify-full
QUIETER_DEPLOYMENT_ENV=local
QUIETER_LOCAL_PLANETSCALE_HOST=your-host.pg.psdb.cloud
```

The local guards accept only that exact host, the `quieter_dev` database, TLS verification, port 6432 for application traffic, and port 5432 for migrations. The production `quieter` database is always rejected locally.

Sign in to the development AWS profile and replace `local-yourname` with your assigned SST development stage. The pull command builds its environment package before loading secrets, so it works directly after dependency installation. Check the resulting environment, apply committed migrations, and start the web app and public site:

```bash
vp run secrets:dev pull local-yourname
vp run env:doctor
vp run db:migrate
vp run dev
```

`db:push` is reserved for disposable local databases. Normal schema changes require a committed Drizzle migration.

## Environment

Start with `.env.example`. Environment variables are validated by `@quieter/env`:

- `@quieter/env/client`: browser-visible `VITE_*` values
- `@quieter/env/public`: shared public values
- `@quieter/env/server`: web and package runtime values
- `@quieter/env/sst`: SST deployment requirements
- `@quieter/env/deployment`: production deployment requirements

Local development requires only the values needed by the paths you exercise. Important groups:

- `DATABASE_URL`: loopback PostgreSQL or the explicitly allowlisted PlanetScale `quieter_dev` app role on port 6432
- `DATABASE_MIGRATION_URL`: the PlanetScale `quieter_dev` migrator role on direct port 5432; optional on loopback, where migration commands fall back to `DATABASE_URL`
- Better Auth: application URL and secret
- Auth email mode: `QUIETER_AUTH_MAIL_MODE=console` prints local auth links without managed mail
- Google identity OAuth: identity-only sign-in
- Google Gmail OAuth: mailbox authorization for Google sign-in and reconnect, with Google Calendar permissions on the same grant
- Gmail credential encryption keys
- OpenRouter: chat and mailbox AI features
- SST: development Secret links and local process startup
- Polar: checkout and subscription flows
- PostHog, Sentry, and logo.dev: optional integrations

### AI provider privacy

Use two distinct budget-limited OpenRouter development keys. Disable prompt logging, model training and publication on both. Never reuse either key in production.

- `OpenrouterApiKey` (`OPENROUTER_API_KEY`) allows retention only for abuse prevention. Allow Safety Retention for routes that support it. Do not enforce ZDR globally on this key. Quieter requests `zdr: true` and `data_collection: "deny"` except for Claude Opus 5.6 and Fable 5.2. Those releases require [Anthropic's safety monitoring](https://support.claude.com/en/articles/15425695-covered-models). They use only Anthropic, deny data collection and disable fallback.
- `OpenrouterStrictApiKey` (`OPENROUTER_STRICT_API_KEY`) must have an [OpenRouter guardrail](https://openrouter.ai/docs/guides/routing/provider-selection) that enforces **ZDR only** for every model group. Disable Safety Retention for every group, including Google, OpenAI and Other. Use only provider accounts with matching policies. The request flag alone permits safety retention. A missing or duplicate key blocks strict requests.

Before release, apply the additive migration and provision the strict SST secret. Verify the guardrail with synthetic prompts. A strict request for a model with only safety-retention endpoints must fail, and a model with an eligible endpoint must succeed. In Settings under AI and memories, turn off Allow safety retention. Check both the picker and `/model`. They use active tool-capable [endpoints](https://openrouter.ai/api/v1/endpoints/zdr) with `safety_retention: false`. Auto and saved selections that no longer qualify use an eligible model. The guardrail applies even during catalog changes and to background requests.

Interactive chat uses concrete model IDs in `chat-models.ts`. `QuieterChatModel` chooses Auto. Older IDs and family aliases resolve to their corresponding picker choices. Gemini Helium is the default for chat. Existing Gemini 4 Hydrogen, Flash and Flash Lite chat selections resolve to Helium. Flash Lite remains the configured default for background tasks.

If an existing chat or background secret names a retired model, Quieter uses the corresponding default until the secret is updated. Chat requests from older tabs use Auto when they reference a retired model.

## Running

For the SST-managed local session, sign in to the development AWS profile and run:

```bash
vp run dev:sst --stage local-leander
```

Use your own `local-<name>` stage on another machine. `sst.local.config.ts` registers only development Secret links and a DevCommand, then starts both local runtimes through Vite+. It rejects production stage names and ordinary deployment. It creates no managed-mail resources, cloud Workers or paid database branches. The linked-secret bootstrap refreshes the ignored local cache before startup. `dev:cloud` is an alias for this command. Stop any separately running web/background sessions first.

To start the web app and public site using the existing local secret cache:

```bash
vp run dev
```

This starts the app Worker on `http://localhost:3000` and the public site Worker on `http://localhost:3001`. The app redirects public pages to the site in development. The site sends waitlist form requests to the app and links back to the app for preview access. Vite starts the Mail API and MCP Workers alongside the app and forwards their endpoints through port 3000. Run `vp exec node scripts/check-deployment.ts http://localhost:3000 --public-apis` to check the REST specification and MCP OAuth challenge. Vite validates the development database destination before serving. Use `vp run dev:full` to add the background Workers on port 8787.

`dev:prepare` generates ignored `packages/cloudflare/.dev.vars` for both background Workers from the validated local settings. The web plugin reads workspace `.env.local` and resolves declared secret bindings through `@quieter/env`. Preparation excludes migration credentials and supplies the linked live-sync signing secret. Restart both runtimes after changing secrets or Worker bindings. A Vite hot reload alone does not refresh a separate Wrangler process.

```bash
vp run dev:setup
vp run dev:full
# In another terminal, for real Gmail notifications:
vp run dev:pubsub
# Explicit scheduled-handler invocations:
vp run dev:trigger health
vp run dev:trigger maintenance
vp run dev:trigger mail-recovery
vp run dev:trigger importance
vp run dev:trigger actions
vp run dev:trigger reminders
vp run dev:trigger snooze
```

The local gateway handles Gmail notifications, realtime updates, managed-mail fixtures, and manual maintenance. The auxiliary Gmail processor receives complete jobs through the same private service binding as production. Only the gateway exposes a loopback HTTP port. Local maintenance uses manual triggers, not an automatically running cron. The Pub/Sub bridge uses `gcloud auth print-access-token`, pulls one message at a time from its own subscription, extends the acknowledgment deadline during handoff, and acknowledges after the gateway durably queues the notification. The queue handler and processor run independently of that HTTP request. See [Gmail background processing](gmail-processing.md) for retries, recovery, and manual verification.

Important classification has a manual maintenance trigger. Use `vp run dev:trigger importance` to process pending incoming mail with development model credentials and billing controls. See [Mail importance](mail-importance.md) for classification, manual overrides, and privacy rules. The trigger preserves Gmail watch ownership and provider data.

AI actions use `vp run dev:trigger actions` to drain one queued incoming-mail or manual run. Select **New AI action** in **Automations**, then ingest fresh fixture mail. The command uses the same authorization, usage controls, and effect journal as scheduled maintenance. See [Action specifications](action-specifications.md#development-walkthrough) for exact account mentions, private results, draft review, and uncertain-effect recovery.

Reminder maintenance uses `vp run dev:trigger reminders` to process deadline suggestions, condition reviews, and missed clock wakes. The local Worker retains Durable Object alarms and SQLite state in `.wrangler/state`; PostgreSQL stores reminders and their durable jobs in `quieter_dev`. See [Personal mailbox reminders](reminders.md) for scheduling and notification limits.

Mail Snooze uses the same web and background startup. Use `vp run dev:trigger snooze` to reconcile missed wakes through the authenticated local gateway. Both runtimes need the existing development signing secret, and the background callback must reach the web app's configured `BETTER_AUTH_URL`. Restart the background Worker after a binding change. Native alarms persist in `.wrangler/state`; a browser-only preview saves its deadline but does not run an automatic return. See [Mail Snooze](mail-snooze.md) for exact-set recovery, source membership and disposable verification interfaces.

Shared Gmail accounts default to `QUIETER_LOCAL_PROVIDER_MODE=observe` and `QUIETER_LOCAL_GMAIL_WATCH_OWNER=production`. Mail reads and AI results stored in `quieter_dev` work in this mode. Gmail, Calendar and Linear writes are rejected server-side. Auto-label classification is saved without applying labels. Write tests require a dedicated mailbox or a verified ownership handoff, plus the explicit Gmail account allowlist. Never start a competing consumer on the production subscription.

Write controls are independent. Gmail verifies the access token's actual mailbox against `QUIETER_LOCAL_GMAIL_WRITE_ACCOUNTS`. Calendar verifies the primary calendar against `QUIETER_LOCAL_CALENDAR_WRITE_ACCOUNTS`. Linear additionally requires `QUIETER_LOCAL_LINEAR_WRITES=true`. All require `QUIETER_LOCAL_PROVIDER_MODE=write`. Enabling Gmail tests alone leaves Calendar and Linear writes blocked.

### Check the public site locally

1. In a fresh browser profile, open `http://localhost:3000/home`. Confirm that you land on the public site on port 3001. Check that the page and its assets load, the section links reach their targets, and the footer links open Contact, About, Privacy, Terms, and Cookies. Repeat the navigation at a phone width.
2. Click the preview access link. Confirm that it hands off to the app on port 3000 and reaches sign-in. `vp run dev` bypasses the password gate. Use an authorized preview environment with the gate enabled to verify wrong-password feedback, a successful unlock, and return to the requested app page.
3. Use the footer's consent preferences to decline optional measurement. Reload and verify the preference persists. With development telemetry explicitly enabled, check the browser's Network tab for measurement requests before and after granting consent. Return the local integration to its disabled default afterward.
4. With JavaScript enabled, submit an empty field and a malformed email in each waitlist form. Confirm that browser validation prevents submission. For a valid submission, first switch to a migrated disposable loopback database. Submit a synthetic address, check that `POST /api/waitlist` goes through port 3001, and verify pending and success feedback beside the form. Repeat with the same address and confirm only one signup. Pause intake in the disposable environment and verify the paused message. Use the browser's offline setting to verify that a failed request shows retry feedback and preserves the address.
5. Disable JavaScript and repeat a valid submission in both forms against the disposable database. Confirm that the native POST returns to the originating form with server-rendered feedback. Re-enable JavaScript after the check.

The production `--site-only` probe checks HTML and assets through the release router. It requires the production router header and rejects redirects, including the development redirect from port 3000 to port 3001.

### Reusing accounts across environments

The same Google account can connect to local, staging and production with separate OAuth clients, credentials, databases and Pub/Sub subscriptions. Each environment keeps its own sync cursor, AI results, app preferences and jobs. Google mail, labels, drafts, sent messages and calendars remain shared external data. Sending a message or marking it read locally changes the real mailbox visible in production.

Keep production as the watch owner while local and staging observe the same topic through their own subscriptions. Pub/Sub consumers on different subscriptions each receive a copy; consumers on the same subscription compete. Watch ownership and permission to modify mail are separate decisions. If a test account has no active production watch, explicitly hand watch renewal to local for that account before testing notifications.

For a temporary write handoff, first verify the other environment has stopped authorizing that account and its running jobs have drained. Then allow only the selected test address locally. Do not use the current Remove mailbox action as a pause: it deletes the mailbox row and cascades through saved app data. A mailbox already requiring reconnection can stay in production as a preserved record; do not reconnect it there during local write tests. Return local to observation mode before reconnecting production.

These controls do not implement a distributed ownership lock. Future staging needs the same default observation policy and an explicit shared ownership mechanism before automatic switching is safe. Merely setting a local flag does not pause production. Calendar ownership must be checked separately from Gmail because its credentials and automation are independent.

Google documents the [Gmail watch lifecycle](https://developers.google.com/workspace/gmail/api/guides/push) and [Pub/Sub subscription delivery](https://docs.cloud.google.com/pubsub/docs/subscription-overview).

## Development secrets

Keep AWS SSO selection in ignored `.env.sst.local`. The established stage is `local-leander`; use your own `local-<name>` stage for a different credential set.

```bash
vp run secrets:dev pull local-leander
vp run env:doctor
vp run dev:prepare
# After adding or rotating development credentials locally:
vp run secrets:dev push local-leander
```

The helper rejects production/fallback stages, verifies both database URLs, and suppresses secret values. SST is the persistent secret store; ignored `.env.local` and `.dev.vars` are runtime caches. The application and Worker caches never receive the migration URL from `dev:prepare`. The web bootstrap still reads `.env.local` to validate the migration destination, but application database access uses only `DATABASE_URL`.

## Polar and telemetry tests

Polar uses its existing sandbox catalog. Set `QUIETER_LOCAL_BILLING_BYPASS=false` to exercise checkout, credits and entitlements. Local customer/member external identifiers are prefixed with `local:`. New subscription metadata identifies the environment; local webhook processing ignores subscriptions without local metadata.

Cloudflare gives a workspace-root `.dev.vars` file precedence over `.env.local` when that ignored file exists. Keep its development billing settings in sync before testing. Run `vp run dev:prepare`, restart the web runtime, and verify that Personal Billing shows a real sandbox subscription and usage rather than the unlimited local override. Both files must keep `POLAR_SANDBOX=true` and development-only credentials.

On Windows, `vp run dev:polar` starts a WSL loopback relay on port 4300 and the official Polar CLI. On macOS and Linux, the same command runs the locally installed Polar CLI directly against port 3000. Select Sandbox and the development organization. The relay forwards only `/api/auth/polar/webhooks` to Windows port 3000, preserving the signed bytes and signature headers. The distinct ports prevent WSL's automatic localhost forwarding from taking over the app's IPv4 port. It does not expose Vite, Local Explorer or other app routes. Install the [official Polar CLI](https://polar.sh/docs/integrate/webhooks/locally) in WSL first. Store its displayed signing secret as `PolarWebhookSecret` in your development SST stage, pull it, regenerate bindings and restart the app.

Sentry and PostHog default off. To test them, set `VITE_QUIETER_LOCAL_TELEMETRY=true` with development-project credentials, and `SENTRY_ENVIRONMENT=development` for server Sentry. PostHog still requires measurement consent and retains the privacy restrictions in code. No source-map upload token is needed locally. c15t remains in offline mode and supports consent accept/reject/revoke tests without a cloud service.

Cloudflare Local Explorer is available at `http://localhost:3000/cdn-cgi/local/explorer` for inspecting local resources and requests. It discovers configured bindings automatically. An empty resource list does not mean the application's background services are running.

Managed-mail fixture tests run on this machine:

```bash
vp run test:mail
```

For a mailbox in the running app, sign in locally, then run:

```bash
vp run dev:fixtures your-local-login@example.com
```

The command creates a private fixture mailbox in `quieter_dev` and prints its localhost URL. Its reserved `.test` address has no DNS records and cannot receive Internet mail. The background Worker writes the original MIME message to Wrangler's native R2 simulation. Both local runtimes share `.wrangler/state`, so attachments remain available after a restart. No remote bucket or R2 credential is required. Running the command again restores the raw fixture without duplicating the message. If you erase local storage, run it again.

The fixture endpoint requires the local Worker bearer token and rejects browser origins. Raw-message reads and deletes locally accept only the fixture storage namespace and `fixtures/` keys; copied production object references cannot reach remote storage.

To inspect Slack and Discord notifications, use the [disposable mail API database](#exercise-the-transactional-mail-api-locally) with `QUIETER_LOCAL_MAIL_TRANSPORT=fixture` and a local `CONNECTOR_TOKEN_ENCRYPTION_KEY`. Start the web app and `vp run dev:workers`. In **Settings → Mailboxes**, open the fixture mailbox and connect a synthetic URL such as `https://hooks.slack.com/services/T11111111/B22222222/fixture_only` or `https://discord.com/api/webhooks/123456789012345678/fixture_only`. Run `vp run dev:fixtures your-local-login@example.com --fresh`, then `vp run dev:trigger mail-webhooks <mailbox-id> 204` to see one payload per destination. Substitute `503` to schedule a retry or `410` to simulate a rejected URL. Local runs never post to a channel. **Send test** simulates success locally.

For public, synthetic rendering examples, run `vp run dev:fixtures your-local-login@example.com --rendering`. This seeds four stable messages covering table spacing, constrained widths, image dimensions, owned CID images, body typography and direction, quotations, and content/resource policy. Sign in with a local account and disable either demo-mailbox switch in Development settings to use the printed mailbox URL. The managed-mail preview persona uses `managed.preview@quieter.email`. Bump a fixture's `messageKey` when changing its content, then re-run the command and reload the page; ingestion preserves existing messages. See [mail rendering](mail-rendering.md) for the rendering boundary and manual checks.

For reminder checks, sign in with a local account, disable demo-mailbox mode, and seed the synthetic messages:

```bash
vp run dev:fixtures your-local-login@example.com --reminders
```

Open the printed mailbox URL. The messages cover an exact deadline, a date-only deadline, a promotion, and a conversation awaiting a revised quote. With the default preferences, check that deadline suggestions require one click, dismissal survives reopening, and promotional mail has no suggestion. Enable automatic reminders in the sidebar options before seeding new incoming mail to check automatic creation. Only the exact date and time qualifies. The date-only message still requires acceptance.

Create a conditional reminder on **Revised quote with installation** that asks for a revised quote including installation. Then add an acknowledgement and run its review:

```bash
vp run dev:fixtures your-local-login@example.com --reminder-ack
vp run dev:trigger reminders
```

The acknowledgement leaves the reminder active because it does not provide the quote. Add the substantive answer and review again:

```bash
vp run dev:fixtures your-local-login@example.com --reminder-answer
vp run dev:trigger reminders
```

The answer includes equipment and installation prices, so the condition review can complete the reminder. Semantic checks require development model credentials and available credits. Fixture messages and replies have stable IDs, so repeating a command does not create new arrivals. Enable automatic reminders before the first seed to exercise incoming-mail creation.

For delivery checks, create a reminder a few minutes ahead. Check the inbox stack's hover preview and click-to-pin behavior, plus the sidebar's **Upcoming** and **History** views. Opt in to desktop reminder notifications and leave the desktop running or minimized. A fully quit desktop receives no OS notification; the reminder remains available after reopening. Keep provider writes disabled throughout these fixture checks.

The old `dev:mail` and AWS package `dev` commands were removed because they evaluated cloud infrastructure. Local development must not create mail domains, DNS records, SES identities, Lambda functions, SNS topics or remote mail buckets. Real managed-mail domain changes and external sending are blocked in the local application.

SES has no native local delivery service. Fixtures cover MIME, routing, request validation and feedback processing. They do not prove real MX routing, IAM permissions, SES delivery or cloud retries. Those are deployment-only checks, outside this local setup. SST Lambda Live still uses cloud resources and is not a local-only substitute. `dev:cloud` is only an alias for the Secret-linked local session described above.

## Where Changes Belong

| Change                                            | Location            |
| ------------------------------------------------- | ------------------- |
| Routes and application UI                         | `apps/web/src`      |
| Reusable UI components                            | `packages/ui`       |
| API procedures and database-backed business logic | `packages/orpc`     |
| Database schema and migrations                    | `packages/database` |
| Gmail REST integration                            | `packages/gmail`    |
| Pure MIME and mail parsing                        | `packages/mail`     |
| Better Auth configuration                         | `packages/auth`     |
| Billing plans and Polar integration               | `packages/billing`  |
| AI prompts, models, and generation                | `packages/ai`       |
| AWS handlers and workflows                        | `packages/aws`      |
| Environment schemas                               | `packages/env`      |

Application code must not access the database directly. Add or reuse an oRPC procedure instead. Application UI must consume reusable components through `@quieter/ui`.

## Database Changes

1. Edit `packages/database/src/schema.ts`.
2. Generate a migration:

   ```bash
   vp run db:generate
   ```

3. Review the SQL in `packages/database/drizzle`.
4. Test it:

   ```bash
   vp run db:check
   ```

CI runs destructive migration integration tests only against a dedicated temporary PostgreSQL database. Automated production migrations reject destructive SQL unless the migration opts in with a top-of-file `-- quieter:contract` marker, which is reserved for reviewed contract changes. Use expand/contract changes for renames, required columns, type rewrites, and destructive changes.

Read [Database safety](database-safety.md) before changing migration tooling.

## Grant access to internal operations

The internal dashboard requires a row in `platformAdmin` for the signed-in user's immutable `user.id`. The protected deployment applies the additive migration before deploying the dashboard and the updated public waitlist endpoint. The release router sends `/api/waitlist` to the active release, including requests from browsers pinned to an older build. The waitlist starts open until an admin pauses it. Confirm the new release serves `/api/waitlist` before pausing intake. Rolling back to a build that predates waitlist controls resumes public intake.

For a local walkthrough, use a disposable loopback database so the waitlist switch affects only your test. The [PostgreSQL image used by migration CI](../infra/docker/semantic-search-postgres.Dockerfile) includes the extensions required by the migration history. Apply the migrations with `vp run db:migrate`, sign in to create a local account, and confirm its `user.id` in that database. Grant access using the SQL below.

In production, confirm the intended account and its ID in the target database. Run the grant only with explicit authorization through the protected database operations process. Use the confirmed ID as a bound SQL parameter. Grant access to synthetic preview accounts only in a disposable loopback database.

```sql
INSERT INTO public."platformAdmin" ("userId")
VALUES ($1)
ON CONFLICT ("userId") DO NOTHING;
```

Reload the signed-in app and confirm that **Operations** opens. Verify that a separate account with an organization admin role cannot access the dashboard. In the disposable environment, pause intake and submit the public form. Confirm that the form shows the paused state and the email is absent from `waitlistSignup`. Reopen intake, submit again, and confirm both changes appear in the dashboard history.

To revoke access, use the same approved database process and bind the confirmed ID.

```sql
DELETE FROM public."platformAdmin" WHERE "userId" = $1;
```

The next authorized request checks membership again. Waitlist revisions remain available after a membership is revoked.

### Runtime settings contract

The platform operations team owns waitlist intake. The setting is a boolean. Open accepts new public waitlist signups. Paused rejects them and leaves existing entries available for review. Only platform admins can read or change the setting through Operations.

The latest committed revision is authoritative for the Configuration tab and public signup. With no revision, intake defaults to open. The database requires a non-null boolean and the API rejects other input types. If storage is unavailable or returns an invalid value, Configuration reports an error and public intake rejects the signup. The public endpoint returns HTTP 503 for JSON requests or redirects browser form submissions to the failed state.

Changes apply to requests that read the setting after the revision commits. A signup already using an earlier database snapshot can finish under that revision. The write records the operator and time. Saving the current value succeeds without another revision. An outdated revision cannot change the current value. To undo a change, save the previous value as a new revision.

Apply the settings migration before deploying a reader or writer. Deploy the public signup handler and confirm release routing before relying on a pause. Secrets, credentials, and deployment configuration use their existing configuration systems.

### Read operations metrics

**Current totals** reflect the database when the overview refreshes. The reporting period controls **Activity** and **Breakdown**. Dates are inclusive and use UTC. **All time** starts at the earliest available record used in the overview. **Running total** starts at zero at the beginning of the selected period. Today’s values can change until the day ends.

Account, onboarding, mailbox, and subscription figures describe records still present in storage. The mailbox and subscription breakdowns group current records by their original creation date. Waitlist approvals and recorded sends use their own event dates. A recorded send reflects a staff confirmation.

## Review waitlist applicants

Apply the additive waitlist migration before deploying the Operations update. It adds operator attribution for new intake revisions, an email lookup index, and a notice approval table. Older revisions show that attribution is unavailable. Existing signups stay in place. The queue and reporting count the earliest signup for addresses that differ only by case.

An operator with the platform grant can open **Operations → Waitlist**, search by email, and review applicants in signup order. Use **Approve notice** after confirming the applicant is eligible under the current access policy. The approving operator then sends the individual notice through the approved access process. After confirming the send, return to **Approved** and choose **Record as sent**. The app records the operator and both timestamps. The Sent view records staff confirmation. Preview access still follows the existing access policy.

If the approving operator loses access or a prior send is uncertain, check the approved delivery channel and resolve ownership through the existing operations process before anyone sends again.

To walk through the queue locally, submit a synthetic address to the waitlist endpoint against a disposable loopback database, then approve it and record a simulated send. Local auth email stays in console mode. The waitlist actions only update approval and sending records.

## Testing and Quality

Run the full verification suite:

```bash
vp check --fix
vp test
vp run -r build
```

Useful focused commands:

```bash
vp test packages/orpc/tests/mailbox-service.test.ts
vp check apps/web
vp lint packages/database
vp run db:check
```

On Windows, the AI credit recovery tests need Git Bash on `PATH` ahead of the WSL `bash.exe` launcher. Set this for the current PowerShell session:

```powershell
$env:PATH = 'C:\Program Files\Git\bin;' + $env:PATH
vp test scripts/ai-credit-recovery.test.ts
```

The pre-commit hook runs formatting and linting on staged files. Open feature PRs against `main`. Merging after **Staging checks** and review deploys to [staging](staging-deploy.md). To release the tested changes, [promote `main` to `prod`](staging-deploy.md#deploy-and-promote) through the full checks and merge queue.

## Generated Files

Do not hand-edit:

- `apps/web/src/routeTree.gen.ts`
- Drizzle migration snapshots, except when intentionally repairing generated history

## Working Style

- Keep changes inside established package boundaries.
- Preserve strict types; avoid `any`.
- Prefer TanStack Query for server state and TanStack Store for complex client-only workflows.
- Keep mailbox IDs in every mailbox-scoped query key and mutation path.
- Preserve existing layout and density for incremental UI changes.
- Remove obsolete paths in the same change instead of keeping compatibility branches.
- Update documentation when architecture, tooling, or operational behavior changes.

## Incoming mail AI verification

Run `vp run mail:benchmark` after local setup to exercise the real decision-model code extractor and label classifier using synthetic messages. It requires a separate, budget-limited development OpenRouter key and rejects uncapped keys or non-local configuration. It prints correctness, elapsed time, extractor-call counts, and cost without printing message content or codes. An optional model argument supports comparisons, for example `vp run mail:benchmark google/gemini-3.1-flash-lite`.

On October 1, 2026, all five synthetic code cases passed for each tested model. Gemini 2.5 Flash Lite had a 651 ms median and 796 ms maximum, compared with 1,009 ms / 1,108 ms for Gemini 3.5 Flash and 1,241 ms / 1,615 ms for Gemini 3.1 Flash Lite. The 2.5 run, including one Jev classification, cost $0.000180. This small sample measures model requests, not mail arrival through Google/SES, message loading, database writes, or browser refresh. A one-second end-to-end target needs measurements in the deployed mail path and cannot be guaranteed by these results.

After adding Jev screening, the same five-case synthetic probe passed all cases, made four extractor calls, and took 1,200 ms median / 1,296 ms maximum, with $0.000254 total provider cost including labeling. This fixture deliberately contains several code messages and ambiguous instruction text, so most messages pass the conservative screen and its cost exceeds direct extraction in this sample. Savings depend on the ordinary-mail rejection rate; do not infer a production savings percentage from this fixture. The app hides expired codes. Their encrypted values remain with the mailbox.

Gmail local observation continues to use a separate development subscription and preserves production watch ownership. `vp run dev:pubsub` acknowledges only after direct processing and extends the acknowledgement deadline while processing. Failed extraction is retried by the existing maintenance handlers; `vp run dev:trigger maintenance` and `vp run dev:trigger mail-recovery` exercise those paths locally. Apply new migrations only to the allowlisted development database with `vp run db:migrate`; production uses the protected deployment workflow.

## Transcription format verification

Chat and compose share recording preparation. Dictation uses `microsoft/mai-transcribe-2.5`. The previous 1.5 endpoint no longer accepts requests with private routing. The browser converts unsupported formats to WAV before upload.

## Exercise the transactional Mail API locally

Use a disposable loopback PostgreSQL database named `quieter_mail_api_fixture` with the project's required extensions. Apply `vp run db:migrate` to that database. Set `DATABASE_URL` to its loopback URL and `QUIETER_DEPLOYMENT_ENV=local`. Use the same values for the migration, seeding, and Worker.

Set `QUIETER_LOCAL_MAIL_TRANSPORT=fixture` and `QUIETER_LOCAL_BILLING_BYPASS=false`. Build the environment package and seed the synthetic team:

```bash
vp run @quieter/env#build
vp exec node packages/auth/scripts/seed-local-mail-api.ts
vp run @quieter/web#dev
```

Give the web Worker a local `BETTER_AUTH_SECRET` and a matching `BETTER_AUTH_URL`. The usual local web runtime supplies the simulated R2 binding to the Mail API Worker. The fixture accepts only `@mail-api.example.test` envelope addresses. It uses the seeded team's ordinary entitlement and send checks, stores the raw message locally, and emits synthetic delivery feedback.

```bash
curl -X POST http://127.0.0.1:3000/api/send \
  -H 'Authorization: Bearer quieter_fixture-local' \
  -H 'Quieter-Version: 2026-10' \
  -H 'Idempotency-Key: demo-1' \
  -H 'Content-Type: application/json' \
  --data '{"from":"sender@mail-api.example.test","to":"receiver@mail-api.example.test","subject":"Fixture","text":"Hello"}'
```

Expect HTTP 201. Read `/api/messages/{messageId}` with the same bearer and compatibility headers. Read `/api/send-status` with those headers and the original `Idempotency-Key`. Repeating the send with the same key and payload returns the original receipt with HTTP 200. To use the packed SDK, set `baseUrl` to the local web origin.

The deployment routing check verifies discovery and authentication challenges. Use the fixture to exercise a successful send and receipt lookup.
