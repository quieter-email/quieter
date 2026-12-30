# Infrastructure Map

Complete map of quieter's infrastructure as defined by `sst.config.ts` and `infra/`. It reflects the Cloudflare background-job architecture and direct Gmail notification processing.

Two providers, one rule: **Cloudflare runs the application and background jobs; AWS runs managed-email transport (SES) plus the temporary receipt bucket. PostgreSQL is the single source of truth.**

## Master Diagram

```mermaid
flowchart TB
    subgraph USER["Users"]
        BROWSER["Browser<br/>TanStack Start app + TanStack Query"]
    end

    subgraph CF["Cloudflare"]
        direction TB
        subgraph EDGE["Edge / HTTP"]
            WEB["Web Worker<br/>sst: TanStack Start<br/>quieter.email + www<br/>SSR, oRPC, /api/chat,<br/>/api/send, auth, Polar webhooks"]
            GWORKER["GmailRealtimeWorker<br/>/gmail/pubsub (POST)<br/>/mail/live (WebSocket)"]
        end

        subgraph DO["Durable Objects"]
            LSDO["MailLiveUser<br/>one per user<br/>hibernatable WebSockets + /mail/events"]
        end

        subgraph CONSUMERS["Scheduled Workers"]
            MMAINT["Mail maintenance Worker<br/>durable deadlines or minute fallback<br/>send recovery, cleanup, rule backfills"]
            PSMAINT["Cron every minute<br/>gmail-maintenance-worker.ts<br/>repairs due mailbox schedules"]
        end

        HD["Hyperdrive AppDatabaseV2<br/>connection pooling, caching off"]
        R2["R2 bucket<br/>canonical raw mail<br/>mail/canonical/inbound/**"]
        CFLOG["Workers observability<br/>logs 100% / traces 1%"]
    end

    subgraph AWS["AWS eu-central-1 (managed mail only)"]
        direction TB
        SESIN["SES receiving<br/>receipt rule set quieter-mail"]
        S3["S3 MailBucket<br/>ses/landing/*<br/>21-day replay retention"]
        SNIN["SNS MailReceiptTopic"]
        RECEIPT["Lambda MailReceiptProcessor<br/>receipt.handler, 60s"]
        INGRESS["Lambda MailIngress + Function URL<br/>inbound.handler, 60s, bearer token"]
        SESOUT["SES sending v2<br/>config set quieter-production-outbound"]
        SNOUT["SNS MailOutboundFeedbackTopic"]
        FEED["Lambda MailOutboundFeedbackProcessor<br/>outbound-feedback.handler, 60s<br/>async retries 2"]
        FDLQ["SQS MailOutboundFeedbackDeadLetterQueue<br/>14-day retention, no consumer"]
        ALARM["CloudWatch DLQ alarm"]
        IAM["IAM: MailReceiptRole, per-Lambda roles,<br/>WebAwsPermissions for mail setup and sending"]
    end

    subgraph EXT["External services"]
        PG[("PostgreSQL<br/>single source of truth<br/>Drizzle schema")]
        GPUB["Google Pub/Sub<br/>Gmail watch push"]
        GAPI["Gmail API<br/>history, messages, labels, watch, modify"]
        GOAUTH["Google Identity OAuth<br/>sign-in only"]
        OR["OpenRouter<br/>chat, code extraction,<br/>titles"]
        POLAR["Polar<br/>products, checkout, credits, webhooks, usage"]
        LINEAR["Linear<br/>OAuth + MCP"]
        GCAL["Google Calendar<br/>OAuth + events"]
        SENTRY["Sentry<br/>web, background workers, AWS Lambda"]
        PH["PostHog EU + c15t consent<br/>browser, consent-gated"]
    end

    BROWSER -->|HTTPS SSR / oRPC / chat stream| WEB
    BROWSER <-.->|wss /gmail/live?token| GWORKER
    GPUB -->|OIDC JWT push| GWORKER
    GWORKER -->|mailbox-dirty| LSDO
    GWORKER -->|process notification directly| HD
    LSDO -.->|refresh signal| BROWSER
    GWORKER -->|Gmail API + AI processing| GAPI
    PSMAINT -->|list connected mailboxes| HD
    PSMAINT -->|bounded direct maintenance| HD
    PSMAINT --> GAPI
    MMAINT --> HD
    MMAINT --> R2
    MMAINT --> POLAR
    MMAINT --> SENTRY
    WEB --> HD
    RECEIPT -->|canonical raw .eml| R2
    INGRESS -->|canonical raw .eml| R2
    WEB -->|SendEmail / SendRawEmail| SESOUT
    SESIN -->|raw message| S3
    SESIN -->|receipt event| SNIN
    SNIN --> RECEIPT
    RECEIPT -->|DATABASE_URL direct| PG
    INGRESS --> PG
    SESOUT -->|delivery events| SNOUT
    SNOUT -->|direct invoke| FEED
    FEED -->|onFailure after retries| FDLQ
    FDLQ --> ALARM
    FEED --> PG
    WEB --> GAPI
    BROWSER -->|Google sign-in| GOAUTH
    GWORKER --> OR
    RECEIPT --> OR
    INGRESS --> OR
    WEB --> OR
    WEB --> POLAR
    RECEIPT --> POLAR
    WEB --> LINEAR
    WEB --> GCAL
    WEB --> SENTRY
    GWORKER --> SENTRY
    RECEIPT --> SENTRY
    FEED --> SENTRY
    BROWSER -->|after consent| PH
    HD --> PG
    WEB -->|object reads via S3 API| R2
```

