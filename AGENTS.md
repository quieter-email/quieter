# Quieter agent instructions

- Start each request with [pstack](.agents/skills/poteto-mode/SKILL.md) unless the user opts out. These repo rules take precedence over skill defaults.
- Use Vite+ (`vp`) for installs, package management, and project scripts.
- Work on a feature branch. Fetch `origin/main` before editing and before the final push. Merge new commits, preserve uncommitted work, and recheck affected changes.
- Edit this file only when the user asks.

## Boundaries

- `packages/*` must never depend on `apps/*`. Apps and UI use `@quieter/orpc` for database access.
- Keep provider details inside packages. When adding a mail flow, trace the existing data path and verify that optional metadata and derived behavior match.
- Read configuration through `@quieter/env`. Use `withRequestDatabaseClient` per Worker request. Run boundary and bundle checks when changing AWS or Cloudflare handler imports.
- Regenerate route trees and migration snapshots instead of editing them by hand.

## Security and isolation

- Use SST Secrets and linked bindings for sensitive values. Never expose secrets in deployed environment variables, Wrangler config, Git, logs, messages, or screenshots.
- Separate Google sign-in from Gmail OAuth and PKCE. Keep Gmail requests, credential decryption, and token refresh server-side. Encrypt stored credentials per user.
- Restrict Gmail to its owner. Require explicit grants for managed mailboxes. Include `mailboxId` in every mailbox-scoped query key, cache write, chat, compose session, and mutation.
- Load AI context through `loadAiAgentContext`. Never query `aiMemory` directly.
- Load analytics only after browser measurement consent. Exclude message content, searches, identifiers, email addresses, and private URL parameters.

## Database and operations

- Ask before irreversible actions. In production, use protected workflows and get explicit approval for database writes, migrations, role or credential changes, backups, and deploys.
- For [schema changes](docs/database-safety.md), edit `packages/database/src/schema.ts`, run `vp run db:generate`, review the migration, then run `vp run db:check`. Use expand/contract for breaking changes. Never rewrite migration history.

## Local development and debugging

- Follow [local setup](docs/development.md) and [integration rules](docs/development-integrations.md). Keep integrations runnable with development credentials only. Run `vp run env:doctor` after environment changes.
- Use only `quieter_dev` or loopback PostgreSQL. Reserve `db:push` and destructive resets for disposable local databases. Never run production migrations locally.
- Shared Gmail accounts need one watch owner and a separate development subscription. Test writes only with a dedicated mailbox or explicit ownership handoff.
- Check ports and reuse a matching server when possible. Record PIDs and ports. Stop your own process trees after verification and check that ports are free.

## Cloud sandboxes (Boat)

Use a Boat sandbox for builds, tests, untrusted code, Docker, and long jobs. Never run them on this computer.
Docs: https://docs.boat.dev/llms.txt. Prices and limits: run `boat limits`; never quote prices from memory.

- Create: `id=$(boat new --json | jq -r 'select(.event=="ready") | .id')`
- One-shot job: `boat run --push . -- npm test` (new sandbox, run, cost, delete; exits with the test exit code)
- Run: `boat exec "$id" --cwd my-app "npm test"` (30 s timeout; `--timeout 0` = no limit)
- Server: `boat exec "$id" --detach "npm run dev"`, then `boat exec "$id" --status <pid>`
- Copy files: `boat push "$id" ./my-app` (git-tracked files, to /home/user/my-app) or clone the repo inside the sandbox
- Public URL for a port: `boat ssh "$id" "host 3000 --private"`
- Always pass the sandbox id. `current` does not work in a non-interactive shell.
- When done: `boat stop "$id"` (keeps the disk for at least 14 days) or `boat delete "$id" --yes` (erases it)

## Design system

- Before UI work, read the [design guide](docs/design-system.md) and inspect the shared component in use.
- For substantial UI changes, design in [Paper](.agents/skills/quieter-design/references/paper-and-verification.md) first when available. Get feedback on meaningful alternatives before coding. Verify the app against the chosen design.
- Reuse `@quieter/ui` variants and theme tokens. Put shared appearance in `packages/ui`. In apps, never override shared styles, import Base UI or Vaul directly, or use native `<select>`.
- Animate in-place layout changes with [shared motion](docs/design-system.md#motion). Respect reduced motion. Check narrow layouts and both themes.
- Use shared overlay footers or `ActionFooter`. Give actions equal widths across the row. Order them secondary, destructive, then primary.

## Code style

- Keep TypeScript strict. Inline trivial helpers. Use TanStack Query for server state and TanStack Store for complex client state.
- For shortcuts, read the installed TanStack hotkeys and React hotkeys skills under `packages/app/node_modules/@tanstack/`.
- Use `toastError` from `#/lib/error-toast`. Show server messages verbatim for validation, authorization, and credit errors. Otherwise show a generic retry message and report unexpected failures to Sentry.
- Use plain language in product copy. Avoid internal provider and model names and middle dots.

## Finish

- For routine edits, inspect the diff. Run targeted checks only to resolve uncertainty. For substantial behavior, security, schema, or infrastructure changes, run `vp check --fix` and `vp test`. Build when relevant.
- Add tests only for risky behavior such as isolation, billing, concurrency, parsing, or complex state. Test outcomes, never copy, styling, or tuning values.
- Use Conventional Commits and leave unrelated edits untouched. Push the branch and open a PR unless one already exists. Report any verification gaps.
- For visual changes, attach screenshots to the PR with `gh pr edit --attach`. Include video when motion matters. Use sample data and verify uploads.
