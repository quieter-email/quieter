# Deployment

## Production

### Merge queue

Auto-merge is enabled for the repository. The `main` ruleset requires the merge queue and the GitHub Actions checks `Lint and typecheck`, `Tests`, `Deployment safety checks`, `Web worker build`, and `Migration integration tests`. The queue uses squash merges, verifies every entry, builds one entry at a time, merges one PR at a time, and allows 30 minutes for checks to report. Existing signature, conversation-resolution, linear-history, force-push, and deletion protections still apply.

The shared `Checks` workflow runs on both pull requests and `merge_group.checks_requested` for `main`, validating the queued changes against the current base branch. Migration integration tests include the Drizzle migration conflict check and validate the combined schema and migrations in the queue. Labeling and external review checks are not required on temporary queue commits.

Use GitHub's merge queue button, or `gh pr merge <number> --auto --squash`, to request a merge after the requirements pass. Enabling auto-merge in repository settings does not enroll existing or future PRs automatically. Once a queued PR merges into `main`, the production deployment below runs through the protected workflow.

Production deploys run through `.github/workflows/sst-deploy.yml` on pushes to `main` or a manual workflow dispatch. Both the production and reference workflows use `.github/workflows/verify-release.yml`. On a push, it looks for successful merge queue verification of that exact commit in `.github/workflows/ci-main.yml`. Reuse requires a completed successful canonical run, successful jobs from its current attempt, and unchanged evidence on a second read. Incomplete API results, failed or active attempts, missing evidence, and lookup failures run the full reusable verification instead. Manual dispatch always runs fresh verification. The reused run is linked in the job summary. PR and merge queue checks always execute their full suite.

The shared setup action reads Vite+ and Node.js versions from the repository and caches dependencies and the toolchain. SST platform types are installed explicitly for typechecking and deployment. Node and Worker tests run concurrently in one GitHub-hosted Ubuntu job, and both suites must pass. The `ubuntu-24.04` jobs use GitHub's standard public-repository runner with 4 CPU cores, 16 GB of RAM, and free runner minutes. Production builds remain separate from CI's placeholder build and retain their existing preview-to-deploy integrity checks. SST is the source of truth for application runtime secrets; the protected GitHub `production` environment supplies deployment and operational credentials plus non-secret deployment configuration.

### Production builds and retries

After verification, the native web build starts alongside the deploy job. The deploy job takes the production lock, checks the current commit, builds the public site, and runs the SST preview. Native preview excludes both legacy release slots and can run before the web candidate is available. Production operations and recovery use the same queue so a manual request cannot replace a waiting release.

On the first attempt, the deploy job waits for the web job to succeed before cutover or migrations. It checks the run, attempt, and commit, then downloads the candidate from that run if the locked plan needs it. The job checks the candidate's build ID and checks `main` again. A superseded release fails so operations cannot mistake it for a deployment. Use the newer commit's run to deploy it. Use **Recover Web Release** for rollback.

If the live release changed while the job waited, the locked plan can omit the candidate or build one that the first plan skipped. On retries, the deploy job builds any required candidate itself. Use **Re-run failed jobs** on current `main` even if the original artifact has expired. Runtime secrets and routing plans stay out of artifacts.

With `refresh_state=auto`, the job checks earlier attempts for infrastructure changes. It refreshes after a partial apply, a possible public site rollback, or a web recovery since the last verified apply. It also refreshes if it cannot establish that baseline. A failed build or a later unrelated smoke check alone does not require a refresh. Native app version promotion uses the live traffic split, which SST does not manage. Use `refresh_state=always` to force a refresh.

### Selective Worker updates

On a push to `main`, the workflow compares the candidate commit with the commit of the live app release. App code, transitive workspace dependencies, the shared lockfile, and configuration that can affect app bindings trigger an app release. Public site edits, standalone Worker code, and documentation can reuse the live app build. The comparison includes changes since the live release, so a failed or superseded workflow cannot drop an app change. A missing commit baseline or manual dispatch prepares a fresh app release. When the live commit is known, an automatic release must include it in its history.

SST compares each managed Worker's bundle and configuration with its deployed state on every release. Rebuilding a Worker for that comparison can leave its active version in place. Comparing to deployed state also picks up a revert of a site-only or background Worker change even when the app build stays the same. The protected Personal Action cutover still deploys every consumer that must attest to the cutover build.

### Public site Worker