## Runtime Pieces

### Cloudflare

| Resource | SST type | Entry point | Triggered by | Talks to | Notes |
| --- | --- | --- | --- | --- | --- |
| `Web` | `sst.cloudflare.TanStackStart` | `apps/web` | Browser HTTPS | Hyperdrive, SESv2, Gmail API, OpenRouter, Polar, Sentry, R2 | Production domain `quieter.email` (+ `www` redirect), logs + traces on, linked AWS credentials through `WebAwsPermissions` for sending, domain identity setup in the current account and region, regional receipt rules, and passing only `MailReceiptRole` to SES. |
| `GmailRealtimeWorker` | `sst.cloudflare.Worker` | `packages/cloudflare/src/worker.ts` | Google Pub/Sub push (POST `/gmail/pubsub`), browser WebSocket (`/mail/live`) | Hyperdrive, processing secrets, `MailLiveUser` | Acknowledges authenticated notifications after durable mailbox acceptance. Verifies Google OIDC JWT against JWKS, checks subscription name, body limit 64 KiB. Mail updates resolve current mailbox recipients before delivery. |
| `GmailLiveSyncMailboxV2` | `sst.cloudflare.DurableObject` (SQLite, migration `v3`) | `packages/cloudflare/src/gmail-live-sync-mailbox.ts` | Retired transport | Existing legacy sockets only | Fail-closed tombstone closes retained sockets and rejects every request. Current subscriptions use `MailLiveUser`. |
| `GmailProcessingWorker` | `sst.cloudflare.Worker` | `packages/cloudflare/src/gmail-processing-worker.ts` | Private service binding and sharded fresh, catch-up, and automation queues | Hyperdrive, mailbox scheduler, Gmail API, processing secrets | Resolves intake and runs dispatched work. |
| `GmailMailboxScheduler` | `sst.cloudflare.DurableObject` | `packages/cloudflare/src/gmail-mailbox-scheduler.ts` | Private RPC and alarm | Fresh and catch-up queues | Stores the pending schedule and dispatch tokens per mailbox. |
| `GmailProjectQuota` | `sst.cloudflare.DurableObject` | `packages/cloudflare/src/gmail-project-quota.ts` | Private RPC | Worker dispatch | Meters Gmail request units and deferrable model request admission across quota shards. |
| `GmailPubSubMaintenance` | `sst.cloudflare.Cron` | `packages/cloudflare/src/gmail-maintenance-worker.ts` | every minute | Hyperdrive and private processor | Claims indexed sync and automation repair deadlines and prunes terminal work. |
| `MailMaintenanceHandler` | `sst.cloudflare.Worker` | `packages/cloudflare/src/mail-maintenance-worker.ts` | committed work and deadlines, or minute fallback | Hyperdrive, R2, Polar, Sentry | Send recovery, storage cleanup, managed automation, usage retries, and retention. |
| `AppDatabaseV2` | `sst.cloudflare.Hyperdrive` | — | Worker DB access | PostgreSQL origin from `DatabaseUrl` secret | Caching disabled; production uses fixed Hyperdrive id. Workers use `withRequestDatabaseClient` per invocation. |
| R2 bucket (external) | configured via `R2_*` env + access-key secrets, not an SST resource | — | Receipt processor, mail ingress | — | Canonical `.eml` storage. SES receipt bodies use `mail/canonical/inbound/` and are read by the web worker via the S3-compatible API. |

