# Back up and restore an installation

Use this Release 1 procedure before upgrades and on a schedule that matches how much data you can afford to lose. Keep two independently accessible encrypted copies. Record the time from the last successful capture and the time it took to rehearse a restore. A successful export alone does not demonstrate recoverability.

## Capture one recovery point

Obtain operator approval for production backups. Run the capture on a trusted Linux host with private encrypted storage and an approved maintenance window. Use separate, narrowly scoped read credentials for the database and each bucket. Keep the GitHub environment settings and original provider credentials in your vault. GitHub cannot export stored secret values. Keep your decryption key separately, including a tested offline copy.

1. Record the healthy build from `/api/health`, domain, repository ID, database choice, profile, DNS, binding names, active receipt rules, account IDs and provider configuration. Use the same checkout and tool versions as the installed release.
2. Follow [suspension](self-hosting-operations.md) to pause writes, scheduled work, deliveries and deployments. Route incoming mail to a safe destination first. Drain queues and record any pending work including provider message IDs, payment events and Gmail history positions. A PostgreSQL snapshot cannot freeze object storage or external services.
3. On the recovery host, choose a **new** private directory outside the repository. Use a PostgreSQL service entry named `operator_backup` pointing at the direct database with TLS verification and a protected password file. Set `R2_ENDPOINT` to the operator's S3-compatible endpoint. Use separate AWS CLI profiles for state, mail and the AWS landing bucket. Use the same Cloudflare account and SST configuration as the approved release. Confirm the existing state bucket, app and stage before accessing SST.

```bash
set -euo pipefail
umask 077
stage=operator-123456
point=$(mktemp -d /secure/backups/capture.XXXXXXXX)
mkdir "$point/sst-state"
pg_dump --format=custom --no-owner --no-acl --file="$point/database.dump" service=operator_backup
aws --profile state-read --endpoint-url "$R2_ENDPOINT" s3 sync \
  s3://sst-state/ "$point/sst-state/" --only-show-errors
NO_COLOR=1 node node_modules/sst/bin/sst.mjs secret list \
  --config sst.self-host.config.ts --stage "$stage" >"$point/secrets.env"
```

Run SST only in the approved environment with its account variables and token supplied through your secret manager. Keep shell tracing disabled. Never log the export or upload the directory as a workflow artifact. Retain the whole dedicated state bucket including passphrase, app state and encrypted secret data. Record provider version IDs or inventory checksums separately.

For `managed` and `business`, export both buckets, even if empty. Set `LANDING_BUCKET` to the actual SES landing bucket from the installed stack. Preserve the full object keys. Compare source and saved counts, sizes and checksums, including attachments. For large deployments, use consistent provider snapshots with a verified export into this layout.

```bash
mkdir "$point/raw-mail" "$point/landing"
aws --profile mail-read --endpoint-url "$R2_ENDPOINT" s3 sync \
  "s3://$stage-raw-mail/" "$point/raw-mail/" --only-show-errors
aws --profile ses-read s3 sync "s3://$LANDING_BUCKET/" "$point/landing/" --only-show-errors
```

Save this as `installation.json` in the capture directory. Replace the example values. Use the installed profile (`web`, `gmail`, `gmail-live`, `managed` or `business`) and database (`planetscale` or `postgres`). Add `"imap": true` for IMAP and `"authMail": true` for an optional private mail relay. Business always requires its relay.

```json
{
  "version": 1,
  "stage": "operator-123456",
  "domain": "app.example.org",
  "build": "0123456789abcdef0123456789abcdef01234567",
  "profile": "managed",
  "database": "planetscale"
}
```

## Seal and rehearse

Use Bash, GNU tar, GnuPG and Docker on a trusted local machine. Use a dedicated checkout with dependencies installed. Verify the encryption recipient's **full fingerprint** independently. Choose a new archive name. The tool refuses overwrites, symlinks, missing exports and unexpected top-level files. Store the printed SHA-256 with the recovery record in a separate trusted location.

```bash
archive=/secure/backups/operator-123456-2026-12-31.gpg
vp run self-host:recovery seal --stage "$stage" --source "$point" \
  --archive "$archive" --recipient "$FINGERPRINT"
```

Resume the original installation once the consistent capture is complete and verified. Retain the previous known-good backup. Restrict access to staging until the encrypted copy has passed rehearsal, then dispose of plaintext according to your retention policy.

