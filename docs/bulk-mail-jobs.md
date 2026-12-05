# Bulk mail jobs

Use the existing Inbox search and selection controls. Select the loaded conversations, then choose **Select all matching messages** to run an action across the search. An all-matching job targets individual messages in one mailbox. The normal conversation actions continue to handle loaded selections.

Routine actions prepare the target set and start automatically. Moving matches to Spam or Trash waits in **Bulk activity** for review. Review shows the exact prepared count. A change to the live mailbox can cause an approved target to be skipped. **Stop** prevents new batches from starting. A batch that is already writing may finish.

Bulk jobs support Done, Return to Inbox, read state, adding and removing labels, Spam, Trash, and restore where applicable. Snooze and importance still use the loaded-selection controls. Assistant and connected apps can prepare, inspect, and stop jobs through the same service. Connected apps use the consent that authorized the request. External connected apps can run supported jobs on Quieter-hosted mail. Gmail jobs from those apps open the owning mailbox in Quieter.

## Execution

Postgres stores the cutoff, action, scope, status, and immutable target batches. Preparation deduplicates messages and commits each page with its cursor. Each maintenance alarm handles one page or write batch under a mailbox-scoped lease. A lease that expires after a possible provider write advances the batch as uncertain. The worker does not blindly repeat that write. Terminal job manifests are pruned after 30 days and the totals remain in activity.

The mail dispatch outbox wakes the mailbox maintenance scheduler on creation and control changes. Dispatch repair recovers due jobs when the initial wake was missed. Hosted changes recheck eligibility and commit through bounded database transactions. Gmail uses message IDs, a provider history baseline, and request-unit admission for the project and account. A Gmail history gap can stop a job with instructions to prepare a new one. Initial target bounds vary by provider and action. Gmail Trash and restore use smaller limits than Done, and the date-only Inbox Done path uses Gmail batch label updates.

## Local verification

Use a disposable loopback database for write verification. Apply migrations with `vp run db:migrate` and start the web app and `vp run dev:workers`. Sign in with a local managed mail persona, disable demo mailboxes in Development settings, and use `vp run dev:fixtures managed.preview@quieter.email` for the real local fixture mailbox. Add synthetic messages to exercise pagination.

To exercise committed wakes locally, use the dispatch setup in [Mail event dispatch](mail-dispatch.md#local-verification). With that setup disabled, run `vp run dev:trigger bulk-mail-jobs` to schedule due jobs. The trigger uses the existing local Worker bearer token. A scheduled mailbox continues processing through its alarms.

Verify an age-filtered Done job preserves newer replies and other mailboxes. For Trash, check that preparation changes nothing until you confirm. Then inspect the count and check activity after closing and reopening the mailbox. Use a dedicated test Gmail account for provider writes.