`apps/site` serves `/home`, About, Contact, the legal pages, and its `/_site/` assets through the existing `quieter.email` router. The service binding connects the router to the site Worker. The app owns `/`, sign-in, browser APIs, and waitlist submissions. The site Worker receives no linked app secrets or database bindings.

`apps/ui` serves the public design system at `ui.quieter.email`, and `apps/shaders` serves the shader studio at `shaders.quieter.email`. The **Publish catalog and docs** workflow publishes and verifies the catalog, studio, and documentation in independent jobs on each push to `main`. Each job has its own lock and checks the current commit before publication. A failure leaves the production deployment result unchanged. To retry a job, rerun it in that workflow. Cloudflare manages DNS and TLS for the custom domain declared in each app's `cloudflare.config.ts`. Both static asset Workers have no handlers or runtime bindings.

The **Deploy SST Stack** workflow builds the public site before SST planning. SST tracks a hash of its built code and assets, so an asset edit can publish independently and rebuilding identical output keeps the deployed version. After SST deploys, the workflow checks that hash and verifies public HTML and assets through the router before promoting a native app candidate. If a new site version fails those checks, the workflow restores the recorded predecessor while that candidate is still active and verifies the restored pages. The first release has no site predecessor.

For a hosted development stage, run `vp run @quieter/site#build` before SST preview or deployment. Local development builds both Workers through `vp run dev`.

### Developer documentation

The **Publish catalog and docs** workflow builds `apps/docs` and deploys its prebuilt Worker and static assets to `docs.quieter.email`. Cloudflare provisions the custom domain and certificate. The workflow checks both HTML and Markdown on the send reference page.

Run `vp run @quieter/env#build`, `vp run @quieter/observability#build`, then `vp run @quieter/docs#dev` to preview the site at `http://127.0.0.1:3002`. No keys or mailboxes are required. Add articles in `apps/docs/content` and list their slugs in `apps/docs/src/pages.ts`. Use a single title and unique plain-text second-level headings for the section links.

Every page uses the same Markdown source for both formats. Request `Accept: text/markdown`, set `Format: markdown` or `X-Format: markdown`, or append `?format=md`. Recognized agents get Markdown even with browser-style headers. Explicit Markdown quality weights take precedence. With a wildcard or absent Accept header, curl and wget also get Markdown. Use `?format=html` to force browser output. The site lists the direct Markdown URLs in `/llms.txt`, including `/index.md` for the quickstart.

### Developer API Workers

The router forwards the developer mail REST endpoints and OpenAPI documents to the Mail API Worker. It forwards `/api/mcp` to the MCP Worker. The app remains the OAuth issuer and serves sign-in, consent, callbacks, and discovery. Clients use the same public URLs, compatibility headers, API keys, and OAuth grants.

SST builds and deploys the REST and MCP Workers independently. Both use a request-scoped database connection and the established rate-limit policies. The REST Worker's AWS identity can send mail. The MCP Worker uses the permissions for the app operations its tools expose.

After deployment, the workflow confirms that the REST Worker serves OpenAPI, MCP advertises its OAuth challenge, and the app serves OAuth discovery. The protected Personal Action cutover verifies the MCP Worker build because its tools can write through the app router.

### Native web publishing

The protected workflow builds the web candidate once, applies backward-compatible migrations, uploads a private Cloudflare Worker version, and stages it at zero traffic. Smoke checks exercise the candidate's database read, rendered HTML, and static assets through the router. The workflow switches traffic after those checks pass and the predecessor still matches. A failed candidate check restores the previous traffic split if the staged deployment is still active. It then checks the public release. Rerunning a workflow that already promoted its build repeats the public checks against that build.

SST reconciles the infrastructure under the same production lock. The release uploads a native app candidate when its inputs change or when a manual dispatch requests a fresh release, including after SST secret rotations. The workflow checks mail after SST applies. Only the protected Personal Action cutover stamps mail Workers and Lambdas with the web build ID.

SST manages one private app Worker, Hyperdrive, linked secrets, and a scoped AWS identity. The release job reads the runtime contract through the production SST shell and uploads secrets as version bindings. The build artifact contains public build configuration and app code. Cloudflare manages version uploads and traffic changes. The previous Worker version stays available for up to 12 hours or until the next candidate takes its place. This limits rollback and exact-build requests. Compatible browser tabs can keep using the app across multiple releases.

#### Open tabs and browser API compatibility