Prepare only the matching PostgreSQL 17 image before disconnecting. For PlanetScale, build the local TIN-compatible test image with `docker build -t quieter-local-postgres:17 -f infra/docker/semantic-search-postgres.Dockerfile .`. For PostgreSQL without TIN, use `docker pull pgvector/pgvector:pg17@sha256:b513c48566e4777cd3370451400000c78eda6a08131d68f4c31d4a76f27bd8fd`.

Use a local Docker daemon and a private encrypted temporary filesystem large enough for the extracted copy. Only open archives you created. Load the decryption key into your GPG agent and set `RECORDED_SHA256` from the independent record.

```bash
vp run self-host:recovery rehearse --stage "$stage" \
  --archive "$archive" --sha256 "$RECORDED_SHA256"
```

Rehearsal verifies the archive digest, expected stage, SST key inventory, database restore, migration names and checksums, installation marker and search index. It checks referenced raw mail files against the restored rows. The disposable PostgreSQL container has no network, published ports, host mounts or application credentials. No Workers, consumers, billing handlers or delivery jobs start. The tool removes the database and temporary files on exit. After an interrupted run, check for residual plaintext and disposable containers.

The check cannot prove the exported credentials still work, reconstruct expired queue entries, verify object contents against the source, or recover Gmail messages deleted at Google. Check your source inventory and provider records. Rehearse restoring provider configuration separately in a restricted operator test account.

## Rehearse a database upgrade

For an upgrade drill, use a separate disposable PostgreSQL copy on loopback with **all application processes stopped**, no outbound connectivity and no production tunnels. The encrypted archive rehearsal above runs without network access and discards its database. It never runs pending migrations. For this additional drill restore the same dump into a local test instance with the documented roles, grants and marker. Supply the test migration URL as `DATABASE_MIGRATION_URL` and the test runtime URL as `DATABASE_URL` through a private local environment. Use the candidate checkout. Select `--engine tin` or `--engine postgres`.

```bash
vp run self-host:upgrade-local check --engine tin --check-roles --installation-schema operator_123456
vp run self-host:upgrade-local disable-delivery --engine tin
vp run self-host:upgrade-local migrate --engine tin --check-roles --installation-schema operator_123456
vp run self-host:upgrade-local check --engine tin --check-roles --installation-schema operator_123456 --require-delivery-disabled --json
```

The first check reports pending and blocked migrations. The next command turns off database mail dispatch on the disposable copy. It cannot stop provider watches, consumers or other processes. Migration refuses an enabled dispatch setting or legacy relay slot. For a reviewed contract migration, append `--allow-contract` to the local check and migration after reviewing the SQL. Compare the row counts, search index and ledger digest with your expected result. The hosted workflow uses the separate [commit approval](self-hosting-deployment.md#review-database-changes).

## Recover service

1. Stop traffic and consumers. Preserve the failed installation and any newer data. For an application regression, prefer [application rollback](self-hosting-rollback.md). Never reverse a migration by replacing the live database with an old dump.
2. Repeat the rehearsal with `--extract /secure/recovery/new-directory` to retain a verified plaintext copy in a new private directory. Keep the restored instance isolated from provider endpoints. Create a fresh database and the original roles. Restore with `pg_restore --exit-on-error --no-owner --no-acl` as the migration owner into the empty database, arranging extension installation with the administrator. Reapply [runtime grants](self-hosting-deployment.md) and verify ownership, extensions, index and migration history. Preserve the original installation marker.
3. Restore the exact raw object keys and compare checksums. Reconcile landing objects with database receipts before replaying any event. Restore the matching state, passphrase and secret versions as a unit only if state was lost. Keep the same account, fork, stage, domain and database identity. Never copy production SST state to a second active installation. A changed identity needs a separately reviewed migration.
4. Reconcile newer writes, Gmail history, watches, Polar events, scheduled sends and idempotency records against provider receipts. Investigate uncertain deliveries before retrying. Retain the original token keys. Check that the owner can still decrypt a dedicated test mailbox. Run a protected preview, review pending **forward** migrations and resource changes, then approve deployment only after resolving discrepancies.
5. Keep traffic restricted until [diagnostics](self-hosting-diagnostics.md), role checks, access isolation and a controlled mail round trip pass. Resume one consumer at a time, verify backlogs and resume external delivery last. Record the recovery time, data loss and outstanding reconciliation work.
