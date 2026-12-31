# Make Quieter independently deployable

A fork should be able to run a private Gmail client, a mail service for a team, or the whole business. An operator owns the accounts, data, domain, keys and customer relationship. Upgrading between profiles must preserve users, grants, mail and encryption keys.

Keep one product and one release line. Quieter keeps PlanetScale with TIN, pgvector and pg_trgm, Cloudflare Workers, Durable Objects, Queues, Hyperdrive and R2, SST, AWS and Google. Preserve current production defaults, search ranking and protected deployment workflows. Add support for other PostgreSQL hosts separately, behind an explicit choice.

[Release 1 operator guide](self-hosting-operations.md) / [Local setup](self-hosting.md) / [Deployment](self-hosting-deployment.md)

All seven phases have a repository implementation. Hosted profiles are experimental. A checked implementation item means the code or runbook exists. Live acceptance requires an operator-owned fork and test accounts.

## Define the installation

Use one typed configuration in `@quieter/env` for the installer, infrastructure and server. Keep the operator's identity separate from the deployment stage. A private instance can run in production. It must never inherit development permissions. Ship presets as starting points that resolve to capabilities.

| Preset | Starting point | Operator owns |
| --- | --- | --- |
| Gmail | Interactive inbox, drafts, labels, search and direct sending | HTTPS domain, Cloudflare, database, Google project and separate identity and mailbox clients |
| Managed | Custom domains, team mailboxes, background delivery and mail API | Cloudflare, database, AWS mail resources, DNS and authentication mail. Allow Gmail to be disabled |
| Business | Managed features, Gmail, customer onboarding and paid plans | The enabled services above, Polar catalog, webhooks, branding and support contacts |

Allow private teams to run managed mail without selling subscriptions. Keep AI, optional connectors, IMAP, monitoring and analytics independent. Live Gmail needs Pub/Sub and background processing. Undo Send and scheduling need durable delivery and message storage. A Gmail client still needs a server for OAuth, credential storage, access checks and API calls.

## Build in order

Each step can ship behind its own entry point. Keep unfinished capabilities out of the supported installation instructions.

### 1. Let an operator evaluate a clean fork

See the [local setup and planning commands](self-hosting.md).

- [x] Add a local setup command that generates local secrets, starts an isolated loopback database and runs the existing migration and environment checks. Use the repository's [test database image](../infra/docker/semantic-search-postgres.Dockerfile) only for disposable evaluation. It uses Lead for TIN compatibility.
- [x] Add an offline plan that lists the chosen services, OAuth redirects, provider setup and missing prerequisites. Require no team accounts. Show which steps remain manual.
- [x] Document startup, shutdown, data retention and recovery from interrupted setup. Keep existing local environments intact.

**Acceptance.** Start from a clean clone without team credentials. Check app health, sign in with a local test identity and reload. Rerun setup with the same keys and database. Confirm that unrelated containers and files stay untouched. Verify that planning makes no provider calls.

### 2. Establish independent deployment ownership

The [private web release](self-hosting-deployment.md) implements these controls. Live first-install and repeat-deployment verification are pending.

- [x] Give operators a separate SST entry point and protected release workflow. Reuse resources under [infra](../infra) and leave the [official entry point](../sst.config.ts) and [migration guard](../packages/database/scripts/database-target-guard.ts) in force.
- [x] Resolve the app origin, trusted origins, callback URLs, DNS zone, resource prefix, regions, Hyperdrive binding, state storage and release checks from the installation. Use Cloudflare state for installations without AWS. Remove dependencies on Quieter account IDs, build manifests, staging authorities and service URLs from this path.
- [x] Bind only the secrets each enabled service consumes. Generate missing keys once. Require an authenticated operator to designate the first administrator by verified account. Default to private registration.
- [x] Before applying changes, show the target accounts, recurring resources and DNS changes. Check for collisions. Refuse to adopt unrelated infrastructure. Keep the runtime and migration roles separate, pin the database target and require verified TLS for remote connections.