### AWS (eu-central-1)

| Resource | SST type | Entry point | Triggered by | Talks to | Notes |
| --- | --- | --- | --- | --- | --- |
| `MailBucket` | `sst.aws.Bucket` | — | SES receipt rule | Receipt processor | Bucket policy restricts SES writes to the receipt prefixes. Lifecycle expires objects under `ses/landing/` after 21 days, longer than the receipt queue and its dead letters keep a message. Legacy objects under `mail/inbound/` can still be referenced by stored messages. |
| `MailReceiptTopic` | `sst.aws.SnsTopic` | — | SES receipt notifications | `MailReceiptProcessor` Lambda | Topic policy allows SES publish from the account. |
| `MailReceiptRole` | IAM role | — | SES receipt rule | S3, SNS | Assumed by `ses.amazonaws.com` under receipt-rule conditions; least-privilege PutObject/Publish. |
| `MailReceiptProcessor` | `sst.aws.Function` (SNS subscription) | `packages/aws/src/receipt.handler` | SNS message | S3 (Head/Get), R2, PostgreSQL, Polar, Sentry | Parses MIME, writes one row per exact managed recipient with catch-all fallback, records usage, deletes untracked S3 objects. |
| `MailIngress` | `sst.aws.Function` + Function URL | `packages/aws/src/inbound.handler` | Authenticated POST (`MailIngestToken`) | R2 or S3, PostgreSQL | Non-SES ingestion path (same pipeline as receipts). |
| `MailOutboundConfigurationSet` | `aws.sesv2.ConfigurationSet` | — | Every send via SESv2 | `MailOutboundFeedbackTopic` | Publishes SEND, DELIVERY, DELIVERY_DELAY, BOUNCE, COMPLAINT, REJECT. Reputation metrics on, account suppression for bounce/complaint. Open/click tracking off. |
| `MailOutboundFeedbackTopic` | `sst.aws.SnsTopic` | — | SES event destination | Direct Lambda subscription | — |
| `MailOutboundFeedbackProcessor` | `sst.aws.Function` (SNS subscription) | `packages/aws/src/outbound-feedback.handler` | SNS direct invoke | PostgreSQL, Sentry | 60 s timeout, 2 async retries, validates topic ARN, idempotent event writes, recipient projection, suppression on permanent bounce/complaint. |
| `MailOutboundFeedbackDeadLetterQueue` | `sst.aws.Queue` | — | Lambda async failure destination | CloudWatch alarm | 14-day retention, deliberately no consumer, so it generates no polling traffic. |
| Receipt rule set `quieter-mail` | managed by app code via `MAIL_RECEIPT_*` env | — | Per verified domain | SES receiving | Wires sender domains to bucket + topic + role. |

To inspect or upgrade a managed domain's signing key, follow the [DKIM upgrade runbook](managed-domain-dkim.md).

### Data stores

| Store | Owner | Contents | Lifetime |
| --- | --- | --- | --- |
| PostgreSQL | external, via `DatabaseUrl` secret | Everything: users, orgs, mailboxes, messages metadata, chats, retained legacy action records, credentials (encrypted), watch state, entitlements, delivery feedback, suppressions | Permanent; migrations via `packages/database` |
| R2 | Cloudflare, referenced not provisioned | Canonical raw `.eml` objects for managed mail | Indefinite; deleted only when untracked by the ingestion transaction |
| S3 `MailBucket` | AWS | SES landing copies only | 1-day lifecycle + eager delete after processing |
| Durable Object storage | `MailLiveUser` | Live socket expiry attachments | Ephemeral |

## Key Flows