A tab sends its build ID and `x-quieter-api-version` on same-origin app API requests. The router sends compatible requests to the current app Worker. The Worker checks both the selected build and API version before running handlers. The session and Operations route loaders use stable oRPC procedures. OAuth callbacks, consent and desktop setup still use build-specific server functions. API requests without a version also run on the current Worker. A stale build ID on a build-specific server function asks the client to reload. Retained versions serve static assets only during normal routing, so an old tab cannot select an earlier mailbox policy.

Keep `WEB_API_VERSION` in `packages/env/src/deployment.ts` unchanged for compatible releases. Add optional fields and keep accepting earlier inputs and returning the fields older tabs use. Before removing a procedure or changing an input, response or stream incompatibly, change this version in the same release. Use a fresh value for a new contract. Keep database and rollback compatibility separate. A version bump cannot make a destructive migration safe.

The protected native deployment archives public, hashed browser files in a private R2 bucket after the candidate passes smoke checks and before promotion. Before promotion, the workflow fetches one archived JavaScript file and one stylesheet through the router and compares their bytes with the build. SST manages the bucket, its 14-day lifecycle and the router binding. The deployment token needs permission to manage the bucket and lifecycle and read and write objects. Confirm these permissions before rollout. Each archive contains one build and excludes source maps. Its age starts at upload. R2 cleanup can occur later than the lifecycle threshold. The active Worker continues to serve its own files regardless of archive age. A retry reuses identical bytes. If a rebuilt candidate conflicts with an existing archive, start a fresh deployment run.

On focus, reconnect and tab restoration, the browser checks compatibility before resuming app requests. A missing archive outside the live versions or a mismatched contract returns HTTP 409 with `x-quieter-reload: 1`. A failed network check leaves availability unknown. A later successful check can clear a reload request after rollback. Quieter never automatically reloads or replays a rejected write. **Reload site** checks pending changes, saves recoverable compose drafts locally and checks queued chat storage. **Go back** lets the user copy edits. If local storage fails, **Reload anyway** can discard unsaved work.

#### Adopt native publishing

After the Personal Action cutover is ready, set `QUIETER_NATIVE_WEB=true` in the protected production environment and dispatch the deployment on `main` through the normal approval. The first run creates and seeds the private app Worker while legacy slots serve requests. It attaches the router, checks the native candidate, then promotes it with the active legacy build as its predecessor. The next native release retains a native predecessor. Retain the old slots during adoption so the first native release can roll back. Retire those resources through a reviewed infrastructure change after verifying native rollback.

Run **Recover Web Release** with the active app Worker version UUID and the compatibility confirmation to restore the retained build. Use the App Worker deployment in the Cloudflare dashboard if the status endpoint is unavailable. The workflow verifies the active Cloudflare deployment and the retained target before switching traffic. A schema, binding, or background change that breaks the previous web build requires a forward fix. Keep native publishing enabled during recovery.

### Legacy SST publishing

The release workflow runs the existing CI checks, captures release routing in `.sst/web-deployment.json`, creates `apps/web/.cloudflare/output/v1/workers/default/assets` (alongside the former `v0` and `apps/web/dist/client` asset paths while migrating), conditionally refreshes SST state, and runs `vp run sst diff` to prepare the production web build with SST-resolved configuration. The release plan is created once from the live public deployment status and reused during preview and deployment. It contains build identifiers, slots, and expiration times, with no secrets. An unexpected response fails preparation; a missing status endpoint permits the initial router installation. The asset directory must exist on fresh runners because refresh can reference the previously deployed asset path before SST builds the site. These directories are created before the conditional refresh and before preview, which also refreshes first. These migration directories are not a retained-release artifact store.

Use the canonical launcher, `vp run sst diff --config sst.config.ts --stage production`, followed by `vp run sst deploy --config sst.config.ts --stage production`. For either operation, select the stage through `--stage`, `SST_STAGE`, or the saved `.sst/stage`; the launcher refuses unresolved stages before SST can prompt for one. For production, the launcher validates the release plan and `QUIETER_BUILD_ID`, derives the retained slot exclusions, and rejects caller-supplied `--target` or `--exclude`. Missing or invalid plans fail before SST starts. Bare direct production commands such as `vp exec sst deploy --stage production` bypass the supported retention path. The protected workflow uses the canonical launcher for both preview and deployment.

