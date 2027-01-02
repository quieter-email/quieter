# Deploy a private Quieter web app

This experimental release runs the web app on your Cloudflare account with your own database and Google sign-in client. PlanetScale with TIN is the default. New installations can also choose [PostgreSQL without TIN](self-hosting-postgres.md). One verified account can sign in and administer the installation. The sign-in page and health endpoint are public. Keep the installation free of real mail until you have tested your deployment and recovery process.

The private web release has been exercised locally. A first deployment and repeat deployment against live operator accounts still need verification. For optional Gmail, live updates, approved users and transactional email, see [Run a private Gmail client](self-hosting-gmail.md). For custom domains and team mailboxes, follow [managed mail setup](self-hosting-managed.md). For public signup and paid subscriptions, start a separate [business installation](self-hosting-business.md). To try Quieter without provisioning paid services, use the [local setup](self-hosting.md).

## Prepare the fork

1. Fork the repository, enable Actions and protect `main`. Review the code that will run with your credentials. Use the [Self-host Quieter workflow](../.github/workflows/self-host.yml) only in your own fork.
2. Create a [GitHub environment](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments) named `self-host`. Restrict it to `main`. Configure required reviewers and prevent self-review where your GitHub plan supports it. Keep release credentials in this environment. The workflow checks the protected ref, event, repository and workflow path. Review rules are enforced by GitHub.
3. Find the numeric repository ID in the `id` field of GitHub's `GET /repos/OWNER/REPO` response. One fork owns one installation. For example, repository 123456 uses SST stage `operator-123456`, Worker `operator-123456-web`, Hyperdrive `operator-123456-database` and database schema `operator_123456`.

## Prepare the database

