# Billing operations

## Account plans and shared usage

Personal settings owns Billing, including the account plan, payments, shared usage balance, extra credits, and automatic top-ups. A team's Usage & limits page shows its own usage and limits on using extra credits. Only the account payer can manage the plan or view usage from sibling teams. Organization admins cannot open the payer's customer portal.

`user.id` is the canonical account payer and production external customer identity. `organization.billingOwnerUserId` records explicit funding consent for that organization. Every admission verifies that the payer still has an owner membership. One allowance covers all organizations explicitly funded by that account. Admission and settlement lock the payer before the originating organization. That lock does not block rows that only refer to the payer, such as a sign-in. Reservations and ledger events freeze the payer, source organization, destination, subscription, and admitted period.

Live billing uses account subscriptions only. There is no team-plan fallback, legacy plan adoption action, or automatic choice of another owner. A new payer must personally accept funding through the account takeover flow. The current payer cannot leave, be removed, or lose their owner role before funding transfers. Nothing is charged after use. Usage beyond the plan balance needs [top-up credits](#top-up-credits) bought in advance, and a team can be kept from using them or limited per month.

Historical team subscriptions, snapshots, and reporting destinations remain accounting records. Read-only compatibility decoders preserve queued work and original reporting contracts. They do not activate a legacy plan, pool old team allowances, or redirect historical charges to a new payer. Keep the historical records after the account cutover.

### Configure the account catalog

Use separate private account Managed and Pro products in production and sandbox. Fixed monthly prices are 1500 cents for Managed and 2500 cents for Pro. Neither product has a metered price, so a subscription never bills usage. New usage never reaches the old `account-usage` overage meter. Keep the meter until every event recorded before credits is reported or written off, and do not attach the old meter-credit benefits. Historical credit events retain their original wire contract and destination.

Stripe merchant activation remains deferred until the user supplies the pending tax ID. Catalog configuration and entitlement grants do not establish payment or renewal capability. Do not invent tax details, enable capabilities by assumption, or manufacture renewal dates.

### Cut over existing founder billing

Use the protected deployment and account administration workflows below. Before account-only writers publish, verify the exact authorized founder's permanent unlimited override and explicit organization funding. Active overrides resolve before provider reconciliation, so unavailable renewal capability does not remove authorized unlimited access.

Drain or preserve outstanding provider calls, mail submissions, and reporting obligations. Reconcile ambiguous provider attempts separately. Retire old subscriptions through the explicitly authorized provider operation. Apply migrations and deploy every billing writer together, including web, background Workers, receipt processing, and mail sending. The bootstrap grants access only. It does not drain work or cancel subscriptions. Verify the deployed application and remove the temporary bootstrap variables afterward.

### How the balance is kept

`billingCreditUsageEvent` is the ledger. Two tables hold its totals, so that no request adds up past usage:

- `billingPeriodUsage` has one row per payer, billing period, team, and kind of usage.
- `billingCreditBalance` has one row per payer: paid credits minus what was spent of them.

Triggers on the ledger and on `billingTopUp` change the totals in the same transaction, whichever code or script writes the row. Never write the totals directly.

A request holds the most it can cost before it starts, and settlement replaces that with the real cost. For AI, the maximum comes from the current model prices, the size of the input, and the output limit. Requests on one bill run side by side. Settlement never takes what another request holds, and never passes the team's limit. The last request on a balance may cost more than what is left. We bear that part.

Plan limits are pooled in the same way. See [Plan limits](#plan-limits).

### Incoming mail

Other people decide how much mail arrives, so it does not use credits by default. Each plan includes an allowance per billing period, `incomingMailCostCents` in `packages/billing/src/plans.ts`. It is what receiving mail may cost us: $5 with Managed and $10 with Pro, about 5,000 ordinary emails per dollar. The billing page shows it at customer prices, which are twice as high.

The payer can let incoming mail use credits after the allowance, up to an amount per billing period in `billingAccountSettings.incomingMailLimitCents`. It starts at $0. That mail then uses the plan balance first and added credits next, within the limit of the team. Every message is in the ledger with its full cost, and `chargeableCostMicroCents` is the part paid with credits.

The payer gets an email when 60% of the allowance and the limit together are used. When both are used up, or no credits are left for the limit, incoming mail stops for the affected teams until the next billing period. It starts again within minutes when the payer raises the limit, adds credits, or changes the plan. We bear the cost of mail that arrives until the stop takes effect.

### Due dates

`accountDeadline` lists what has to be looked at again, and when. A row is written in the same transaction as its reason, for example by the message that uses up an allowance. The `account-deadlines` maintenance task claims due rows with `FOR UPDATE SKIP LOCKED` once a minute. With nothing due, that is one indexed read, however many accounts there are. The `billing-recovery` task starts it again every five minutes if it is not running. Each handler reads the stored state again and brings the account in line with it, so a repeated or interrupted run is harmless. A failed run is repeated after one minute, then after twice as long each time, up to six hours. Never add a job that visits every account. Write a due date instead.

| Kind | Written by | What it does |
| --- | --- | --- |
| `plan` | A new period, plan, or payment status, a new payer, granted access, the first message that arrives without a plan | Confirms the plan about once a period, and warns and stops [incoming mail](#domains-and-mail-after-access-ends) after it ended |
| `incomingMail` | The message that reaches a limit, and the changes above | Warns, stops, or starts [incoming mail](#incoming-mail) |
| `autoTopUp` | Usage that takes the balance below the trigger, and new settings | Charges one [automatic top-up](#top-up-credits) |
| `topUpCheck` | A checkout or a payment | Looks up one purchase at the provider |
| `storage` | A mailbox that passes another 100 MB, a new period or plan, a new payer | Warns when [storage](#domains-and-mail-after-access-ends) is full, and stops incoming mail far above the limit |
| `incomingMailNotice`, `planNotice`, `storageNotice`, `autoTopUpNotice` | The handlers above | Send one email that says what is true at that time |

The subject is the payer. Teams that nobody pays for use `team:` and the team ID. A change made outside the app, for example a script that changes a plan, has to write the same rows.

### Who can spend added credits

Only the payer can raise what a team may use of the added credits. Other team admins can lower it or turn it off.

Unlimited accounts retain the full usage overview for UTC calendar months. Their recorded costs have no usage cap or new usage charges. Settled, nonfinancial AI request records retain each actual cost once without creating a billing ledger event or reporting it to the payment provider. The overview combines recorded costs with historical source records and removes overlapping measurements. Historical chat and memory costs that were never persisted remain unavailable.

## Plan limits

Limits belong to the paying account and cover every team it funds, so creating another team never adds allowance. `PLAN_LIMITS` in `packages/billing/src/plans.ts` is the source for the app, the landing page, and enforcement.

| Limit                         | Free | Managed | Pro    |
| ----------------------------- | ---- | ------- | ------ |
| Gmail accounts                | 3    | 15      | 50     |
| Teams                         | 3    | 10      | 25     |
| Custom domains                | 0    | 3       | 10     |
| Hosted mailboxes              | 0    | 25      | 100    |
| Hosted storage                | 0    | 10 GB   | 50 GB  |
| Agent inboxes                 | 0    | 10      | 50     |
| API keys                      | 0    | 10      | 50     |
| Invitation emails a day       | 5    | 50      | 50     |
| Mail app downloads in 30 days | 0    | 50 GB   | 100 GB |

`packages/billing/src/plan-capacity.ts` counts and enforces them. Anything that adds a resource locks the payer, then the team, then mailbox access, and counts inside that transaction. Taking over billing for a team counts toward the new payer's limits. An account that is already over a limit keeps what it has and cannot add more.

A plan change within a period raises the included balance only for the remaining part of that period, because the customer pays for that part only.

### Top-up credits

The monthly plan balance pays first and does not roll over. Top-up credits pay next, roll over, and need an active plan. When both are empty, sending and AI pause. `packages/billing/src/top-ups.ts` handles purchases, and `billingTopUp` holds one row for each.

- **Buying:** a checkout for $10, $25, $50, or $100. The order's metadata names the purchase, and credits count once the order is paid. The return page and the `order.paid`, `order.updated`, and `order.refunded` webhooks all apply the same order, so repeats and reordering are safe.
- **Limit per 30 days:** $100 for a new subscription, then $250, $500, and $1,000 as it renews. This limits the damage of a stolen card. Someone who needs more can ask support.
- **Automatic top-ups:** off by default and only after one purchase at checkout. The customer picks the trigger, the amount, and a monthly maximum. The maximum counts credits before tax, and settings say so, because the provider can add tax to a charge. The trigger counts settled usage only, so a running request does not cause a charge. The charge for usage that takes the balance below the trigger writes the due date `autoTopUp`, so accounts that spend nothing are never looked at. [Incoming mail](#incoming-mail) never writes it. At most one charge runs at a time and three a day, and the settings, limits, and balance are checked again right before each. When a limit holds a top-up back, it is tried again a day later or at the next usage. A refused charge turns automatic top-ups off and emails the customer.
- **Refunds and disputes:** a refund takes the matching credits back. If they were already spent, the next credits cover the gap first and automatic top-ups wait. A dispute removes the credits at once and blocks more purchases. Each dispute event reads the current state from the provider, so late events cannot undo newer ones. A repeated event changes nothing, so it cannot block an account again after support released it. Events can get lost, so the due date `topUpCheck` looks up each purchase at the provider: 15 minutes, 2 hours, and a day after an unpaid checkout, and 1, 7, 30, 60, and 120 days after a payment. Winning a dispute returns the credits, but the block stays.
- **Held payments:** a payment that arrives past the limit or while purchases are blocked is held. Its credits do not count until it is released.
- **Deleting an account:** held purchases, a running automatic top-up, or more than $10 of unused added credits stop the deletion. Refund the unused credits at the provider first. Smaller amounts are given up, and the dialog says that they cannot be refunded afterwards. Credits that come with the plan never count. Confirming the deletion cancels the plan at the provider right away, which needs the `subscriptions:write` scope. If a later step fails, the plan stays canceled and the deletion can be tried again.

To turn purchases on, create a private one-time product for credits in the billing provider, set `POLAR_PRODUCT_CREDITS_ID`, and enable the order and `dispute.*` webhook events. The access token needs the `orders:read`, `orders:write`, and `disputes:read` scopes. Without that variable nothing about credits appears. The product needs a fixed price, because automatic charges refuse other price types. The app replaces the amount for each purchase.

Automatic top-ups also need the provider's off-session charges. In the sandbox, turn on preview access under **Settings → Billing**. Production needs a paid Polar plan. Then set `POLAR_AUTO_TOP_UP_ENABLED=true`.

The organization's tax behavior is `location`. In countries where prices include tax, such as Germany, a $10 purchase stays $10 for the customer and the tax comes out of it. The customer still receives $10 of credits. After 19% VAT and Polar's fees on its free plan, about $7.25 is left. AI usage is therefore billed at provider cost plus 50%, which roughly breaks even at the EU's highest VAT rate of 27%. Email usage is billed at twice its cost. Check both again if fees change.

After reviewing an account, use the `release-top-ups` action in [the protected workflow](#administer-account-access-through-protected-prod) to lift the block and release held payments. Refund the payment at the provider instead if it looks fraudulent. `inspect` shows whether an account is blocked and how many payments are held or disputed. It also prints `topUpsReviewedAt`. Pass that time as `reviewed_at`, so that a payment held or disputed after the review is not released with the others.

### Background limits

- A Free account that nobody opens for 30 days stops syncing Gmail. Opening the app resumes it from the last position. Gmail history can expire in the meantime, in which case the normal recovery runs.
- Free accounts keep stored copies of Gmail messages for about 90 days. Gmail keeps the originals. A plan that ended within the last 30 days still counts as paid here. Each mailbox removes its own old copies when it syncs, which happens at least once a day.
- Incoming hosted mail stops after warnings, as described in [Domains and mail after access ends](#domains-and-mail-after-access-ends).

## Gmail connections and live updates

All plans receive Gmail live updates. The Gmail allowance is shared across team members; each Gmail mailbox remains private to its owner. Hosted mailboxes do not consume Gmail slots. The limit is checked at OAuth start, transactionally at OAuth completion, and when moving a mailbox into a team.

Reconnecting an existing mailbox remains allowed after a downgrade; additions and incoming moves stop at the new limit without deleting existing mail. Paid Gmail AI assistance retains its separate entitlement. Watch renewal and notification ingestion do not require that entitlement.

Ordinary paid access requires a confirmed active or trialing subscription with a future period end. An active status alone does not extend an overdue period. Webhooks report changes. A plan in use is also looked up at the provider once a day, to find a webhook that got lost. Late payments, late renewals and failed lookups are tried again after five minutes. Failed reconciliation and unconfirmed renewal deny paid access. Scheduled cancellation retains access only until the confirmed end. Existing Gmail connections and live updates remain subject to the separate rules above. A valid unlimited override is resolved before provider reconciliation.

Persisted billing snapshots keep their original subscription and admitted period. Historical work does not acquire the current account's allowance or reporting destination. Closed or unconfirmed periods are deferred for reconciliation rather than replayed into a later invoice cycle.

## Production webhook setup

Production configuration, secrets, migrations, and deployments require explicit authorization. Use the protected production workflow, and never copy production credentials into `.env.local`.

Production SST state and secrets are in AWS `eu-central-1`. The production provider is pinned to that region in `sst.config.ts`; local development can still use a different region. A successful secret read from another region does not verify production configuration. For older worktrees on this workstation, use `quieter-sst -Stage production` from the shared PowerShell tooling to select the correct region.

Every runtime that reads billing uses `billingEnvironment` from `infra/runtime.ts`, including the web app, Gmail workers, action worker, and receipt processor. Production always sets `QUIETER_DEPLOYMENT_ENV=production` and `POLAR_SANDBOX=false`. Do not infer the billing environment from a Worker's `NODE_ENV`. The September 5 Sentry investigation found production Gmail workers calling the sandbox API with a production token. Their failed reconciliations also blocked the web billing overview through the shared subscription record. After deploying the corrected environment to all writers, allow the five-minute reconciliation retry window and verify both billing and Gmail sync recover.

In the production Polar organization, inspect the existing endpoint before creating another one. Wait for the endpoint list to finish loading; its initial empty state is not evidence that no endpoint exists. Configure the endpoint for `https://quieter.email/api/auth/polar/webhooks`. Subscribe to:

- `subscription.created`
- `subscription.updated`
- `subscription.active`
- `subscription.canceled`
- `subscription.uncanceled`
- `subscription.past_due`
- `subscription.revoked`
- `subscription.paused` and `subscription.resumed`, when available
- `subscription.cycled` and `subscription.migrated`
- `order.paid`, `order.updated`, and `order.refunded`
- `dispute.created` and `dispute.updated`

If an endpoint is disabled, inspect its delivery responses before re-enabling it. A signature mismatch requires matching the existing endpoint secret to the deployed receiver; resetting only one side will not fix delivery. Subscribe only to events supported by the deployed receiver.

Store the endpoint's signing secret in the production SST secret `PolarWebhookSecret`. The runtime reads it as `POLAR_WEBHOOK_SECRET` through `@quieter/env`. `PolarAccessToken` is separately required for checkout, the customer portal, and reconciliation. Receiving signed webhooks does not require an API token.

Deploy through `.github/workflows/sst-deploy.yml`, which applies migrations before publishing the application. Verify a signed delivery receives HTTP 200 and updates the correct payer account's billing state. Unsigned, tampered, and stale signatures must be rejected. A missing signing secret returns 404. Synchronization failures return 500 so Polar retries; monitor failed deliveries and Sentry, and re-enable an endpoint if Polar has disabled it after repeated failures.

Sandbox and production accept only [Standard Webhooks signatures](https://polar.sh/docs/integrate/webhooks/delivery#custom-validation). Store each endpoint's `whsec_` value unchanged in its own SST stage. The receiver verifies the raw request bytes before it parses the event. Legacy signatures return HTTP 403.

The site-password gate exempts this endpoint so Polar can deliver events without a browser session.

### Migrate a legacy Polar endpoint

Check the sandbox endpoint before merging to `main`, which triggers the staging deployment. Check production separately before release. [Polar uses Standard Webhooks](https://polar.sh/docs/changelog/api) for secrets it generated on or after September 8, 2026 at 00:00 UTC. Older secrets and user-provided secrets use legacy signing. Both schemes can have the same prefix.

1. Check the signing scheme in Polar's endpoint settings or the API's `uses_standard_webhook_signature` field. Keep the existing secret if the endpoint already uses Standard Webhooks.
2. For a legacy endpoint, obtain approval for the reset and deployment. Keep the endpoint disabled during the reset. Save the new value directly in the matching SST stage as `PolarWebhookSecret` when Polar displays it. Never log the secret.
3. Deploy the updated binding through the protected workflow. Verify the signature check before enabling delivery.
4. Verify a signed subscription event returns HTTP 200 and updates the intended account. Redeliver failed events and reconcile changes made while the endpoint was disabled. Polar does not record events during that interval.

## Active subscription with an overdue renewal

Check the provider's subscription detail page, attached discount, order history, and merchant review status before creating another checkout. A 100% discount can be valid forever while the subscription's billing cycle remains stalled.

Polar's [organization capabilities](https://github.com/polarsource/polar/blob/main/server/polar/models/organization.py) disable subscription renewals in the initial `CREATED` state. Its [order service](https://github.com/polarsource/polar/blob/main/server/polar/order/service.py) checks that capability for renewal payments. An unfinished merchant review can leave monthly billing blocked while a subscription still appears active, including the zero-total subscriptions observed here. Confirm the account's actual capability through the organization API before attributing other stalled renewals to this restriction.

Complete the merchant setup or ask Polar support to enable the appropriate account capabilities. For access independent of billing, use an explicitly authorized entitlement grant through the protected account workflow. Prefer a fixed expiry unless permanent access was explicitly authorized. Do not disable production billing enforcement, manufacture renewal dates, or repeatedly create subscriptions. Existing entitlement overrides belong to a billing owner and can affect more than one team owned by that user; review that scope before granting one.

For temporary recovery of an existing 100%-discount test subscription, Polar's **Update Subscription > Billing Period** control can grant free time by extending the period end. Confirm the discount before applying this change. This does not fix automatic renewal capability, advance the period start, or reset usage credits.

After Polar corrects the period, the webhook or the next billing reconciliation restores access automatically. An active subscription whose period is still overdue is shown as an unconfirmed renewal, and checkout cannot create a duplicate. Failed reconciliation remains distinguishable from an ended subscription. Scheduled cancellation keeps access until the period ends; immediate revocation and exhausted payment retries remove access.

## Usage accounting and recovery

Account usage is scoped to its frozen payer, provider subscription, and period start. A real renewal advances the start and begins a new allowance. Extending only the end retains usage and does not reset credit. For the same subscription and period start, synchronization retains the highest included allowance observed across plan changes. An upgrade increases that period's allowance in proportion to the time left in it. A later downgrade does not claw it back or reset usage. A new period uses the current plan allowance.

The ledger separates three amounts. `costMicroCents` preserves measured retail usage cost. `chargeableCostMicroCents` is the portion the customer pays, including included usage. `topUpCostMicroCents` is the part of it paid with top-up credits. `billableCostMicroCents` is the overage owed for usage from before credits existed and is zero for new usage. The merchant absorbs cost above the balance. A plan balance that rises later in the period stays available as plan balance. It does not return top-up credits that were already used. Historical null chargeable values decode to historical cost. New account records populate the amounts and frozen accounting fields explicitly.

AI, outgoing mail, and unavoidable incoming settlement use the same budget policy under payer-first locks. Outstanding commitments use up the plan balance and then top-up credits. A team's limit decides whether a request may start. An admitted request then pays its actual cost from the plan balance and all added credits, so the last request can pass a team's limit slightly and lowering the limit cannot make a running request free. A team that may not use added credits only ever spends the plan balance. A request without a known maximum holds up to $10, and after 15 minutes without an answer it no longer blocks new requests. Its hold ends with the recovery procedure, or one period later at the latest. Search preparation in the background uses the plan balance only, and a request like that never holds added credits. A search someone runs can also use added credits. Incoming mail has [an allowance of its own](#incoming-mail). Actual expense remains in the local ledger. Immediate reporting and retries share the same period eligibility checks.

PostgreSQL returns `sum(bigint)` as a numeric string. Aggregate expressions must use a runtime number decoder before arithmetic. A TypeScript `sql<number>` annotation alone does not convert the value. Without decoding, adding a new charge concatenates the previous sum and the charge, creating invalid overage amounts and potentially rejecting mail below the included balance.

### Historical September incident

The September 5, 2026 production investigation recorded the following historical state. These findings do not establish today's provider or deployment state:

- Polar's organization was `created`, with `subscription_renewals: false`. Its four orders are all zero-total subscription creations; there are no renewal orders. The two Pro subscriptions then recorded ended at October 4, 00:00 Europe/Berlin, while their starts remain unchanged.
- The endpoint secret differs from the actual Frankfurt SST secret. A signed invalid payload using the Frankfurt secret passes the deployed signature check and reaches payload validation. The same probe using the endpoint secret fails signature verification. An unrelated `us-east-1` SST secret namespace matches the endpoint and caused the earlier false-positive comparison. The endpoint was disabled.
- The local ledger contained events with stored overage exceeding their entire actual cost. Some were marked reported to Polar, but the metered `credits` property uses actual cost; the inflated value is separate metadata. No paid renewal order was found. Customer-specific counts and amounts are recorded in the private verification handoff.
- There was an unreported usage backlog. The actual production token can read subscriptions and accepts an empty event ingestion batch. That scope check does not explain the historical backlog; do not assume all outstanding events have reached Polar.

The code fix prevents new invalid amounts after release; it does not rewrite existing ledger records. Before repairing production, use the protected workflow to preserve a snapshot of affected rows and recompute overage from actual costs and the applicable subscription periods and allowances. Do not subtract the displayed inflated total from a customer's balance or change actual cost, event identity, or event timestamps. Recheck rows after stopping the faulty writer, since counts can continue increasing before release.

The `Repair billing credit overage` workflow runs only from protected `prod` after that exact revision has deployed successfully. It locks the ledger while saving the affected amounts to an encrypted object in the production SST state bucket, then clears invalid overage only for affected organizations whose entire lifetime usage is below the smallest paid allowance. It refuses larger balances and rolls back if the snapshot fails. This is a bounded repair for the observed corruption, not a general historical invoice recalculation. Its database integration tests cover rollback, valid overage preservation, idempotence, and the allowance guard.

After that repair, reconcile the local ledger against Polar events by external ID. Polar events are immutable, and duplicate external IDs do not overwrite incorrect metadata. The retry path preserves original event timestamps, removes duplicate subscription joins, and excludes ended subscription periods. Polar bills late events in the cycle when they are received, regardless of the supplied timestamp. Automatic reporting stops in the final minute of the confirmed billing period. Treat the remaining events as an invoice-reconciliation queue. Do not automatically replay usage from closed cycles. See [event ingestion](https://polar.sh/docs/features/usage-based-billing/event-ingestion).

## Older mail

Search setup covers up to 200 messages from the previous seven days at Quieter’s expense. A mailbox manager can separately request related email search, importance detection, or automatic labeling for the past 7, 30, or 90 days, since a chosen date, for the newest number of emails they specify, or for all mail. The email count applies before skipping work already recorded. Search includes sent mail, importance checks incoming mail, and automatic labeling checks incoming mail in the inbox.

Quieter works newest first in batches of up to 10,000 messages. The preview estimates the entire selection using the mailbox count or the requested number of emails. Gmail counts can be approximate. If the total is unknown, the preview shows the first batch estimate and explains that older batches also count toward the maximum. All batches share the same spending maximum and funding approval. The estimate uses planning rates per message and the number of enabled labels. Actual usage varies with message length and provider cost.

On metered accounts the editable maximum defaults to $1. The included balance pays first. The team’s **Use added credits** setting and monthly spending limit apply to the rest. There is no separate monthly limit for older mail. Only the payer sees the available account balance. Managers see the amounts for this run and a warning if it could trigger an automatic purchase. The purchase is separate from the run maximum.

A run records both the total maximum and how much of it may come from added credits. For a multi-batch run, the manager can approve extra use of added credits within that same maximum if other work uses the included balance first. This option starts off. Existing runs without an added-credit authorization default to zero. Each request reserves against both amounts. Settlement can use only the added credits reserved for that request, even if another task has since used the included balance. Calls with a known price bound use it. Other calls hold at most one cent at a time to leave room for live mail. Quieter absorbs costs above the reservation.

Older mail retries wait for an outstanding request for the same work. If settlement succeeded before the result was saved, Quieter pays for the retry. Only for these older mail runs, an unanswered request with no recorded cost releases its hold after 15 minutes. A provider ID stays on file for reconciliation. Quieter bears any late cost and the user cannot be charged again.

Pausing or stopping keeps completed work. Calls already underway can settle. A change in the available balance can pause a run before it reaches its maximum. The initiator can review the remaining funding and resume at the same maximum. Once the maximum is spent, continuing requires a new approval for the increase. A change of payer or billing period requires a fresh run.

## AI admission and interrupted requests

Every metered AI provider call creates an `aiCreditReservation` before sending the request. The operation stores the authorizing account, organization, billing period, usage kind, and admission timestamp. Mailbox moves, deletion, membership changes, and later subscription changes do not change that charge. SDK retries and tool-loop turns each reserve separately, and a completed turn settles before the next turn or nested tool work starts.

The provider endpoints do not all support a monetary request cap. AI reserves the available authorization under the payer and organization locks. Authorization is the plan balance plus the top-up credits that the team may use. Unbounded AI admission stays exclusive within the current billing period. Bounded AI and outbound mail can use capacity left after existing commitments. A hold from a previous period keeps its original liability. Only the part held against added credits still counts in the current period. Existing mail holds reduce AI headroom. The provider may still incur more expense than authorized. Settlement charges it while the account has balance or added credits, and leaves only the rest with the merchant.

Known provider rejection releases its hold. Known zero-cost completion also restores admission. A timeout, cancellation without final usage, missing cost, or process crash retains its hold. Outside the older mail exception above, do not release those holds based on elapsed time. Confirm the provider outcome before using the single-reservation recovery procedure below, or obtain named merchant authorization to accept all provider liability for that operation. Production resolution requires the protected operational workflow and explicit authorization. Provider callbacks keep using the existing settlement and release functions.

When a hold blocks a new AI request after one minute, admission tries to reconcile that reservation outside the billing lock. It then checks the budget again under the lock. This also works in local development. For an interrupted stream with a null finish reason, the matching generation must report positive completion tokens, a positive duration and identical positive usage and total cost. At least one minute must have passed since the generation's reported start plus duration. Missing or inconsistent evidence leaves the hold in place.

Actual cost is persisted before ledger reconciliation. Mail maintenance runs a small reconciliation batch on a recurring schedule outside local development. Personal Billing shows held credits and pending AI usage. `vp run billing:sync-credit-usage-polar` first calls `reconcileAiCreditReservations` for completed holds, then retries the existing usage-event reporting. Reconciliation and repeated settlements use the same ledger dedupe key. Unknown-cost provider lookups use bounded batches ordered by `lastReconciledAt`, with never-attempted reservations first. Each batch advances its retry order in a short row-locked transaction before provider I/O, so unavailable generations cannot indefinitely block other organizations. Concurrent runs skip locked rows; overlapping provider reads remain possible after the claim commits and remain safe through guarded cost writes and idempotent settlement. The nullable retry timestamp migration must precede application deployment. Unknown-outcome holds remain reserved for inspection. Inspect `aiCreditReservation` rows with `status = 'reserved'`; a null `actualCostMicroCents` distinguishes an unconfirmed outcome from a known cost awaiting reconciliation.

Apply the additive reservation-table migration before deploying the application. Drain pre-release provider calls and pending usage-reporting jobs during a coordinated rollout. The legacy reporting path remains for historical operations without reservation groups; new groups are already accounted at the provider boundary. Retire that compatibility path only after historical reporting has drained.

## Close an account or organization safely

Deletion preflight checks billing blockers before the confirmation. The final request checks again and records closing under the payer and organization locks before destructive cleanup. A refused preflight keeps service available. Shared teams must transfer funding to an accepting owner before the payer deletes their account. Organization deletion and account deletion refuse unresolved AI holds, pending or ambiguous mail submissions, and positive unreported liability.

Account deletion also confirms provider subscriptions and pending checkout state. It closes the account before it ends the plan, so no new charge can refuse the deletion once the plan is gone. If the provider fails, the account opens again. Scheduled cancellation is not completed cancellation. Provider failure leaves deletion blocked. Personal Billing retains subscription management while the account is closing so the payer can complete cancellation. Resolve financial work, then retry deletion. Personal Billing can reopen an older blocked closure when a subscription remains open. Escalate closures that already reached cleanup to support. Financial payer IDs and immutable source attribution remain available after identity deletion.

Use the single-reservation procedure below for interrupted AI work. Use the deferred-liability procedure for an authorized waiver of never-attempted charges. Attempted or ambiguous provider reporting requires provider reconciliation before deletion can complete.

## Recover one interrupted AI reservation

Use `Recover AI credit reservation` in `.github/workflows/ai-credit-recovery.yml` after this revision has merged into protected `prod` and that exact revision has deployed successfully. Run it with `--ref prod`. Only a repository administrator can run inspection or recovery. The workflow checks the initiating and triggering actors' current repository permissions through GitHub before obtaining AWS credentials. A maintainer or writer is refused. The `production` environment allows only the `prod` branch. The job also verifies the deployed revision. Ref checks inside editable workflow YAML do not establish trust on their own. Administrator dispatch, incident evidence and exact reservation confirmation authorize one resolution. Independently reviewing the evidence before dispatch is recommended but is not an enforced environment approval gate. This procedure does not change environment or IAM settings.

The workflow checks administrator permission, the current `prod` commit and the latest successful production deployment before obtaining AWS credentials. It uses the existing production concurrency group and [SST shell resource links](https://sst.dev/docs/reference/cli/#shell). `DatabaseUrl` reaches `@quieter/env` through `configureServerEnv`. No database credential is placed in workflow inputs or ordinary environment configuration. The script makes no provider lookup, billing-provider call, or migration.

1. Obtain the reservation UUID and original organization ID from the restricted incident record. Inspect exactly that reservation. Replace the synthetic IDs below. The JSON is passed as one quoted argument.

   ```bash
   gh workflow run ai-credit-recovery.yml --ref prod -f request='{"mode":"inspect","reservationId":"11111111-1111-4111-8111-111111111111","organizationId":"synthetic-team"}'
   ```

   Read the completed run log. It returns the admission time, original period, held and known actual cost in microcents, status, whether provider identity exists, and a SHA-256 `snapshot`. It omits account/customer identities, group identifiers, prompts, addresses and credentials. Inspection does not release funds. An unknown outcome remains held.

2. Stop or drain the originating request and establish its final provider outcome using restricted provider records. Cancellation, missing logs and elapsed time are insufficient evidence of non-execution. Use actual billed USD before the existing recovery fee for `actual-cost`, including zero for a confirmed zero-cost completion. Use `non-execution` only when authoritative records prove that no provider execution occurred. Non-execution refuses a persisted provider identity or actual cost. Automatic reconciliation remains the preferred path when final cost is already known.

   If no reliable outcome evidence exists, keep the hold unless the merchant explicitly accepts all provider liability for this one operation. Record the named authorization in the restricted incident system. Use `merchant-write-off` with an incident-safe `authorization` reference only for that decision. The provider expense remains unknown and may exceed the held balance. This resolution does not assert non-execution or zero provider cost. It refuses any persisted actual cost, including zero, and preserves any provider identity. It releases the hold with zero customer usage, without resetting credit or bypassing entitlements. Later provider evidence does not automatically recharge the customer.

3. Prepare a dry-run request using the returned snapshot. `evidence` and `reason` are restricted incident references, not message content or personal information. Values allow only letters, numbers, `_:/#.-`, from 3 to 200 characters. Keep detailed evidence in the restricted incident system. The production workflow supplies `operator` from the GitHub run and triggering actor, overriding any input value.

   ```json
   {
     "mode": "dry-run",
     "reservationId": "11111111-1111-4111-8111-111111111111",
     "organizationId": "synthetic-team",
     "expectedSnapshot": "COPY_INSPECTION_SNAPSHOT",
     "evidence": "incident:123-provider-export",
     "reason": "confirmed-provider-charge",
     "resolution": { "kind": "actual-cost", "costUsd": 0.01 }
   }
   ```

   Pass this JSON through the same `gh workflow run ... -f request='...'` command. A successful dry-run reports the resolution, customer charge and final status without changing admission or ledger state. For confirmed non-execution, replace `resolution` with `{"kind":"non-execution"}` and use the corresponding evidence and reason.

   For an authorized merchant write-off, the following dry-run uses synthetic IDs and incident references. Replace them and the snapshot with the reviewed values. `authorization` must identify the recorded named approval to accept all provider liability for this operation. It uses the same restricted reference format as `evidence`.

   ```bash
   gh workflow run ai-credit-recovery.yml --ref prod -f request='{"mode":"dry-run","reservationId":"11111111-1111-4111-8111-111111111111","organizationId":"synthetic-team","expectedSnapshot":"COPY_INSPECTION_SNAPSHOT","evidence":"incident:123-unknown-provider-outcome","reason":"merchant-accepts-all-provider-liability","resolution":{"kind":"merchant-write-off","authorization":"incident:123-merchant-approval"}}'
   ```

   The write-off output reports `providerOutcome` as `unknown` and `customerChargeMicroCents` as zero. `releasedReservedCostMicroCents` reports the released hold separately. That amount does not cap the provider liability accepted by the merchant.

4. Obtain explicit authorization for this reservation and evidence. Submit the same request with `mode` set to `resolve`. For `actual-cost` or `non-execution`, set `confirmation` to `resolve:RESERVATION_UUID:SNAPSHOT`. For `merchant-write-off`, set it to `merchant-write-off:RESERVATION_UUID:SNAPSHOT` and retain the reviewed authorization reference. The workflow and command require an unchanged reservation, including its stored account, organization, period, provider metadata and cost. Any concurrent change fails closed. Inspect again and re-evaluate the evidence before resubmitting a changed request.

Resolution takes the organization lock before the reservation lock. It commits audit metadata, the original-period ledger entry and the terminal hold transition together. Confirmed non-execution writes a zero-cost audit entry and releases the hold. Confirmed actual cost uses the existing price conversion and settles the hold. A merchant write-off releases the hold and writes a zero-customer-usage audit entry with `recoveryProviderOutcome=unknown` and `recoveryMerchantAuthorization` set to the authorization reference. Its `actualCostMicroCents` stays null and its provider identity remains unchanged. Recovery audit references stay in the local ledger and are excluded from external billing metadata. Existing synchronization reports positive usage after commit, subject to the closed-period reporting rules above. Successful resolution restores AI and outbound mail admission when the account otherwise has available credit and access.

Identical command retries with the same snapshot, resolution, evidence, reason and operator return `already-resolved` without charging twice. Merchant write-off retries also require the same authorization and recorded unknown provider outcome. The production operator tag includes the run ID, so a new workflow run must inspect again and will refuse to resolve an already terminal reservation. A workflow rerun by the same administrator preserves its run ID and supports an exact retry. A conflicting cost, opposite outcome, changed audit reference or changed persisted state fails. Do not edit the ledger, account snapshot or reservation to bypass a refusal.

For local debugging, use only a disposable loopback database or an existing approved local database. Run `vp run @quieter/env#build` and `vp run @quieter/observability#build` before invoking the CLI. Node loads the observability package through its built default export, so a clean checkout requires both builds. The production recovery workflow and migration integration job perform these prerequisites. Provide the ignored local configuration and run `vp run env:doctor` after configuration changes. Run `vp exec node --env-file=.env.local scripts/ai-credit-recovery.ts 'JSON_COMMAND' --local`. Local dry-run and resolution requests must include an incident-safe `operator` reference. Local execution requires `QUIETER_DEPLOYMENT_ENV=local` and a loopback database; the command never silently selects production. The focused PostgreSQL suite uses only `quieter_migration_test` on loopback and synthetic data.

## Administer account access through protected `prod`

Use `Administer account billing access` in `.github/workflows/billing-operations.yml` for an exact internal user ID. Inspection is the default and uses a read-only transaction. Account inspection without `event_id` returns booleans and counts, without email addresses, user IDs, organization IDs, reasons, or credentials. It reports the effective latest active override and whether the account is closing. An override applies to the payer account and therefore covers every organization explicitly funded by that account.

Only repository administrators can dispatch this operation. Both the original and triggering actors must still have administrator permission. The workflow requires the current commit on protected `prod`, the `production` environment, and the same concurrency group as production deployments. The CLI reuses the migration target guard and refuses remote production execution outside the approved GitHub Actions context. It uses the existing production `DATABASE_MIGRATION_URL` secret only in its execution step. Do not copy that credential to local configuration or broaden database roles to bypass a refusal.

Inspect the exact target before granting access. Replace the synthetic ID below with the approved internal ID from restricted records.

```bash
gh workflow run billing-operations.yml --ref prod -f action=inspect -f user_id=synthetic-user
```

An explicit grant requires a restricted authorization reference and exactly one duration choice. Use `permanent=true` only when permanent access was authorized. Otherwise provide a future ISO timestamp in `expires_at`. Neither an omitted duration nor both duration choices are accepted.

```bash
gh workflow run billing-operations.yml --ref prod -f action=grant-unlimited -f user_id=synthetic-user -f reason=incident:approved-permanent-access -f permanent=true
gh workflow run billing-operations.yml --ref prod -f action=grant-unlimited -f user_id=synthetic-user -f reason=incident:approved-temporary-access -f expires_at=2099-01-01T00:00:00Z
```

The grant takes the user lock before sorted affected organization locks. It refuses a closing account and atomically ensures one active Pro override. It revokes other active overrides and preserves their original reasons with the new audit entry. Expired or previously revoked history remains unchanged. A matching sole Pro override is retained on retry. A new duration replaces the prior active grant, with the old grant retained as revoked history. Audit entries retain the reason, GitHub actor, run URL and any explicitly accepted funding organization IDs. No provider subscription, renewal date, ledger amount, or provider capability changes.

For an explicitly authorized cutover only, `accept_unfunded_owned_organizations=true` accepts funding for organizations whose `billingOwnerUserId` is NULL and whose exact target user has an `owner` membership. It refuses a closing candidate and rechecks owner membership during the update. It never overwrites another payer, funds a non-owned organization, or chooses a replacement payer at runtime. Leave this option false for normal entitlement administration. Funding changes and their audit entry commit with the grant.

The account workflow has no entitlement revocation action. Temporary grants expire naturally. Revoking a permanent grant requires a separately reviewed protected operation, including its authorization and scope. Do not delete override history or change production data locally.

### Inspect AI memory usage by operation

Run `inspect-ai-memory-usage` for the exact account payer. The report uses a read-only transaction. It uses the current UTC month for unlimited accounts and the stored, active subscription period for metered accounts. It returns `unavailable` if it cannot confirm a period from local records.

`costMicroCents` is the amount recorded as usage. Divide it by 100,000,000 to get dollars. `recordedCostOperations` counts cost entries. A legacy ledger entry may cover several model calls. Released reservations, attempts with unknown cost, and known costs missing from the usage total have their own fields. Rows marked `current-funded-team` lack a frozen payer. They can include usage from before a funding change. `memory-recall` includes search and background indexing because they share the same recorded operation.

The public workflow log contains ciphertext. The workflow accepts an age hybrid ML-KEM-768 and X25519 recipient. Keep the matching private identity on your machine, put the payer ID in the protected request secret, and pass only the random request ID as a workflow input.

Install [age 1.4 or newer](https://github.com/FiloSottile/age/releases) and generate a fresh identity for the report. Enter the approved internal user ID at the prompt. Set the protected request only when the incident owner authorizes production configuration and no other report is using the secret.

```bash
report_dir=$(mktemp -d)
report_request_id=$(openssl rand -hex 16)
age-keygen -o "$report_dir/identity.txt"
report_recipient=$(age-keygen -y "$report_dir/identity.txt")
read -r -s -p 'Internal billing user ID: ' report_user_id
printf '%s' "$report_user_id" |
  jq -Rsc --arg requestId "$report_request_id" --arg recipient "$report_recipient" \
    '{requestId: $requestId, userId: ., recipient: $recipient}' |
  gh secret set BILLING_AI_MEMORY_REPORT_REQUEST --env production
unset report_user_id
gh workflow run billing-operations.yml --ref prod \
  -f action=inspect-ai-memory-usage -f report_request_id="$report_request_id"
```

After the run succeeds, use its run ID to decrypt the report locally. The request ID ties the run to the protected request. Remove your request secret when its run finishes. Delete the local private key once you have finished reading the report.

```bash
gh run view "$report_run_id" --log |
  awk '/Encrypted AI memory report [A-Za-z0-9+/=]+$/ {print $NF}' |
  base64 --decode |
  age --decrypt --identity "$report_dir/identity.txt"
gh secret delete BILLING_AI_MEMORY_REPORT_REQUEST --env production
rm -f "$report_dir/identity.txt"
rmdir "$report_dir"
```

Requests created before this change must be recreated with an age recipient. Use the OpenSSL command from the workflow run's revision to decrypt any earlier CMS reports.

For local manual verification, use the approved `quieter_dev` configuration or a disposable loopback database, with synthetic users and organizations. Run `vp run @quieter/env#build`, then `vp exec node --env-file=.env.local packages/database/scripts/billing-account-admin.ts --user-id synthetic-user`. A local grant also requires `--operator local:restricted-reference`, `--reason`, and an explicit duration. Keep the configured database URL within the existing allowlist. Remove the synthetic overrides and settings before deleting fixture organizations and users. Financial records retain opaque payer IDs, so deleting a user alone does not clean up a financial fixture.

## Domains and mail after access ends

Sending, API requests, domain setup changes, and new keys require active billing. Domains and existing keys remain registered, and they work again after billing recovers. Authorized users can still view and remove them. Removing a domain can require removing or migrating its managed inboxes first.

Existing mail is retained and stays readable. Domains are never deleted automatically. Incoming mail stops in three cases, after an email to the payer, or to the team owners when nobody pays:

| Reason | First notice | Final notice | Stops |
| --- | --- | --- | --- |
| No paid plan | When detected | After 23 days | After 30 days, and at least 5 days after the final notice |
| Hosted mail over three times the storage limit | When detected | After 23 days | After 30 days, and at least 5 days after the final notice |
| [Allowance for incoming mail](#incoming-mail) | At 60% of the allowance and limit | None | When both are used up |

`inboundMailPause` records each reason. In `packages/orpc/src/mail-domain`, `ended-plan.ts` handles the plan, `full-storage.ts` the storage, and `incoming-mail-limit.ts` the allowance. The first two share the warnings and the stop in `stop-steps.ts`. All run from [due dates](#due-dates).

A stop or a restart queues the team's domains in `mailDomainCleanup`. The `MailDomainCleanup` job then brings the provider in line with the stored state. Domains share receipt rules of up to 100 each, because the provider allows 200 rules in total. `mailReceiptRoute` stores which rule lists a domain. Adding, checking and removing a domain use the same queue and apply it right away, and the job repeats what failed. Never save a rule without domains, because it would accept mail for all of them. Domains that still have a rule of their own move to a shared one the next time they are checked or changed. Without a rule, the provider blocks the mail. Mail that was already accepted is still delivered. Hosted agent addresses share one domain, so the provider still accepts their mail after the stop. The receipt worker then returns it to the sender once, when SPF confirms the sender and the mail is not spam. Other mail to them is dropped. Checking a domain while it is paused does not restore the rule.

A subscription event or the first message without a plan starts the check, so an event that got lost is found when it matters. The clock starts once the first notice is out, so teams whose plan ended before this shipped also get 30 days, and a failed email never shortens them. A plan the provider cannot confirm, a renewal that is not confirmed yet, and a payment that is being retried do not count as an ended plan. A new payer gets their own notice. The plan is read again under the payer's lock right before each step. When more than 50 bills would be warned or more than 20 stopped for the same reason within an hour, the rest waits and an error is reported, because a wrong setting is more likely than that many real endings.

Without a plan there is no allowance, so `unpaidIncomingMail` counts what arrives for each bill at customer prices. The payer gets a warning at $5, and mail stops at $10, also while a renewal is not confirmed. The next plan removes the count. It stays with the payer it arrived under, so a new payer starts at zero. Mail received during unlimited access is never counted.

`mailboxStorage` holds the size of all mail in each mailbox. A trigger on `managedMailMessage` changes it when the transaction commits, so it is always right and nothing adds up messages. Like at other mail providers, a message in several mailboxes counts in each, and a copy counts again. A bill adds up its mailboxes, at most 100 on Pro. Email sent through the API does not count, because nobody can delete it. Billing settings show the payer what is used and the limit of the plan.

Over the storage limit, new mailboxes, agent inboxes, and drafts with large attachments are refused at once, and the payer gets one email. Text drafts still work, up to 100 new ones per person a day. Mail keeps arriving until three times the limit, because others decide how much that is. Then the payer gets the warnings above. Mailbox managers free space by deleting mail permanently from Trash or Spam.

Mail in Trash and Spam of hosted mailboxes is deleted permanently after 30 days, like in Gmail. A trigger sets `managedMailMessage.discardedAt` whenever a message moves there and clears it when the message leaves, so no code path can forget it. The `mail-retention` maintenance task runs once an hour and deletes 100 due messages at a time until none are left. Its index holds only mail in those two folders. A mailbox that fails is reported and tried again an hour later.

Mail to addresses that do not exist costs the provider fee and is billed to nobody. When those cost more than $5 for one domain in a day, `managed-mail:undelivered-flood` is reported so that a person can look.

## Resolve deferred customer liability

Inspect one exact ledger event through the protected account operation before considering recovery. Supply `action=inspect`, `user_id`, and `event_id`. The result reports financial and reporting state without returning the event's private metadata.

A merchant-authorized `action=write-off-deferred` requires the exact frozen payer `user_id`, exact `event_id`, and a restricted incident `reason`. The workflow records the triggering administrator and run URL. This action accepts the deferred customer liability as merchant expense. It preserves measured provider cost and the original event, payer, destination, period, source, and charge amounts in the audit record. It removes only the original billable amount from chargeable usage, which can restore allowance headroom. It never records a provider acknowledgment.

Only positive deferred liability that has never been attempted at the provider is eligible. The payer and event are locked, and reporting atomically marks its first attempt before sending. If reporting wins that race, write-off refuses. If write-off wins, reporting sends nothing. Repeating a completed write-off returns the existing terminal resolution. Events without a frozen payer, missing original chargeable amounts, and historical events with ambiguous reporting history are refused. The migration conservatively marks every existing positive unreported event as attempted because earlier writers did not persist attempt evidence. The write-off workflow requires a successful full production deployment of the current `prod` commit and refuses if a successful web recovery followed that deployment. If deployment evidence is missing or ambiguous, run a full production redeploy before retrying. Inspection, grants, and bootstrap do not use this gate.

An attempted event may already have been accepted even if local acknowledgment failed. A closed or unconfirmed period cannot safely be retried into a different billing period. Such events require restricted incident evidence and manual provider reconciliation; this command does not resolve them or assert that they were never billed. Do not edit reporting timestamps to bypass that refusal. Credit-backed mail uses the canonical credit ledger for financial completion; legacy mail rows without a matching `mail:` dedupe event retain their own reporting requirement.

```bash
gh workflow run billing-operations.yml --ref prod -f action=inspect -f user_id=synthetic-user -f event_id=synthetic-event
gh workflow run billing-operations.yml --ref prod -f action=write-off-deferred -f user_id=synthetic-user -f event_id=synthetic-event -f reason=incident:authorized-customer-liability
```