Before preview starts SST, the launcher writes `.sst/prepared-web-plan.json` with the build ID and a SHA-256 fingerprint of the exact captured plan bytes. Deployment requires that checkpoint to match before SST starts. This nonsecret, ignored preparation metadata detects plan drift even when unknown preview inputs prevent SST from invoking the web build. If the checkpoint is missing or changed, run preview again. When preview skips the build and no completed build receipt exists, protected deployment builds and records one fresh artifact with the resolved SST bindings. Source-map upload must succeed during preparation. Neither preview nor refresh publishes the new Worker.

The Cloudflare Vite plugin builds the web app into `.cloudflare/output/v1/workers/default`, with the server modules in `bundle` and browser assets in `assets`. The `WebTanStackStart` adapter reads `manifest.mainModule` from `worker.config.json` and passes those output paths to SST. SST owns publishing and secret bindings for the legacy slots. `SST_WRANGLER_PATH` remains SST's configuration input contract, which `apps/web/cloudflare.config.ts` translates for the plugin.

`vp run sst deploy` reuses prepared output when a completed `.sst/prepared-web.json` receipt exists and builds once when preparation was skipped. The build writes that receipt only after completion. Its SHA-256 hashes verify every file beneath `.cloudflare/output`, the build ID, the generated SST Wrangler configuration, and the captured release plan bytes. Changed or missing output covered by an existing receipt fails closed without rebuilding. Generated SST and Cloudflare configuration files can contain resolved secrets and must never be uploaded as public artifacts. Keep the receipt and build output private. Legacy SST slots only serve their own assets.

Preparation can occur during preview or protected deployment. Migrations remain forward-only and expand-safe. Deploys must keep the previous application's database queries, API calls and queued-message formats valid. Add fields before using them, keep readers tolerant of older messages, and remove old contracts in a later reviewed change. The PostgreSQL parser classifies new migrations against a conservative additive allowlist: new tables and enum types, nullable columns without defaults, non-unique indexes, relaxed nullability, and constraint validation. Constraints and unique indexes are accepted for tables created in the same migration. Other operations need a separate contract review; the gate cannot prove application compatibility or acceptable lock duration. Existing migration history is accepted only with the recorded checksums in `packages/database/scripts/historical-migrations.json`; do not add new migrations to that manifest. Non-transactional migrations must contain only concurrent indexes. A migration that begins with `-- quieter:contract` is treated as an explicitly reviewed contract change and may contain destructive or data-modifying SQL. The marker must stay at the top of the migration and is reviewed like the SQL it guards.

After SST finishes, `scripts/check-deployment.ts` verifies the server build ID, a read-only database query, the static build marker, server-rendered `/site-password` HTML, and its JavaScript and CSS assets. The public `/api/health` endpoint returns only a build ID and health status. Concurrent probes on one isolate wait for the same database check. The endpoint caches success for 30 seconds and bounds database statements to two seconds. It never returns credentials or user data. An HTTP error in the probe fails the release workflow and reports the status code.

After deployment, `scripts/check-mail-updates.ts` uses the stage's SST-linked signing secret to submit an event for a random nonexistent mailbox. Cloudflare Worker shell targets do not export linked secrets, so this check uses the stage-wide shell. Omitting explicit recipients exercises the deployed recipient database lookup without sending notifications. A non-204 response fails the release workflow. Both the mail check and public release check run after a successful deployment, even if the other check fails.

Apply the mailbox access migrations before deploying the unified access settings. They add team-wide grants, an owner record for new and edited mailboxes, and triggers that queue memory enrollment when a grant is removed. Existing individual and division grants continue to authorize access. Users who receive access through **Everyone on the team** need the new release to see the mailbox. Current releases determine personal context eligibility from the owner and current grants. The former mode column remains in storage while older releases are still served.

### Legacy open tabs and retained releases

Cloudflare's [version overrides](https://developers.cloudflare.com/workers/versions-and-deployments/version-overrides/) target only versions in the active deployment, with a limit of two versions. SST's regular script upload immediately promotes a version. Two private release Workers avoid a gap in old-version routing during that upload, while SST continues to own deployment and bindings. Requests between the router and app Workers use [HTTP service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/http/).

The existing public `Web` Worker and custom domains remain the entry point. In production, this Worker routes to two private SST-managed app Workers, `WebReleaseA` and `WebReleaseB`. Their stable service names are `quieter-production-web-release-a` and `quieter-production-web-release-b`. Each private Worker owns its server bundle, static assets, linked secrets, and application permissions. The public router receives only service bindings by name and nonsecret release metadata. Neither private Worker has a public URL. During the first router installation, SST keeps the former public app's IAM resources until it has stopped serving requests, strips those credentials from the router's runtime bindings, and removes the legacy IAM resources on the next deployment.

