# Outbound mail feedback

quieter publishes outbound delivery events from the configured mail provider to an SNS topic and processes them with an AWS function. Lambda retries failed processing twice before moving the failed asynchronous invocation to a 14-day SQS dead-letter queue. The dead-letter queue has no active consumer and therefore creates no idle polling traffic.

The processor stores an immutable, idempotent event for each recipient and a current recipient-level delivery projection. Hard bounces, complaints, and unsubscribes also create an organization-scoped suppression. Both application-managed mail and organization API sends check that suppression before contacting the mail provider.

## Event model

Each stored event carries a normalized type: `queued`, `sent`, `delivered`, `delayed` (transient failure), `bounced` (hard bounce), `rejected`, `complained`, `opened`, or `unsubscribed`. Events are immutable and deduplicated by a hash over provider, source event id, provider message id, event type, and recipient, so duplicate notifications and replays never create duplicate timeline entries.

The recipient delivery projection advances monotonically from queued to sent, delayed, and delivered. Rejected, bounced, and complained outcomes take precedence, in that order. Equal timestamps and out-of-order notifications produce the same status; `lastEventAt` is the latest delivery event time. Open and unsubscribe events remain in the timeline but do not replace a delivery outcome.

Provider reason strings, diagnostic codes, and provider status are retained as technical evidence. They are escaped when displayed, but their content comes from the provider.

## Suppression

A complaint suppresses immediately and must not be retried. A permanent bounce suppresses. An unsubscribe suppresses. A transient bounce or delivery delay is recorded without suppressing. Rejects are terminal for the message but do not create a local suppression.

Organization admins can block an address manually or unblock it from organization settings. Every suppression change, automatic or manual, is written to an audit history with action, reason, actor, and timestamp. Manual blocks never downgrade an active automatic reason. Unblocking records the actor; older feedback cannot undo that decision. A subsequent manual block starts a new suppression with a manual reason.

## Reconciliation

API and managed composer sends share `organizationMailSendIdempotency`. A short transaction locks the organization row and reserves the estimated cost before any provider request. It includes other unbilled reservations when enforcing the spending limit. The request's MIME object and billing-period snapshot are stored before submission.

Sends progress from `prepared` to `submitting`, then `accepted` and `completed`. A confirmed provider rejection permits a retry with the same key. Network failures and expired submission attempts become `unknown`; they never automatically resend. The provider's `quieter_send_id` message tag lets authenticated feedback confirm acceptance even when the HTTP response was lost. An unknown send without feedback requires operator investigation; changing its key can duplicate delivery. Legacy `pending` rows are also retained for investigation.

The existing minute dispatcher retries accepted sends' Sent/API projections and billing reports. Each projection is idempotent. Recovery removes the original draft only if it has not changed since submission. Completed and rejected records, and unsubmitted preparations, expire after seven days. Unknown records do not expire automatically.

Drafts and sends retain immutable MIME objects. A cleanup registry is written before upload; the dispatcher rechecks a bounded batch after 24 hours and deletes only objects with no draft, message, or send reference. This also reclaims objects left by failed database writes and later message deletion. Local development uses the native local R2 binding; run `vp run dev:trigger mail-recovery` to exercise recovery and due cleanup jobs without sending new mail.

Deploy the additive `20260907140009_smart_gorgon` migration before the application and dispatcher. Old releases can continue using the existing columns, but do not receive the new send guarantees. No production migration is performed by local verification.

Recipient projections can be recomputed atomically from the immutable event log. Reconciliation and ingestion serialize per organization/message, preventing concurrent feedback from being overwritten. Notifications that never arrived are repaired by replaying them through normal ingestion: event writes are idempotent, so replaying the same SNS envelope is safe.

## Operational response

- Processor exceptions are reported to Sentry. The dead-letter alarm indicates an event exhausted its retries.
- Before replaying a dead-letter invocation, confirm the database and configuration set are available.

## Open tracking

Open tracking is disabled until an organization admin enables it in team settings, optionally letting authorized API senders opt out per send; without that allowance the team setting applies to every message. When active, HTML messages sent through the organization API, managed compose, or connected Gmail compose include a signed marker carrying only the quieter message header id. Draft saves and plain-text-only sends do not add markers.

Marker loads are verified by signature, resolved back to the outbound message, and recorded as bounded engagement signals:

- One row per message with a capped count of reported loads. Repeat loads can increase that count; they never create repeated timeline entries.
- Only unambiguous single-recipient sends also record a recipient-level `opened` event on the normalized timeline; batched sends record the open for the message because one copy goes to every recipient.
- Opens are approximate. Privacy proxies pre-fetch images, caches can serve or swallow markers, some clients block images entirely, and automatic tools can trigger loads. An open never proves a person read a message.
- Disabling tracking stops markers on future sends and leaves historical reporting untouched.

Connected Gmail sends store their tracking row under the private mailbox and permanent compose send operation. The send receipt and Gmail message ID are saved together, including during uncertain-send recovery. Marker loads can arrive while a send is still being confirmed. Activity reads require access to the selected mailbox and match both mailbox and message ID. Gmail activity stays out of organization-wide delivery metrics, and the interface does not claim Gmail supplies delivery receipts. Multi-recipient sends expose only message-level image loads.

Apply the additive `20261107111600_boring_magik` migration through the protected migration workflow before deploying this Gmail tracking code. It adds `gmailMessageOpenTracking` without changing existing tables. Existing development databases also need that migration before manually exercising tracking. Migration generation and checks do not apply it, and this change sends no verification mail.

The public API exposes recipient delivery history at `GET /api/messages/{messageId}` and active suppressions at `GET /api/suppressions`. Both require `Quieter-Version: 2026-10`. The TypeScript SDK wraps these as `getMessage` and `listSuppressions`. Open tracking loads `GET /api/o/{token}` without that header.

## Reporting and verification

Dashboard counts are distinct message-recipient pairs for each event type observed during the selected period. They are activity counts, not delivery rates for a cohort of sent messages. Opened-message counts use the same mailbox filter and count messages, not recipients. Queued and unsubscribe event contracts are available for future producers; there is no unsubscribe endpoint in this change.

Gmail mailbox owners can select their connected mailbox in the team's Delivery overview. This report counts compose sends accepted by Gmail and first tracking-image loads as separate daily events. Both counts are per message. The report uses the time Quieter first recorded acceptance for a send. For older receipts, it uses the time Quieter first prepared the send. Mail sent directly from Gmail does not appear.

The database-gated organization mail delivery suite was removed during test cleanup. SQL conflict updates, duplicate reconciliation, suppression history, ownership, and open attribution no longer have that integration coverage.
