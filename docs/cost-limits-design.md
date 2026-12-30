# Cost limits design

Status: approved on 2026-12-30, in progress. Replaces the background checks described in [billing](billing.md) once built.

## Rule

Work follows events and due dates. No job visits every account, team, message, or order. The cost of one request does not grow with an account's history.

## Money

- One balance row per payer holds the plan balance used in this period, bought credits, and open holds. A request takes a hold with one conditional update, and settlement replaces the hold with the real cost. The ledger stays as an append-only record and can rebuild the balance. Request paths never add it up.
- One row per team and period enforces the team's limit in the same way. Only the payer can raise it.
- An AI request holds its real maximum: model price for the input and the output limit. Requests on one bill can then run at the same time and cannot pass a limit.
- An automatic top-up is requested in the settlement that takes the balance below the trigger. The purchase amount must be at least the trigger, so one crossing causes one charge.

## Incoming mail

Other people decide how much mail arrives, so it does not use credits unless the payer allows it. Each plan includes an incoming allowance, counted in provider cost in one row per payer and period: $5 on Managed and $10 on Pro. The update returns the new total, so a crossing is seen once and needs no scan. The payer gets a warning at 60% ($3 and $6). At the limit, incoming mail stops until the next period.

The payer can raise the limit in Billing by choosing how much of their credits incoming mail may use each month. It starts at $0. Raising it, or adding credits, starts mail again right away. Incoming mail never triggers an automatic top-up, so a stranger cannot cause a card charge.

## Due dates

`accountDeadline(kind, subjectId, dueAt)`, with a primary key on kind and subject and an index on `dueAt`. Rows are written in the transaction that creates the reason and removed when it ends. One worker claims due rows with `FOR UPDATE SKIP LOCKED`, works through pages while any are due, and sleeps until the next one. Healthy accounts have one row: confirm the subscription after its period ends. An ended plan adds the notice, final notice, and stop dates. A held AI request, a pending charge, and an allowance reset use the same table. Emails per hour and stops per hour are limited; the rest wait and raise an alert.

## Mail routing

The provider allows 200 rules in a set, and that cannot be raised. Each rule therefore carries up to 100 domains, and a table stores which rule lists a domain. One writer rebuilds a changed rule from the database, so repeats are safe and changes to the same rule are combined. That covers about 19,000 domains, and an alert starts at 150 rules. The next limit is 10,000 sending identities in a region, which the provider can raise. The provider documents that it blocks mail for a domain without a rule, but it may still bill it. Confirm both on staging. A paused agent inbox shares its domain with others, so its mail is returned to authenticated senders instead of being dropped.

## Storage and copies

- Each mailbox keeps its stored bytes, changed in the transaction that adds or removes mail. A payer's total adds up those rows, at most about 100. Email sent through the API does not count, because it cannot be deleted.
- A full account cannot add uploads or large drafts. Incoming mail continues until three times the limit, then follows the same notices and stop as an ended plan.
- Old Gmail copies are removed per mailbox, by that mailbox's own scheduler.

## Removed

The sweep over all bills, the AWS job, the loop over automatic top-ups, the hourly listing of orders and disputes, plan checks at the payment provider every five minutes, sums of the ledger and of stored mail in requests, the unpaid mail debt and its thresholds, and download counting per fetch.

## Proof

Load a disposable database with 100,000 payers and one payer with one million ledger events. Each request-path query and the due-date claim must use an index and read a bounded number of rows. Concurrent requests must never pass a balance or team limit. Repeated and lost events must end in the same balance.