During an advance, the launcher passes the current slot component to SST's native `--exclude`. SST excludes that component and its dependents, so its script, assets, IAM user, policy, and credentials receive no provider planning or update. The prepared build uploads into the other slot. Only that updated slot's script etag blocks router promotion. Router service bindings use stable names rather than slot resource outputs, so excluding the current slot does not exclude the router. This mechanism does not depend on input `ignoreChanges` or old local build files.

Bootstrap excludes neither slot and waits for both script etags before publishing the router. A same-build operation excludes both slots and gives the router no slot-output dependencies, including a retry of the first successful router release. Other infrastructure remains eligible for ordinary updates in all cases. The previous build remains usable for 12 hours after preparation, or until another deployment reuses its slot. Two fixed slots bound retained resources without a cleanup job. The release server validates the selected build before serving requests, so an old router still pointing at a reused slot returns a reload-required response instead of executing incompatible application code. A failed or partially propagated deployment can therefore retire the oldest tab early while the current build continues running.

The excluded slot keeps its embedded bindings and IAM children. Shared secrets and linked infrastructure can still change. Keep shared resources, database contracts, and external permissions compatible with both served releases throughout the retention window. Use expand/contract for changes that would break the frozen runtime.

Immediately before migrations, the workflow rereads the public deployment status and latest build marker, then compares them with the captured predecessor or same-release current build. A changed build or slot fails the workflow before migrations or SST publication. Bootstrap also verifies that the status endpoint is still absent and the legacy marker is unchanged. The original expiration deadline remains fixed throughout preparation and verification.

The legacy router supports the same browser API version check. Without the native R2 archive, each slot still owns its build's assets. A tab must reload once its files leave both slots. Unversioned deployment probes check the predecessor before advertising it and distinguish a failed probe from a confirmed missing version.

### Legacy web recovery

The personal Action release adds a protocol boundary to every web release manifest. The first `personal-actions-v1` release retires its incompatible predecessor immediately and rebuilds both private slots. Existing pinned tabs receive the normal HTTP 409 reload response. Later releases with the same protocol keep the usual 12-hour retention window. Recovery rejects a record whose current or retained previous build predates this protocol, even if its artifact and Cloudflare version still exist.

Before changing production, the workflow records the currently healthy web Worker version in the private `previous-web` GitHub artifact, retained for 90 days. The first deployment introducing build markers and health checks has no verified predecessor and therefore no recovery record. Later deployments fail before mutation if the existing marked release is unhealthy; repair the release or recover it before continuing.

For a compatible web-only failure, run **Recover Web Release** on `main`:

1. Select the deployment run ID that recorded the previous healthy version.
2. Inspect the web Worker's current active version UUID in Cloudflare and enter it.
3. Confirm that restoring the previous web code is compatible with the current database, bindings and background jobs.

The workflow uses the protected production environment and the same concurrency group as deployments. It verifies the artifact came from a completed production workflow on `main`, checks the domain's Worker and expected active version, verifies the recorded target build and slot are still retained, probes that build's pinned health endpoint, restores the recorded public router version through Cloudflare, and reruns health checks. No Git history changes or database rollback occur. It is intentionally manual; smoke-test failure does not authorize an infrastructure rollback.

The artifact's 90-day storage period is an audit window, not a promise that its app code remains deployable. Recovery refuses expired or reused slots before changing the public router. Once the router is installed, records created before release retention are also refused because their original app bindings and permissions may have been retired. Use a reviewed forward fix when the target is unavailable. A successful recovery makes the restored build current; the next normal deployment reads that live manifest before choosing which slot to update.

Do not use this button after incompatible schema, binding, Durable Object, queue or background-job changes. Use a reviewed forward fix through SST. Cloudflare can refuse version rollback when dependent resources changed. If restoration succeeds but checks fail, inspect the live state before retrying. The next normal deployment detects the recovery and runs `sst refresh` before planning, reconciling emergency provider changes with SST state. A recovered web release does not establish that background jobs are healthy.

### Local verification

Run `vp check --fix`, `vp test`, and the existing web/handler build checks. `vp exec node scripts/check-deployment.ts <origin> <build-id>` also works against a running local Worker with development bindings. Keep production credentials out of local files. Live production deployment and recovery run only through the protected workflows; unit tests simulate provider failures and artifact tampering without touching production.

For a repeatable two-build browser check, create two ignored output snapshots with distinct build IDs. From PowerShell:

