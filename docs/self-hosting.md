# Try Quieter on your machine

Use a clean checkout, [Vite+](https://viteplus.dev/) and a local Docker Engine with Linux containers. This walkthrough runs the app on your machine with a disposable PostgreSQL database. You do not need a Quieter account, AWS access, PlanetScale credentials or Google credentials.

The local app logs sign-in links to your terminal. Keep it on loopback and use synthetic data. The default test image uses Lead for TIN compatibility. To use [PostgreSQL without TIN](self-hosting-postgres.md), run `vp run self-host:local --database postgres` on first setup. Never use it for production mail.

For a hosted installation, start with the [Release 1 operator guide](self-hosting-operations.md). It covers provider ownership, costs, approvals, upgrades, [diagnostics](self-hosting-diagnostics.md), [backups](self-hosting-recovery.md), [rollback](self-hosting-rollback.md) and shutdown. Hosted profiles are experimental.

## Start the app

Run these commands from the repository root in a shell without exported database or provider credentials. Leave `.env.local` absent on the first run.

```bash
vp install --frozen-lockfile
vp run self-host:local
vp run dev
```

The first setup builds the [PostgreSQL 17 image](../infra/docker/semantic-search-postgres.Dockerfile), generates private local keys in the ignored `.env.local`, runs `env:doctor` and applies the committed migrations. Docker publishes PostgreSQL on `127.0.0.1:55432`. To choose another port, use `vp run self-host:local --port 55433` on the first run. Port 6432 is reserved for pooled connections.

1. Open [the sign-in page](http://localhost:3000/auth). The public website runs on port 3001.
2. Enter `operator@example.test` and choose **Continue with magic link**.
3. Open the link printed by the web process in the same browser. Keep the link private. The app creates a local account with no connected mailbox.

Real Gmail needs your own Google clients and a dedicated test mailbox. Local provider writes are restricted. This setup creates no public DNS records, watches or mail delivery infrastructure.

## Add a sample inbox

Stop the web processes with Ctrl+C after signing in. Generate the local Worker keys and start the web app with its background Workers.

```bash
vp run dev:setup
vp run dev:full
```

In a second terminal, run the following command with the address you used to sign in.

```bash
vp run dev:fixtures operator@example.test
```

Open the localhost URL printed by the command. The sample inbox uses local storage and cannot receive internet mail. Running the command again restores the same sample message without duplicating it. See [local mail fixtures](development.md#running) for more examples.

## Stop and restart

Stop the web processes with Ctrl+C. Then run the following command.

```bash
vp run self-host:local --stop
```

The stopped container retains the database. Keep it and `.env.local` together. The file contains the container identifier and encryption keys. Deleting the container or pruning stopped containers can make the data inaccessible.

Run `vp run self-host:local` again to start the same container and apply pending migrations. Then run `vp run dev`. If the image build or migration fails, fix the reported error and retry the same command. If the checkout already has an unrelated `.env.local`, use a fresh checkout. The command refuses to overwrite the file.

## Plan a hosted installation

After installing dependencies, run one of these commands with your intended public hostname. The planner works offline and needs no Docker engine or credentials.

```bash
vp run self-host:plan --profile gmail --domain mail.example.org
vp run self-host:plan --profile gmail --domain mail.example.org --live --live-domain live.example.org
vp run self-host:plan --profile managed --domain mail.example.org
vp run self-host:plan --profile business --domain mail.example.org
```

Use the checklist to review accounts, callback URLs and secret names. Gmail adds push notifications with `--live`. [Managed mail](self-hosting-managed.md) omits Gmail. The [business profile](self-hosting-business.md) combines both providers with public signup and paid subscriptions. Use `--gmail-domain` for push and `--live-domain` for shared inbox updates. Never put credentials in the command arguments.

The planner defaults to PlanetScale. Add `--database postgres` for the [PostgreSQL option](self-hosting-postgres.md). The planner does not validate provider accounts, set secrets, change infrastructure or deploy the app. The [experimental private web release](self-hosting-deployment.md) supports private sign-in with [optional Gmail and live updates](self-hosting-gmail.md). See the [implementation plan](self-hosting-plan.md) for milestones and acceptance criteria.
