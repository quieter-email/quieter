# Roll back an application release

Use this procedure when a deployment introduced an application regression and the previous code can still read the current data. It prepares a patch for a new release through the fork's protected `main` branch. It leaves the running deployment untouched until you approve that release.

If sign-in fails after a key rotation, the database points to the wrong role, or mail stops after a DNS change, fix the configuration first. An application patch cannot repair those failures.

## Identify both builds

1. Read `buildId` from `https://YOUR_WEB_HOST/api/health`. If health is unavailable, inspect the published Worker's `QUIETER_BUILD_ID` and the last deployment log. Check that the release finished publishing every enabled service. Resolve any partial deployment before treating one commit as the current build.
2. Find the last healthy deployment of **this installation**. Confirm that the profile, provider accounts, bindings, keys and delivery configuration still match. Check for changes to stored data, queued events, existing sessions and payment callbacks. Older code must understand what the newer release wrote.
3. In a clean checkout of your fork, fetch `origin/main`. Confirm that its commit matches the failing build. If the branch has advanced, prepare a forward fix on the latest revision so you keep the intervening work.

## Prepare and inspect the patch

Set `CURRENT` and `HEALTHY` to the full 40-character commit IDs. Run these commands from the repository root.

```sh
git fetch origin main
git switch -c repair-mail origin/main
vp install --frozen-lockfile
vp run self-host:rollback --from "$CURRENT" --to "$HEALTHY"
```

The command requires a clean checkout at `CURRENT` and an earlier `HEALTHY` commit in its history. It checks that Git can apply the reverse diff and writes a new file under `.scratch/`. It leaves both the index and tracked files unchanged. Copy the exact printed path into `PATCH`.

```sh
git apply --stat "$PATCH"
less "$PATCH"
git apply --check --index "$PATCH"
```

The patch restores **all** changed application source files in the supported directories, including additions and deletions. It covers the web app and the app, UI, authentication, billing, Gmail, calendar, AI and oRPC packages. It leaves guides and external test directories in place. Review every change for fixes you must retain, especially mailbox access checks, billing and credential handling. If you need only one of several changes reverted, prepare a smaller forward fix instead.

The command refuses symlinks, executable files, configuration filenames and changes outside its supported paths, including provider workers, infrastructure, deployment workflows, package manifests, dependencies, environment definitions, database schema and migrations. File checks cannot prove compatibility with live bindings or data. If it refuses, port the relevant fix onto the current code. Keep newer migrations and database state. After a compatible expansion, leave new columns and tables in place. If data changed shape, restore read compatibility first and use a reviewed forward migration for any repair. Never restore an old database over newly accepted mail to roll back an app.

## Release and verify

After reviewing the patch and confirming the data is compatible, apply it on the repair branch.

```sh
git apply --index "$PATCH"
git diff --cached --check
vp check
vp test
vp run db:check
vp run check:boundaries
vp run check:bundles
vp run @quieter/web#build
git status --short
```

Reproduce the original failure locally and verify the fix. Review the final diff, commit the repair and open a pull request in your fork. After merge, run **Self-host Quieter → preview**, compare the targets with deployment records and confirm that the installed commit still matches `CURRENT`. Enter that installed commit in `previous_build` when you approve **deploy** on protected `main`. Keep the existing profile, database, raw mail, secrets and deployment state.

Run the [release checks](self-hosting-diagnostics.md) against the **new merge commit**. Check sign-in and the affected operation. For mail incidents, reconcile queued and uncertain sends before retrying. For billing incidents, compare payment records and webhook deliveries before issuing credits or retrying purchases. Record the new healthy build ID.