```powershell
New-Item -ItemType Directory -Force .scratch | Out-Null
$env:QUIETER_BUILD_ID = "local-a"
vp run @quieter/web#build
Copy-Item apps/web/.cloudflare/output .scratch/skew-a -Recurse
$env:QUIETER_BUILD_ID = "local-b"
vp run @quieter/web#build
Copy-Item apps/web/.cloudflare/output .scratch/skew-b -Recurse
Remove-Item Env:QUIETER_BUILD_ID
vp run dev:skew .scratch/skew-a .scratch/skew-b
```

Use fresh snapshot directory names when repeating the copy. `dev:skew` accepts a current snapshot, an optional previous snapshot, and an optional port. It chooses a free loopback port by default, validates the approved `.env.local`, and writes private bindings and editable configurations under `.scratch/skew-preview-<port>`. It starts the real router and both built app Workers through local Wrangler, records the child PID, and disables background processing and telemetry. Ctrl+C stops its process tree.

The preview stores each build's archive in local R2. Never use production snapshots or credentials. Open the first build and keep its tab open. In the printed router configuration, edit the JSON string in `vars.QUIETER_WEB_DEPLOYMENT` to make the second build current with slot `b`, preserve its API version and set `previous` to `null`. Return to the tab and open a view it has not loaded yet. Check that the first build's assets load and that the browser can still call the current API.

Change `current.apiVersion` to a different value in the local router configuration and refocus the tab. Check that Quieter asks for a reload and lets you return to copy edits. Restore the original API version and refocus the tab to verify recovery. Reload to load the second build.

## GitHub environment contract

The production environment must provide:

- deployment access: `AWS_ROLE_TO_ASSUME`, `AWS_REGION`, `CLOUDFLARE_API_TOKEN`, and `CLOUDFLARE_DEFAULT_ACCOUNT_ID`;
- migration access through `DATABASE_MIGRATION_URL`;
- operational credentials used outside deployed runtimes, currently `GMAIL_CREDENTIAL_ROTATION_TOKEN` and `SENTRY_AUTH_TOKEN`;
- Gmail notification, Polar catalog, R2, Sentry, PostHog, auth-mail, and public browser variables referenced by `.github/workflows/sst-deploy.yml`.

The Cloudflare web Worker reaches Postgres through Hyperdrive (`sst.cloudflare.Hyperdrive` `AppDatabase`), not a raw `DATABASE_URL` TCP pool. AWS mail/background functions still receive a `DATABASE_URL` runtime variable for compatibility, but its value comes from SST Secret rather than the deployment process environment.

Application secrets are cataloged in `packages/env/src/sst-secrets.ts` and declared in `infra/secrets.ts`. Set or rotate them with `sst secret set <Name> <Value> --stage <stage>`, then deploy that stage so runtimes receive the updated value. The production workflow does not copy application secrets from GitHub; `sst deploy` receives only provider credentials, operational/build-only credentials such as the migration and Sentry source-map tokens, and non-secret configuration. Non-sensitive configuration does not need to become a secret.

### Retiring the standalone Google Calendar bindings

Google Calendar uses the Gmail OAuth client and checks Calendar scopes on the connected mailbox. Google sign-in uses a separate identity client. Keep both active pairs linked. The original `GoogleCalendarClientId` and `GoogleCalendarClientSecret` SST resources remain declared for rollback.

1. **Verify the consumer change.** The server and local Worker environment no longer read the standalone pair. Run `vp run dev:prepare` to regenerate ignored Worker bindings. Existing development files can retain the old values. Local secret synchronization ignores them.
2. **Review the binding change.** In the protected deployment preview, check that the web, Gmail processing and mail maintenance Workers lose only `GOOGLE_CALENDAR_CLIENT_ID` and `GOOGLE_CALENDAR_CLIENT_SECRET` from their Google credentials. Stop if the plan would delete or replace either SST Secret or change the Gmail or sign-in credentials. Inspect the native web candidate’s binding names as well as SST links. Never print secret values.
3. **Verify rollout.** On an authorized release, confirm the new Worker versions lack the standalone bindings. Check sign-in, Gmail refresh, Calendar listing and the missing-permission flow with an approved test account. Retained versions may keep their original bindings until they age out. Leave their rollback window intact.

If verification fails, roll back the affected release and revert the binding change through the protected workflow. The retained values allow relinking without rotation. Credential deletion or revocation is outside this rollout.

## Cloudflare dashboard verification

