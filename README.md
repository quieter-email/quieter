[![badge](https://shieldcn.dev/npm/quieter.svg?variant=secondary&size=xs&font=geist&color=191a1c&valueColor=ffffff&labelTextColor=8f8f8f)](https://www.npmjs.com/package/quieter) [![badge](https://shieldcn.dev/github/quieter-email/quieter/license.svg?variant=secondary&size=xs&font=geist&color=191a1c&valueColor=ffffff&labelTextColor=8f8f8f)](https://github.com/quieter-email/quieter) [![badge](https://shieldcn.dev/x/mention/quieteremail.svg?variant=secondary&size=xs&font=geist&color=191a1c&valueColor=ffffff&labelTextColor=8f8f8f)](https://x.com/quieteremail)

# quieter

quieter is an experimental email client for Gmail accounts and organization-managed mailboxes. It combines a focused mail workspace, compose and search tools, mailbox-scoped AI assistance, managed mail delivery, and privacy controls in one application. Every account starts with a normal team; there is no separate personal workspace.

> quieter is still under development. It is not ready for production users, important mail, or self-hosting without substantial operational work.

## Self-hosting

[Try Quieter locally](docs/self-hosting.md) with Docker, or [deploy a private web app](docs/self-hosting-deployment.md) on Cloudflare with PlanetScale or [PostgreSQL without TIN](docs/self-hosting-postgres.md). [Add Gmail](docs/self-hosting-gmail.md) with your own Google clients and optional live updates. [Host managed mail](docs/self-hosting-managed.md) on your own AWS and Cloudflare accounts, including the transactional API and optional IMAP. The experimental [business profile](docs/self-hosting-business.md) combines both mail providers with public signup, your branding and Polar billing.

Use the [Release 1 operator guide](docs/self-hosting-operations.md) to plan costs and permissions, check an upgrade, rehearse recovery or suspend service while keeping mail.

## Repository Policy

The source is available under the [MIT license](LICENSE), but this is not a community-maintained project. General feature contributions, support requests, and public bug reports are not accepted.

Security reports are the exception. Report vulnerabilities privately through [GitHub private vulnerability reporting](https://github.com/quieter-email/quieter/security/advisories/new). Read [SECURITY.md](SECURITY.md) and [CONTRIBUTING.md](CONTRIBUTING.md) before contacting the project.

## What Is Here

- A TanStack Start web application with Gmail and managed mailbox workflows
- A typed oRPC API boundary between the application and database
- Better Auth identity, passkey, organization, and API-key integration
- Gmail OAuth, synchronization, drafts, labels, live updates, and mailbox automation
- Managed inbound and outbound email through the SST-owned mail stack, with shared labels, structured search, and automatic organization rules
- Deployment-safe backend module boundaries with CI checks for worker imports and handler bundles
- Mailbox-scoped chat with streamed server-side generation and Gmail tools
- Polar SDK billing integrated with Better Auth
- Browser-only c15t consent preferences and consent-gated analytics

## Technology

| Area                  | Stack                                               |
| --------------------- | --------------------------------------------------- |
| Runtime and workspace | Node, Vite+                                         |
| Web                   | TanStack Start, TanStack Router, React, Vite, Nitro |
| API and data          | oRPC, TanStack Query, Drizzle, PostgreSQL           |
| Authentication        | Better Auth                                         |
| UI                    | Tailwind CSS 4, `@quieter/ui`, Base UI, Tiptap      |
| Infrastructure        | SST, Cloudflare Workers, AWS mail/background jobs   |
| Quality               | Vite+ (Oxfmt, Oxlint, type-aware checks, Vitest)    |

## Start Here

| Document | Purpose |
| --- | --- |
| [Development](docs/development.md) | Install, configure, run, test, and change the code locally |
| [Architecture](docs/architecture.md) | Package boundaries, request flows, and system invariants |
| [Database safety](docs/database-safety.md) | Local database rules and production role separation |
| [Staging and promotion](docs/staging-deploy.md#deploy-and-promote) | Merge features into `main`, test on staging, then promote `main` to `prod` |
| [Deployment](docs/deployment.md) | CI, production deployment, secrets, and operational checks |
| [Security policy](SECURITY.md) | Private vulnerability reporting |
| [Contribution policy](CONTRIBUTING.md) | What external changes may be accepted |
| [Agent instructions](AGENTS.md) | Detailed repository constraints for coding agents |

## Try it without team access

With [Vite+](https://viteplus.dev/) and Docker, start from a clean checkout without an existing `.env.local`.

```bash
vp install --frozen-lockfile
vp run self-host:local
vp run dev
```

Open [local sign-in](http://localhost:3000/auth) and use the magic link printed in your terminal. See [local setup and shutdown](docs/self-hosting.md) for details.

To preview the requirements for your own domain, run `vp run self-host:plan --profile gmail --domain mail.example.org`. The planner also supports `managed` and `business`. Add `--database postgres` for PostgreSQL without TIN. The default uses PlanetScale with TIN.

## Team development

Install [Vite+](https://viteplus.dev/) for the pinned Node runtime and dependencies. Get access to the shared PlanetScale `quieter_dev` database and an approved development SST Secret stage. Sign in to the development AWS profile to pull that stage's secrets. See [Development](docs/development.md) for the approved database host and platform setup.

```bash
vp install --frozen-lockfile
cp .env.example .env.local
vp run secrets:dev pull local-yourname
vp run env:doctor
vp run db:migrate
vp run dev
```

On Linux, use the commands above. On Windows PowerShell, use `Copy-Item .env.example .env.local` for the copy step. Replace `local-yourname` with your development stage and set `QUIETER_LOCAL_PLANETSCALE_HOST` to the approved hostname before pulling secrets.

`vp run dev` starts the app on port 3000 and the public site on port 3001. To include background processing and live mail, run `vp run dev:setup` once, then use `vp run dev:full`. Use `vp run dev:workers` to add background Workers to an already running web session. See [Development](docs/development.md) for provider setup and the SST-linked local session.

## Common Commands

```bash
vp run dev                # app and public site
vp run dev:full           # app, public site, and background Workers
vp run dev:workers        # background Workers only
vp run dev:sst --stage local-yourname  # SST-linked local session
vp run env:doctor        # verify local database and background-work isolation
vp check                 # format, lint, and type-check
vp test                  # all tests
vp run -r build          # build every workspace package in dependency order
vp run db:generate       # generate a migration after changing schema.ts
vp run db:check          # validate migration history and schema drift
vp run db:migrate         # apply committed migrations to the configured development database
```

Before finishing a change, run:

```bash
vp check --fix
vp test
vp run -r build
```

## Status

The codebase changes quickly. The committed schema, migrations, tests, workflows, and package boundaries are authoritative when documentation and implementation disagree.