### 1. Gmail real-time sync

```mermaid
sequenceDiagram
    participant P as Google Pub/Sub
    participant W as GmailRealtimeWorker
    participant E as GmailProcessingWorker
    participant S as GmailMailboxScheduler
    participant Q as Sharded queues
    participant D as PostgreSQL
    P->>W: Authenticated notification
    W->>E: Forward through private binding
    E->>D: Resolve connected mailbox
    E->>S: Record durable wake
    S-->>W: Acceptance via processor
    W-->>P: 204
    S->>Q: Dispatch due lane
    Q->>E: Deliver dispatch
    E->>S: Claim dispatch token
    E->>D: Process history or message work
    E->>S: Finish and schedule continuation
```

### 2. Gmail scheduled repair

The cron claims indexed repair deadlines from Postgres and wakes the mailbox scheduler through the private processor. The actor schedules watch renewal and history reconciliation through its sync lane. A failed repair becomes due again when its reservation expires. [Gmail background processing](gmail-processing.md)

### 3. Inbound managed mail

```mermaid
sequenceDiagram
    autonumber
    participant S as Sender
    participant SES as SES receiving
    participant S3 as S3 MailBucket
    participant SN as SNS MailReceiptTopic
    participant Q as MailReceiptQueue
    participant DLQ as MailReceiptDeadLetterQueue
    participant L as MailReceiptProcessor Lambda
    participant R as R2
    participant DB as PostgreSQL
    participant PO as Polar

    S->>SES: SMTP to verified domain MX
    SES->>S3: PutObject ses/landing/... (via MailReceiptRole)
    SES->>SN: receipt notification
    SN->>Q: enqueue receipt
    Q->>L: process receipt (per-item retry)
    L->>S3: GetObject (raw)
    L->>R: PutObject canonical .eml (S3 fallback outside landing prefix)
    L->>DB: record mailbox deliveries, then record inbound usage
    L->>PO: reconcile metered usage
    Q-->>DLQ: preserve receipts that exhaust retries
```

The dead-letter queue also receives SNS delivery failures. Before redriving, verify that the original landing object exists and that the accepted receipt can still be routed to its original destinations. A route change can require recovery from the preserved body. Monitor receipt age and dead-letter alarms through cutover. Confirm the new queue policy and consumer are ready before retiring the legacy SNS subscription. Existing receipt rules can still write to the legacy prefix until refreshed. The processor accepts both prefixes.

Alternate ingestion uses the authenticated `MailIngress` Function URL for non-SES sources.

### 4. Outbound managed mail + delivery feedback

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser/API client
    participant W as Web Worker
    participant DB as PostgreSQL
    participant SES as SESv2
    participant SN as SNS feedback topic
    participant L as Feedback Lambda
    participant DLQ as SQS DLQ

    B->>W: compose send / POST /api/send (org API key, Quieter-Version)
    W->>DB: suppression check (bounced/complained)
    W->>SES: SendEmail with config set quieter-production-outbound
    SES-->>SN: SEND / DELIVERY / DELIVERY_DELAY / BOUNCE / COMPLAINT / REJECT
    SN->>L: direct invoke
    L->>DB: idempotent event + recipient projection (+ suppression on permanent)
    L--x failure: async retry x2
    L--x failure: async destination -> DLQ (CloudWatch alarm, no polling)