Repository checks cannot validate account-level state. After changing Worker infrastructure, verify that the deployment token remains least-privilege, logs and traces have the intended retention, Gmail Pub/Sub push delivery and retries work with the direct processing acknowledgement deadline, Hyperdrive targets the expected database with query caching disabled, and the production custom domain still routes to its intended Worker. Drain and retire the previous Gmail queue consumer during rollout. Treat this as verification only; SST remains the configuration authority.

The private Gmail processor is part of `actionDeploymentTargets.workers`. Release verification checks its current build and Frankfurt placement, confirms both workers.dev and version preview URLs are disabled, and verifies the realtime Worker's service binding targets that processor. After SST deploys, the workflow checks placement and direct URL settings and corrects any drift. Recovery evidence must include the processor alongside the existing Action producers.

Those placement checks cover the private Worker. Verify the mailbox scheduler and both sets of queue consumers separately. Compare receipt latency and database stages in the running deployment. Preserve the scheduler and legacy executor namespaces during recovery. See [Gmail background processing](gmail-processing.md) for wake ownership and drain requirements.

That step runs immediately after SST finishes and also reapplies the processor's configured placement. A production upload with unchanged processor code and updated release bindings cleared placement even though SST did not update its placement resource. The protected step uses the same region constant as SST and sends only placement settings, then the read-only release verifier checks the normalized script inventory. A failed placement update stops verification. The step name and CLI remain unchanged because cutover recovery verifies their provenance.

Pre-deployment Action cutover preparation reads only the database fence and guard definitions. An already released fence does not require the new processor or a new build's output inventory before SST runs. The expanded consumer inventory is checked after deployment. The current interrupted-cutover recovery command rejects historical evidence that omits the processor. Such an artifact cannot prove the new producer's identity. Preserve the fence and use a protected forward deployment rather than relaxing that provenance check.

## Database safety

`DATABASE_URL` is the least-privilege runtime role. `DATABASE_MIGRATION_URL` is available only to the protected production migration step. Local development must use loopback Postgres or the explicitly allowlisted PlanetScale `quieter_dev` database. Keep `DATABASE_URL` on port 6432, set `DATABASE_MIGRATION_URL` to direct port 5432, and pin their exact host with `QUIETER_LOCAL_PLANETSCALE_HOST`. Do not store production migration credentials in `.env.local`.

Production migration history is never adopted or rewritten automatically. Automated production migrations reject destructive SQL unless the migration explicitly opts in with `-- quieter:contract`, which requires the same review as a manual procedure.

Apply the team mailbox preferences migration before deploying the web and mail workers. It adds a team settings table and nullable mailbox override columns. Existing managed settings read as an explicit override when enabled and inherit when disabled. Previous releases can still read and write their original boolean fields. The new release updates those fields alongside individual overrides.

Enable team defaults after the current web and mail workers are live. Older workers may continue to treat unset overrides as Off, and an older web release can still save explicit overrides. Changing the team default for API sent messages applies to new sends. An individual mailbox change to On or to an enabled team preference can also copy earlier messages for that sender.

Gmail mailboxes inherit auto-label and verification-code defaults from their team while the owner remains a member. API sent messages apply to team mailboxes. Apply the reviewed `gmail_mailbox_preference_overrides` contract migration before deploying the web and mail workers. It preserves saved Gmail auto-label Off choices and saved verification-code Off values as explicit overrides. Existing On values read as explicit overrides. Existing Gmail mailboxes without saved settings inherit the team preference. Explicit overrides take priority over writes to legacy flags during rollout. Verify inheritance after both the web and mail workers are live.

Default-team provisioning uses the durable `user.defaultOrganizationProvisioned` field. Its migration adds the field with `true` for existing accounts, then changes the default to `false` for new accounts. The contract marker requires explicit review because the migration changes a column default. Apply this expansion through the protected migration workflow before deploying the auth change. Older application versions can still read and write their existing columns. No column removal is required. Do not roll the auth code back after revoking team membership, because the older provisioning logic can restore removed owners.

Existing accounts without memberships remain without a team. Current data cannot distinguish an interrupted old bootstrap from an explicit removal. Those users must create a team or accept an invitation in team settings. Do not reset their provisioning field to repair membership. Existing preview fixtures without a team need explicit fixture repair.

The historical migration chain includes vector columns, so a fresh database still needs the `vector` extension before that migration. The current memory runtime uses categorized plain text and SQL recall. It requires no embedding service or embedding credential. Retired vector columns stay inert until a separately reviewed contract migration can remove them after older workers have been replaced.