**Acceptance.** A fork can preview and deploy to empty operator accounts without upstream secrets. Repeating the deployment makes no unintended changes. Wrong accounts, database targets and missing required keys fail before writes. Verify official staging and production restrictions still reject a fork.

### 3. Ship a Gmail installation

- [x] Provision the web Worker, database connection and separate Google sign-in and Gmail OAuth flows. Retain PKCE, server-side token refresh, per-user encryption and mailbox ownership checks. Support first sign-in without requiring an existing mail API key. Offer independent transactional auth mail for invitations and recovery.
- [x] Gate features in the server, UI, public API and background consumers. When storage and delivery workers are absent, send immediately through Gmail. Disable Undo Send, scheduled sends and unsupported wakes before accepting work. See [mail dispatch](../packages/orpc/src/mail/dispatch.ts).
- [x] Offer live updates separately. Configure the operator's Pub/Sub topic, subscription, push identity, audience, queues and watch renewal. Keep watch ownership local to that installation. Explain Google verification requirements before public signup.

See the [Gmail deployment guide](self-hosting-gmail.md). Local checks cover synthetic Gmail and deployment flows.

**Live acceptance still pending.** With a dedicated test mailbox, connect, read, search, draft, send, reconnect and revoke access without AWS, Polar, AI keys or Quieter endpoints. Confirm a second user cannot read the mailbox. Enable live updates and verify delivery, missed notification recovery and watch renewal.

### 4. Add optional PostgreSQL compatibility

See [PostgreSQL setup and local verification](self-hosting-postgres.md). Managed providers still need individual verification. Keep TIN as the default. Do not silently downgrade an installation configured for TIN.

- [x] Check the selected database for pgvector, pg_trgm and the selected search capability. Keep PostgreSQL full-text ranking and pgvector as an explicit alternative to TIN. Select it before constructing [search SQL](../packages/orpc/src/semantic-search.ts). Preserve authorization, source freshness and result deduplication.
- [x] Generate a reviewed baseline for empty databases without TIN. Include functions, triggers, constraints, indexes and a migration checkpoint. Preserve every committed migration and the existing Drizzle history. Apply subsequent compatible migrations through the shared runner. Fail clearly if a new migration requires an unsupported extension.
- [x] Compare schema dumps and run fresh install, upgrade, restore and mailbox-scoped search checks on both paths. Record ranking and latency differences. Verify each managed provider separately before listing it as supported.

**Acceptance.** Existing TIN deployments issue the same queries and retain their index. A PostgreSQL installation with pgvector and pg_trgm can start, upgrade and search without loading TIN. Search results never cross mailbox grants. A missing required extension stops installation before partial setup.

### 5. Add managed mail and optional IMAP

See [managed mail setup and rollback](self-hosting-managed.md). The implementation passed local checks using synthetic mail, PostgreSQL, Miniflare, the IMAP gateway and simulated provider responses. A live operator deployment and the delivery checks below remain unverified.

- [x] Provision SES, receipt storage, SNS, SQS, Lambda, outbound feedback, dead-letter alarms, R2 raw mail storage, maintenance and dispatch under the operator's accounts. Validate the selected region, SES sending access, sender identities and storage permissions.
- [x] Generate domain ownership, MX, DKIM, SPF and DMARC instructions. Inspect existing SES rules before activation. Never switch an active rule set or mail routing silently. Support manual DNS setup without a Quieter Domain Connect registration.
- [x] Enable the transactional API and optional IMAP gateway with separate credentials, certificate renewal and rollback instructions. Preserve managed mailbox grants and send idempotency.

**Live acceptance still pending.** Deliver to and from a test domain, replay a duplicate receipt, verify attachment retrieval and bounce handling, revoke a grant and check access again. Confirm other domains keep receiving mail. Exercise IMAP only when configured.

### 6. Let operators run the business

See [business setup and rehearsal](self-hosting-business.md). The business profile combines Gmail and managed mail. The operator supplies a separate Polar catalog, relay, site and policies. MCP, third-party connectors, analytics and AI stay disabled. Distributing your own desktop build is optional.

