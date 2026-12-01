# Roll out independent domain challenges

Established ownership survives DNS failures and mode changes until the team removes the domain. The expansion prepares organization-scoped challenges so teams can eventually start setup independently, while only one team can prove ownership.

The current schema retains `mail_domain_domain_unique`. While it is in place, an earlier pending setup blocks a second team. The second team sees a conflict before provider setup begins. They can ask the first team to remove the pending setup or contact support if they control the domain.

1. Deploy the expand release through the protected normal deployment workflow. It adds and backfills permanent ownership, installs a trigger that preserves ownership proved by old handlers during the overlap, and adds organization-scoped challenge uniqueness and exclusive verified ownership. Keep the global domain uniqueness constraint.
2. Observe the web release manifest and wait until every pre-expand release has expired. The router retains the previous web release for 12 hours from release planning. Also wait for already admitted old domain-management requests to finish. Confirm every process serving domain setup, checks, mode changes, removal, and Domain Connect callbacks uses the new locking code. A successful deploy alone does not satisfy this gate.
3. After recording that drain evidence, prepare a separately reviewed contract PR. Remove only `unique("mail_domain_domain_unique").on(table.domain)` from `packages/database/src/schema.ts`, run `vp run db:generate`, and prepend `-- quieter:contract` to the generated migration SQL. Confirm its only SQL statement is `ALTER TABLE "mailDomain" DROP CONSTRAINT "mail_domain_domain_unique";`. Keep both new uniqueness constraints and the ownership trigger. Run `vp run db:check` and run `vp run db:test-migrations` against a disposable loopback `quieter_migration_test` database. The database-gated domain-claim suite was removed during test cleanup. Before publishing the contract PR, verify domain ownership races, active-claim uniqueness and compatibility against the contracted schema in that disposable database.
4. Merge and deploy the contract PR only after protected review confirms the drain evidence. The normal all-migrations deployment now removes global uniqueness, enabling competing pending challenges. Do not package this migration in the expand PR or deploy it while any pre-expand handler can run.
5. Verify two test teams can prepare independent challenges on a dedicated test domain. Publish only the rightful team's TXT challenge and complete verification. Confirm another team's challenge cannot verify or remove the owner's provider resources.

The migration runner has no release-stage cutoff. The SQL review marker `quieter:contract` does not enforce release order or drain old Workers. This PR enforces the expand boundary by excluding the contraction migration and retaining global uniqueness in both the schema and latest generated snapshot. The contract PR and its drain evidence are required release gates.

The backfill preserves current verified rows, rows with a verification timestamp, and domains already used by managed mailboxes. Historical ownership without any retained proof cannot be reconstructed from a failed row alone. Review such domains before contraction if prior verification was cleared before the expand migration.

Pending challenges retain their organization-specific token across retries. Removing a challenge invalidates its identifier and deletes its Domain Connect attempts through the existing foreign key. Recreating it generates a new token. After contraction, pending challenges no longer block a second team from starting setup.

Provider identities remain shared while any challenge exists. Removing a losing pending claim leaves shared resources intact. Removing the established owner disables incoming routing; removing the final claim deletes both the identity and routing resources. These operations and verification run under the same transaction-scoped domain lock.

## Incoming and outbound rollout

The nullable `inboundStatus` and `outboundStatus` columns preserve the previous status for rows that have yet to be checked. New code uses incoming readiness to decide whether to create a mailbox and uses outbound readiness to authorize sending. Receipt processing still resolves existing inboxes for an established receiving domain when DNS checks fail.

Apply the schema migration before deploying the application and receipt workers. Update the receipt processor and outbound services together with domain management. The legacy status column keeps existing receiving routes visible during the release overlap. Older handlers can only read that combined status and can briefly show inaccurate DNS readiness or gate sending while incoming setup is pending. Recheck previously failed domains after rollout to refresh their separate statuses.

The deletion trigger queues cleanup for both explicit domain removal and team deletion. The scheduled cleanup checks current claims under the domain lock before deleting a shared provider resource. Failed entries remain queued for retry. The migration review marker covers the trigger installation. The SQL keeps the global uniqueness constraint in place.