## Failure behavior

### Deploy the personal Action cutover

The first personal Action deployment requires a protected manual run on `main`:

```sh
gh workflow run sst-deploy.yml --ref main -f execute_personal_action_cutover=true
```

Review the exact `main` commit and approve the production environment. This command authorizes the workflow's production changes. Do not run the database cutover CLI locally against production.

The workflow captures the web predecessor, then installs the database fence before migrations. The durable record uses the source commit SHA so rerunning that commit can resume after a partial deployment. The fence blocks old setting, authority, enqueue, claim, and effect writes. Preparation invalidates running leases and preserves potentially completed effects for reconciliation. A provider request whose effect committed before the fence can still complete afterward.

The migration runner verifies the actual fence and migration ledger. SST then publishes the prepared web build and all background consumers. Before release, the workflow checks public health and signed updates, disables direct and preview `workers.dev` URLs on private release Workers, and verifies deployed identities through provider configuration APIs. Cloudflare active version bindings must match the prepared build for Gmail realtime, Gmail maintenance, MailMaintenance, MCP, and each callable web slot. AWS receipt and inbound functions must report the same build, the expected protocol, `Active`, and `Successful` through `get-function-configuration`. A retained compatible web predecessor keeps its own build ID. SST outputs identify the expected resources but do not count as deployment evidence.

The first successful consumer verification starts a 16-minute drain with Actions still fenced. An old Gmail job can skip enqueue entirely when its legacy setting is absent, so rejecting old inserts alone cannot preserve new personal Actions. The drain exceeds the [15-minute scheduled Worker wall limit](https://developers.cloudflare.com/workers/platform/limits/#wall-time-limits-by-invocation-type), the [600-second Pub/Sub push request timeout](https://docs.cloud.google.com/pubsub/docs/reference/rest/v1/projects.subscriptions#Subscription), and the configured 60-second mail Lambda timeout. Gmail push processing is awaited by its authenticated request; web requests do not trigger this incoming-Action path. Schedules remain unchanged. A retry repeats the full drain after verifying its deployed consumers.

The workflow verifies all consumer identities again after the drain and writes `action-deployment-evidence.json`. The final database transaction releases the same fenced source commit. The private `action-cutover` artifact retains the before/after state, captured web plan, and both sets of nonsecret provider evidence for 90 days. The verifier does not print linked secrets or full function environments. Its Cloudflare API contract is documented in [Worker script versions](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/versions/methods/get/). The AWS status contract is documented in [get-function-configuration](https://docs.aws.amazon.com/cli/latest/reference/lambda/get-function-configuration.html).

If any step fails or the run is canceled after preparation, the database stays fenced. If deployment and initial consumer verification completed, recover that deployment after its original drain deadline:

```sh
gh workflow run action-cutover-recovery.yml --ref main -f deployment_run=RUN_ID -f deployment_attempt=1
```

The protected recovery verifies the original run, attempt, successful steps, and retained artifact digest. It uses the original verification timestamp and fails immediately if the drain has not elapsed. It does not deploy, migrate, or sleep. Fresh public health, signed updates, and provider checks must match the original consumer identities. A newer Cloudflare deployment, changed Lambda revision, missing evidence, or a different fence owner prevents release. The final transaction checks the original source and workflow owner while holding the migration lock. The recovery retains its evidence in `action-cutover-recovery`.

If the original deployment never completed verification or its consumers changed, fix the failed check and use a reviewed forward deployment with a fresh drain. A newer forward fix must explicitly identify the prior fenced source commit before taking ownership. Ordinary pushes fail closed while preparation is required. After the first successful release, ordinary pushes verify the permanent protocol guards and skip the cutover drain. A normal deployment can then apply any subsequent secret or code changes.

Do not restore a pre-cutover router or legacy Action settings after migration. Web recovery refuses incompatible records. Use a reviewed compatible forward fix after a partial deploy, and reconcile uncertain provider effects separately. The workflow never releases from a failure handler or `finally` block.

A preview preparation failure prevents migrations and runtime updates. A deployment-time web build failure can leave migrations and other resources updated. A migration failure stops SST deployment, but earlier migrations may already have committed. An SST failure can leave some resources updated. Smoke checks detect a broken published web release but cannot undo its effects. Keep adjacent releases compatible and use the recovery procedure above where applicable. This workflow does not make the entire AWS/Cloudflare stack transactional.