```

### 5. Mail maintenance

`infra/mail-maintenance.ts` provisions a private Worker and its deadline scheduler. Database triggers register maintenance facts in the same transaction as the work. Relay enrollment registers deadlines for pre-existing rows and starts bounded migration pages. The Worker hands scheduled sends and reminder delivery to their existing Durable Objects. Other tasks compute their next wake from persisted work and go idle when none remains.

Activate [mail event dispatch](mail-dispatch.md) and verify its maintenance enrollment before deploying with `QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED=true`. That flag removes the minute trigger. With the flag unset, the minute trigger provides rolling-deployment coverage while the Worker accepts registrations. The local `vp run dev:trigger mail-recovery` command runs the maintenance operations directly. Use `vp run dev:trigger actions` to drain one Action. Connector credentials reach the Worker through linked SST Secrets.

Organization mailbox cleanup records raw-object cleanup jobs in the same transaction that moves Gmail mailboxes and deletes managed mailboxes. Object deletion runs after commit; failures are reported and retained for maintenance retries. Cleanup workers atomically claim due jobs and preserve objects referenced by managed messages, API messages, or send reservations, including legacy S3 message references. In event mode a referenced object leaves the cleanup schedule until a transaction releases a reference. Deleting single messages permanently uses the same cleanup. The received copy in the landing bucket expires after 21 days, and a delivery that is repeated after the deletion can bring the message back.

### 6. Chat with tools

Browser `useChat` streams one turn to `POST /api/chat` on the Web Worker. The worker authorizes the mailbox-scoped thread, rebuilds the transcript from PostgreSQL, runs the AI SDK against OpenRouter with Gmail/memory/Linear/calendar tools, streams the UI protocol back, and persists the assistant row on completion. State-changing tools require the AI SDK approval flow; `compose_email` resolves entirely in the browser.

## Configuration Plumbing

```mermaid
flowchart LR
    subgraph SECRETS["sst.Secret (SST state, encrypted)"]
        S1["DatabaseUrl"]
        S2["Gmail token keys"]
        S3["Google / Linear clients"]
        S4["OpenrouterApiKey"]
        S5["PolarAccessToken / WebhookSecret"]
        S6["R2 access keys"]
        S7["SentryDsn / MailIngestToken / others"]
    end

    SECRETS -->|value as env| AWL["AWS Lambda env"]
    SECRETS -->|secret text binding| CFW["Cloudflare Workers (only workers that link them)"]
    S1 -->|origin| HD["Hyperdrive AppDatabaseV2"]
    ENV["Non-secret deployment env (infra/web.ts, infra/gmail.ts, infra/mail-maintenance.ts): AWS_REGION, GMAIL_PUBSUB_* ids, POLAR_* ids, R2_* ids, SES_CONFIGURATION_SET_NAME, MAIL_RECEIPT_*, QUIETER_* flags, VITE_*"]
```

Rules enforced by `AGENTS.md`: sensitive values only through SST Secrets and linked bindings; `DATABASE_URL` and `MAIL_INGEST_TOKEN` never become Cloudflare bindings; `wrangler.types.jsonc` holds test-only fixtures for type generation, never real configuration.

## Recently Removed (this branch) and Cleanup Pending

Removed from the graph: AWS Gmail SQS queues + FIFO DLQ, `GmailPubSubIngress` API Gateway, `GmailPubSubProcess` Function URL, EventBridge maintenance cron, `MailboxActionQueue` SQS + consumer Lambda, DynamoDB `GmailLiveSyncConnections`, API Gateway WebSocket live-sync, outbound-feedback primary SQS queue and its age alarm, and the `@aws-sdk/client-sqs`/DynamoDB/ApigatewayManagementAPI dependencies.

Because production uses `removal: "retain"`, these still exist in AWS until manually deleted: `quieter-production-GmailPubSubQueueQueue-*.fifo`, `GmailPubSubDeadLetterQueueQueue-*.fifo`, `MailboxActionQueueQueue-*`, `MailboxActionDeadLetterQueueQueue-*`, `MailOutboundFeedbackQueueQueue-*`, the old `MailOutboundFeedbackDeadLetterQueueQueue-*` (superseded by the new one only after deploy), the orphaned dev `quieter-mail-dev-ChatGenerationQueueQueue-*` with its poller (214k idle polls/month on its own), the DynamoDB table, the API Gateway WebSocket API, and the old Gmail Pub/Sub Lambdas and ingress. Drain `MailOutboundFeedbackQueue` before deleting it; delete replaced Gmail resources only after their Cloudflare replacements have handled production traffic. Custom action resources have no replacement consumer and require the retirement procedure below.

Custom action Cloudflare queues, their consumer, and the dispatcher are also removed from the infrastructure definition. This has not been deployed. Pause old dispatch and producers, drain in-flight workers, and account for queued retries before removing those resources. Confirm no retained worker can resume action execution. Keep the existing action database tables and records unchanged during the rollback window; their deletion requires a later contract migration. Connectors and chat remain active. See [release requirements](architecture.md#custom-action-removal-and-release).