Local verification used example accounts, disposable PostgreSQL and simulated provider responses. It covered private access, signup restrictions, checkout, signed webhook replay, cancellation, refunds and concurrent sends near the monthly limit.

- [x] Separate installed capabilities, user grants and paid entitlements. Add a private policy with explicit quotas and spending limits. Never enable the development billing bypass in a hosted instance.
- [x] Configure the operator's Polar organization, products, prices, usage budgets and signed webhooks. Keep private installations free of checkout prompts. Gate AI costs even when billing is off.
- [x] Configure the site, brand, sender, support contacts, public policies, desktop endpoints, SDK examples and provider attribution. Disable MCP, connectors and analytics in the release and check outbound requests for accidental Quieter dependencies.

**Live acceptance still pending.** Exercise private access without Polar, then sandbox signup, checkout, webhook replay, cancellation and quota enforcement. Verify disabled integrations are absent from menus and rejected by the server. Confirm credentials, mail and analytics stay within the configured services.

### 7. Make upgrades and recovery repeatable

- [x] Publish versioned installation guides, provider permissions, cost drivers and diagnostics. Distinguish resources the installer creates from operator-owned resources. Explain provider approvals and service limits.
- [x] Add preflight checks for upgrades, compatible schema expansion, release smoke checks and application rollback. Document forward recovery for data changes. Back up the database, raw mail, keys and deployment state together. Rehearse restoration in isolation with delivery disabled.
- [x] Retain mail by default on suspension. Require explicit approval and a recovery record before destructive cleanup.
- [ ] Verify each hosted profile on a new operator fork and on an upgrade from the previous release before advertising production support.

**Acceptance.** An operator can install, upgrade, restore, rotate credentials and stop an instance using the public repository alone. No step needs access to a Quieter account. The official service continues to run the same application packages.

## Release 1 verification

| Phase | Local evidence | Outstanding operator check |
| --- | --- | --- |
| 1. Local setup | Clean checkout, local sign-in and repeated setup with retained keys and database | Repeat on the operator's own machine |
| 2. Deployment | Simulated provider ownership, stale build rejection and secret preservation | Deploy twice from protected main on a new fork |
| 3. Gmail | Local Workers, access isolation and simulated Gmail flows | Separate OAuth clients, send and revoke with a dedicated mailbox, renew a real watch |
| 4. Search | Local TIN-compatible and GIN databases, migration replay, recovery and [mailbox-scoped search](self-hosting-postgres.md) | Rerun against the chosen hosted engine and direct roles |
| 5. Managed mail | Local API and live Workers, mail flow and permission checks | Test domain, duplicate receipts, attachments, feedback, IMAP and access revocation |
| 6. Business | Local signup, sandbox-shaped Polar responses, webhook replay, cancellation and spend limits | Operator sandbox checkout, webhook delivery, relay and quota enforcement |
| 7. Operations | [Endpoint checks](self-hosting-diagnostics.md) for all five profiles, [rollback patch](self-hosting-rollback.md), encrypted [restore rehearsal](self-hosting-recovery.md) on both engines and detection of a missing mail object | Rehearse a hosted upgrade, credential rotation, provider recovery, suspension and resumption |

Record the source and destination commits, profile, engine and results for each hosted drill. Check that the same users, mailbox grants and mail remain accessible and no deliveries or charges are duplicated. Preserve redacted evidence separately from keys and backups.

## Evidence and limits

A local SQL replay at `322e31f15` compared 204 migrations on the repository's test database with PostgreSQL 17 plus pgvector. Omitting the TIN extension and its index in a disposable SQL stream left only TIN objects different in the schema dumps. This experiment did not verify Drizzle upgrades, runtime search or any hosted provider. The [migration](../packages/database/drizzle/20261106231912_lonely_marauders/migration.sql) remains unchanged.

Use the [development guide](development.md), [database isolation rules](database-safety.md), [infrastructure map](infrastructure-map.md) and [release guide](deployment.md) when implementing each step. A second production runtime, replacement queue system and all-in-one VPS distribution are outside this plan.
