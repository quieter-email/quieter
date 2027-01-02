# Electron desktop

The [desktop runtime and release evidence](desktop-release.md) record defines the runtime decision, measurement budgets, and remaining platform acceptance.

`apps/desktop` packages the React application locally with Electron, electron-vite, Vite+, and electron-builder. Check [`apps/desktop/package.json`](../apps/desktop/package.json) at the build's source revision for the pinned runtime and tooling versions. Desktop shares mail, compose, chat, settings, onboarding, shortcuts, query persistence, and styles with the website through `@quieter/app`. It uses the same `@quieter/ui` design system. Web server functions remain in `apps/web`.

Web and desktop auth use the same centered `AuthLayout` and the landing page's closing atmospheric shader.

## Local development

Run the normal isolated development setup first:

```sh
vp install
vp run dev:setup
vp run dev
```

In a second terminal:

```sh
vp run dev:desktop
```

The web backend defaults to `http://localhost:3000`, the desktop renderer uses `127.0.0.1:5178`, and live updates use `ws://127.0.0.1:8787/mail/live`. `dev:desktop` never defaults to production. Check occupied ports before starting either process. Use an ignored `.env.desktop.local` to set `DESKTOP_SERVER_URL` and `DESKTOP_MAIL_UPDATES_URL` when using different development ports. Set the renderer port in `apps/desktop/electron.vite.config.ts` if 5178 is occupied. Keep the backend's public URL and identity callback URLs consistent with the selected backend port. Run `vp run env:doctor` after local configuration changes.

Start `vp run dev:workers` separately when verifying live mail updates or mail processing. Existing development mailbox ownership rules still apply; desktop does not start background mail processing itself. Never enable competing Gmail watches or write to a shared external mailbox without dedicated test ownership. Stop the Electron process and development server trees after verification.

## Self-hosted desktop

The business profile supports a desktop build for one installation. Set `SELF_HOST_DESKTOP=true` in the protected deployment environment and deploy the web app first. This enables browser sign-in and Gmail setup for the desktop client. Third-party connectors and MCP stay disabled.

Build from the same revision as the server. Pass only these public settings to the build shell, using the same values as the deployment. Keep signing keys, OAuth secrets and database credentials out of the build.

```sh
export SELF_HOST_PROFILE=business SELF_HOST_DESKTOP=true
export SELF_HOST_DOMAIN=mail.example.org
export SELF_HOST_LIVE_DOMAIN=updates.example.org
export SELF_HOST_API_DOMAIN=api.example.org
export SELF_HOST_BRAND="Example Mail"
export SELF_HOST_SUPPORT_EMAIL=support@example.org
export SELF_HOST_SITE_URL=https://example.org
export SELF_HOST_PRIVACY_URL=https://example.org/privacy
export SELF_HOST_TERMS_URL=https://example.org/terms
vp run package:desktop
```

The app embeds the web origin, live socket and public settings. Changing the server requires a new build. Confirm that sign-in opens `https://mail.example.org/desktop/auth`, that the browser returns to the app and that the Console API reference opens `https://api.example.org/openapi.json`. Check live updates with a dedicated mailbox. A separate data directory for each web hostname keeps local mail and login state isolated.

The default installer identity, icon and `com.quieter.desktop` callback scheme are shared with the upstream app. Install one build at a time. For distribution, use your own signing credentials and review the installer metadata in [electron-builder.yml](../apps/desktop/electron-builder.yml).

## Authentication and browser flows

The desktop welcome screen opens `/desktop/auth` in the system browser using `@better-auth/electron`, preserving its PKCE challenge and state. Existing browser sessions can approve the desktop directly. Successful authentication returns through `com.quieter.desktop:/auth/callback`; the browser also offers a short-lived code when protocol registration is unavailable. The code can only be redeemed by the app that started that sign-in. Google identity and Gmail permissions remain separate.

Electron keeps sessions in the main process. Its storage is encrypted using the operating system keychain, and credentials are scoped to the backend origin. Linux requires a supported Secret Service or KWallet backend; plaintext storage is refused. The renderer has no Node integration and runs sandboxed with context isolation. Guarded IPC and an allowlisted `quieter-app://app/api` proxy keep session cookies out of the renderer. Chat responses stream through the proxy; signed live-update sockets connect only to the configured origin.

Gmail connection, external connectors, checkout, legal pages, and passkey management open in the system browser. Returning to the desktop refreshes server state. Browser analytics and consent scripts are not initialized by the desktop entrypoint.

## Reminder notifications

Enable native notifications from the Reminders tab. The preference belongs to the signed-in account. Notifications contain generic text rather than reminder titles or mail content. Clicking one restores the app and opens its mailbox and reminder. Sign-out clears active notifications.

Delivery requires the app to be running or minimized. Fully quitting the app stops delivery until it opens again. Missed reminders remain in the reminder list. Operating-system notification settings can block popups. Unsigned macOS development builds cannot prove native notification delivery. See [personal mailbox reminders](reminders.md) for scheduling and retry behavior.

Deploy server support for the fired-reminder filter before distributing the updated desktop build. Desktop uses this filter to recover due notifications after reconnect, and keeps a short overlap when advancing its checkpoint. On macOS, closing the window keeps the app and reminder delivery active until Quit.

## Build and package

```sh
vp run build:desktop
vp run package:desktop
vp run @quieter/desktop#dist
```

`package:desktop` produces an unpacked application under `apps/desktop/release`. `dist` produces the host platform's installer (NSIS on Windows, DMG/ZIP on macOS, AppImage/DEB on Linux). All main and preload dependencies are bundled. Runtime backend configuration stays validated by `@quieter/env/desktop`. Without self-host settings, the app defaults to `https://quieter.email` and `wss://updates.quieter.email/mail/live`. Supply both runtime endpoint overrides together.

The build generates the desktop's squircle icon from the shared brand artwork. Web icons keep their existing shape.

Sender-logo URLs come from the web backend, using its `VITE_LOGO_DEV_PUBLISHABLE_KEY`. Desktop image requests from the main app frame send the configured backend origin as their referrer so domain-restricted image keys work as they do on the website. Private route paths and query parameters are excluded. Missing company or personal logos still use the shared initial fallback.

The desktop build workflow runs only when started manually from GitHub Actions. It produces platform artifacts without publishing a release. Signing, Apple notarization, and release distribution require separate release credentials and authorization. There is no updater endpoint configured. Before distributing a build, deploy the matching server Electron plugin, `/desktop/auth`, and `/api/desktop/session` through the protected web deployment workflow. The Electron plugin uses existing auth tables; no migration is needed.

### Obtain a preview build

Desktop is in preview. Public installers are unavailable. If you have repository access and approval to test a candidate, open the successful **Desktop build** run for the agreed source commit under Actions. Download the matching artifact from that run, or use its run ID with GitHub CLI:

```sh
gh run download <run-id> --name quieter-windows-latest
```

Use `quieter-macos-latest` for macOS or `quieter-ubuntu-24.04` for Linux. Before installing, check `release-size.json` in the archive for the requested commit and compare the installer's SHA-256 with the recorded hash. If the artifact expired, ask a maintainer to run **Desktop build** for the same revision. See the [release acceptance record](desktop-release.md#release-acceptance-status) for the open platform gates.

Packaged error reporting uses the public `VITE_SENTRY_DSN` at build time, supplied by the manual workflow's repository variable. Main-process failures and renderer errors use the shared privacy filters. Local development reporting stays disabled unless `VITE_QUIETER_LOCAL_TELEMETRY=true` is explicitly set.