For the default setup, choose your own [PlanetScale Postgres](https://planetscale.com/docs/postgres/tutorials/planetscale-postgres-quickstart) branch and region. Create an empty logical database such as `operator_mail` and two distinct login roles. Reserve the default administrative credentials for setup. Use the direct endpoint on port 5432. The release rejects the default `postgres` database, Quieter deployment names, pooled connections and target overrides.

The following example assumes the roles already exist. Substitute your names and repository ID. Run the first block as an administrator connected to **your new database**. Keep the runtime role outside the migration role and any groups that confer DDL privileges.

```sql
-- Omit this first statement for SELF_HOST_DATABASE=postgres.
CREATE EXTENSION IF NOT EXISTS tin;
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
GRANT CONNECT ON DATABASE operator_mail TO operator_migrate, operator_runtime;
GRANT CREATE ON DATABASE operator_mail TO operator_migrate;
GRANT USAGE, CREATE ON SCHEMA public TO operator_migrate;
GRANT USAGE ON SCHEMA public TO operator_runtime;
```

Confirm that vector and pg_trgm are installed in `public`. Connect as the migration role to the same database. The empty schema marks the installation you intend to deploy. Quieter checks its owner before running migrations. Set default privileges before creating or restoring any tables and sequences. If you are [restoring a backup](self-hosting-recovery.md#restore-the-database), **skip CREATE SCHEMA**. The backup includes the marker.

```sql
CREATE SCHEMA operator_123456;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO operator_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO operator_runtime;
```

Confirm backups and restore access before the first release. Keep both URLs in the form `postgresql://USERNAME:ENCODED_PASSWORD@HOST:5432/operator_mail?sslmode=verify-full`. Include the PlanetScale branch suffix in each connection username when supplied. Use the underlying role names in SQL. Both users must target the same branch. The migration URL stays in the database steps.

## Prepare Cloudflare and Google

- Use a dedicated Cloudflare account with an active zone, Workers, Hyperdrive and R2 enabled. Select an unused subdomain such as `mail.example.org`. Leave DNS for that exact hostname empty. The deployment creates one Worker custom domain. It leaves MX records and the zone apex alone.
- Upload the CA certificate for your database endpoint and [enable it for Hyperdrive](https://developers.cloudflare.com/hyperdrive/configuration/tls-ssl-certificates-for-hyperdrive/). Keep its certificate ID. Hyperdrive uses `verify-full` and disables query caching.
- Scope a Cloudflare API token to your account and zone. Allow reading the zone, DNS records and CA certificate, managing Workers scripts, custom domains, routes and Hyperdrive, and managing R2 buckets and objects. Restrict access to the private `sst-state` bucket. It holds deployment state, secrets and their passphrase. The workflow refuses an existing bucket without this installation's state.
- Create a Google OAuth web client for sign-in. Register your HTTPS origin and exactly `https://mail.example.org/api/auth/callback/google` with your own hostname. Add the owner as a test user if needed. Use a Gmail address or a Google Workspace identity with a hosted-domain claim. Gmail requires a separate client.

## Configure the self-host environment

| GitHub environment variable | Value |
| --- | --- |
| `SELF_HOST_REPOSITORY` | Exact fork name such as `owner/quieter` |
| `SELF_HOST_DOMAIN` | Lowercase hostname without scheme, path or port |
| `CLOUDFLARE_DEFAULT_ACCOUNT_ID` | Account that owns the zone, Worker, Hyperdrive and R2 |
| `SELF_HOST_ZONE_ID` | Active Cloudflare zone ID |
| `SELF_HOST_CA_CERTIFICATE_ID` | Cloudflare ID for your database CA |
| `SELF_HOST_DATABASE` | `planetscale` (default) or `postgres` on a new installation |
| `SELF_HOST_DATABASE_HOST` | Direct database hostname |
| `SELF_HOST_DATABASE_NAME` | Dedicated logical database name |
| `SELF_HOST_RUNTIME_ROLE` | Full runtime connection username |
| `SELF_HOST_MIGRATION_ROLE` | Full migration connection username |

| GitHub environment secret | Value |
| --- | --- |
| `SELF_HOST_CLOUDFLARE_API_TOKEN` | Token scoped to the target account and zone |
| `SELF_HOST_DATABASE_URL` | Direct runtime URL used to create Hyperdrive |
| `SELF_HOST_DATABASE_MIGRATION_URL` | Direct migration URL |
| `SELF_HOST_GOOGLE_AUTH_CLIENT_ID` | Google sign-in client ID |
| `SELF_HOST_GOOGLE_AUTH_CLIENT_SECRET` | Google sign-in client secret |
| `SELF_HOST_OWNER_EMAIL` | Verified Google address you designate as administrator |

## Review database changes

Preview checks both database roles, default grants, installed extensions and the search index. It compares the migration ledger with the selected engine’s SQL. Missing, changed, duplicated or unknown history needs investigation. Restore the correct release and database pair. Never edit the ledger to pass preview.

For a new database the workflow applies the reviewed baseline. On upgrades, leave **reviewed_contract_build** blank for compatible additions. If preview blocks a contract migration, inspect every pending SQL file and the previous application's read and write paths. Plan downtime if the two releases cannot run together. Rehearse recovery and test the upgrade on an isolated copy. Once approved, enter the full **candidate** SHA in **reviewed_contract_build** for preview and deploy. Use the **installed** SHA in **previous_build**. A new candidate needs a new review. This exception cannot approve a mismatched ledger or an unsupported extension.

In particular, [the retention migration](../packages/database/drizzle/20261231000445_blushing_firebird/migration.sql) initializes discard dates on existing Trash and Spam messages. The managed maintenance job permanently deletes eligible mail after 30 days in those folders. Review that policy before deploying. Suspending the installation does not itself delete mail.

## Preview, deploy and verify

1. Open **Actions → Self-host Quieter → Run workflow** on `main`. Choose **preview** and type the hostname. Preview reads both database identities, extension and grant information, Cloudflare resources and state metadata. For existing installations it also reads SST Secrets privately and checks the installation target and required generated keys. It makes no provider writes and runs no migrations.
2. Check the target IDs, roles, hostname and recurring resources in the log. Review costs for Workers, Hyperdrive, R2 and your database provider. Before upgrading, [rehearse a recovery copy](self-hosting-recovery.md) and copy the installed web commit from preview into the **previous_build** field. Leave it empty for a first deployment or same-build retry. A stale value stops the release. Review the candidate commit and its migrations before approving **deploy** for the same hostname. Deploy repeats the checks, initializes SST Secrets, runs the SST diff, applies migrations and publishes the Worker. There is no second approval between these steps.
3. The workflow [checks each enabled public service](self-hosting-diagnostics.md) before the step that enables managed dispatch. Existing delivery stays active during normal upgrades. Check that `/api/health` reports the deployed commit. Visit `/auth`, sign in as the designated owner, reload and verify that another Google identity cannot sign in. Repeat the deployment and confirm that the Worker, database, session and keys persist.

SST generates the session signing key once. The Worker receives the sign-in credentials, signing key, owner email and a Hyperdrive binding. To change the owner, update the owner secret and redeploy. The old owner loses administrator access when the new Worker takes over. They retain sign-in only if separately approved. Existing data stays with its original account.

If a release fails, inspect the failed step and Cloudflare resources before retrying. Restore missing state and secrets from your private backup. A matching installation can retry the forward migrations. A partial resource conflict requires manual review. Never delete the state bucket to bypass a conflict. For a code rollback, revert through protected `main` and confirm compatibility with the current schema. A code rollback cannot undo a database migration.

Use [the operations guide](self-hosting-operations.md) for credential rotation and shutdown. For an [application rollback](self-hosting-rollback.md), preserve infrastructure and schema. Add nullable or defaulted fields first, support both data shapes, backfill in resumable batches and verify the previous application still works. Retire obsolete data only in a separately approved release after the rollback window closes.
