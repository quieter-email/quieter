# Bulk mail jobs

Use the existing Inbox search and select a conversation to open the action tray. The tray lets you switch between your loaded picks and every matching message. Loading another page keeps the existing picks. An all-matching job targets individual messages in one mailbox.

Routine actions prepare the target set and start automatically. Open **Bulk activity** from the list header to see the progress, controls, and history. It opens as a dialog on desktop and a bottom drawer on mobile. Moving matches to Spam or Trash and deleting them permanently wait for review with the exact prepared count. A change to the live mailbox can cause an approved target to be skipped. **Stop** prevents new batches from starting. A batch that is already writing may finish.

Done and Return to Inbox use a background job when the selected Gmail conversations without live snoozes contain more than 25 distinct loaded messages. The threshold applies separately to each mailbox in All inboxes. Conversations with live snoozes use the foreground action so the existing snooze rules apply. The job resolves each conversation through its latest selected message and leaves later replies alone.

Bulk jobs support Done, Return to Inbox, Mark as important, read state, adding and removing labels, Spam, Trash, and restore where applicable. In Trash and Spam of hosted mailboxes, managers can also delete permanently. Mail left there is deleted after [30 days](billing.md#domains-and-mail-after-access-ends). Select loaded conversations to use Snooze. Assistant and connected apps can prepare, inspect, and stop jobs through the same service. Connected apps use the consent that authorized the request. External connected apps can run supported jobs on Quieter-hosted mail. Gmail jobs from those apps open the owning mailbox in Quieter.

## Execution

Postgres stores the cutoff, action, scope, status, and immutable target batches. Preparation deduplicates messages and commits each page with its cursor. Each maintenance alarm handles one page or write batch under a mailbox-scoped lease. A lease that expires after a possible provider write advances the batch as uncertain. The worker does not blindly repeat that write. Terminal job manifests are pruned after 30 days and the totals remain in activity. A job that waits for review or stays paused for 30 days is stopped and pruned too. One person can prepare up to 2,000,000 messages a day, because every target is stored.

The mail dispatch outbox wakes the mailbox maintenance scheduler on creation and control changes. Dispatch repair recovers due jobs when the initial wake was missed. Hosted changes recheck eligibility and commit through bounded database transactions. Gmail admits each slice before the first API call against a rolling project share and account quota. Unused capacity returns after the slice. A quota wait schedules the next wake without counting as a failure.

Date-only Gmail Inbox Done uses batch label updates. It falls back to small per-message checks when the history window is unavailable. The worker saves its position within the sealed batch. If Gmail removes a message from Trash without putting it in the Inbox, the worker saves the new revision and checks it again before attempting the Inbox step.

Gmail placement writes share the mailbox lock used by foreground placement actions. The worker checks for newer placement and gives each write a deadline within its lease. A timeout can leave the provider outcome uncertain. Gmail's history capture updates retained metadata for date-only Done. Other bulk actions refresh retained metadata within their admitted slice.

Bulk writes store one pending mailbox refresh per mailbox. Maintenance publishes it after a 15-second window. Gmail history still processes provider notifications, and new mail and deletions still publish as soon as history observes them.

## Deployment

Apply the additive mailbox refresh migration before deploying. Deploy the Worker that hosts `GmailProjectQuota` before the maintenance Worker starts calling its new slice admission methods. With a separate Gmail processor, deploy the processor first. Otherwise, maintenance hosts both the quota object and its caller. The quota object accepts the prior single-request admission method during rollout. The Gmail quota binding and secrets continue to use their existing configuration.

Deploy the maintenance Worker that supports selected-conversation jobs before the web app exposes automatic background placement. The same order applies to permanent deletion.

## Local verification

Use a disposable loopback database for write verification. Apply migrations with `vp run db:migrate` and start the web app and `vp run dev:workers`. Sign in with a local managed mail persona, disable demo mailboxes in Development settings, and use `vp run dev:fixtures managed.preview@quieter.email` for the real local fixture mailbox. Add synthetic messages to exercise pagination.

To exercise committed wakes locally, use the dispatch setup in [Mail event dispatch](mail-dispatch.md#local-verification). With that setup disabled, run `vp run dev:trigger bulk-mail-jobs` to schedule due jobs. The trigger uses the existing local Worker bearer token. A scheduled mailbox continues processing through its alarms.

Verify an age-filtered Done job preserves newer replies and other mailboxes. For Trash, check that preparation changes nothing until you confirm. Then inspect the count and check activity after closing and reopening the mailbox. Use a dedicated test Gmail account for provider writes.

In the dedicated test Gmail account, select multiple conversations with more than 25 loaded messages and choose **Done**. Open **Bulk activity** to check the selected-conversation job. Verify that only the selected conversations move and that a reply newer than its selected message stays in Inbox. Verify **Return to Inbox** the same way from Done.
