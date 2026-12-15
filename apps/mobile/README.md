# Quieter mobile

The Expo app uses the same typed oRPC client and TanStack Query policy as Quieter on the web. It targets Android and iOS. The [mobile designs in Paper](https://app.paper.design/file/01M67920912B7N0WCQ8N924QN0/Pb22) show the platform controls and interaction states.

Shared native controls live in `packages/ui/native` (`@quieter/ui-native`). They use the web design system’s Geist type scale and semantic colors while keeping React aligned with the Expo SDK. Screen layouts, mailbox state and platform menus live in `apps/mobile/src`.

## Run locally

From the repository root, install the workspace.

```bash
vp install
```

Use a Quieter web environment that includes the mobile handoff in this branch. The app defaults to `https://quieter.email`. Set `EXPO_PUBLIC_QUIETER_ORIGIN` to an HTTPS development origin reachable by both the phone and its browser for local work. Loopback HTTP is supported for local development where the platform permits it. Use a test account and mailbox. Mail actions and calendar invitations affect the connected account.

Build and install the app on a device or emulator. Android requires the Android SDK and a JDK. iOS requires macOS and Xcode.

```bash
# From apps/mobile, choose the platform to build.
vp exec expo run:android
vp exec expo run:ios
```

These builds register `com.quieter.mobile://auth/callback`. Expo Go can display the welcome screen but cannot register Quieter’s callback. Rebuild after changing native dependencies, plugins, local Expo modules, or URL schemes. The Android PDF preview uses the local `modules/quieter-pdf` renderer. Builds without it keep Save or share. iOS uses Quick Look. For JavaScript-only edits, restart Metro from the repository root with `vp run @quieter/mobile#dev` and open the installed app.

## Sign-in and data

The system browser opens Quieter’s sign-in page and asks the user to approve the handoff. The mobile app exchanges a single-use code using its PKCE verifier. The signed session cookie stays in SecureStore, scoped to the configured origin. Each authenticated session gets its own query client. Signing out retires the mobile session and clears its cache. Onboarding and advanced administration open in the browser.

The Mail, Calendar and Assistant tabs share the active mailbox. The left drawer opens mail tools, folders, labels, mailbox switching, Reminders and Settings. Open Files from Search or a message. Console handles transactional email in the browser. Enable the workspace shortcut in Preferences for direct access. All inboxes combines connected mailboxes with a session-only selection. Reading, replying, opening attachments and undoing a send stay scoped to the source mailbox. Advanced automation editing opens in the browser. Calendar starts on three days and remembers the chosen view. Assistant can read mail and answer questions. Review pending assistant actions in the web app.

## Verify

```bash
vp run @quieter/mobile#typecheck
vp run @quieter/mobile#export
vp run check:boundaries
```

For a device check, sign in, close and reopen the app, switch mailboxes, and verify that search results and drafts stay with the correct mailbox. Try swipe-to-Done and Undo, open a conversation, expand the composer, and save a draft. Undo a held reply and confirm the draft reopens in the source mailbox. Check the All inboxes checklist and search for a filename. Open Files from a message, preview a PDF, share it and go back to that message. Try an invitation with a writable calendar and check that adding the event and responding are separate actions. Check native menus, system Back, keyboard insets, and light and dark appearance. Sign out and confirm that the browser session remains available.

Keep React, React Native, Gesture Handler, Reanimated and Worklets aligned with the installed Expo SDK. Uniwind patches Metro, so keep its `metro` and `metro-cache` versions aligned with the copies used by `@expo/metro`. The Expo dependency check skips the separate Metro peer because its recommendation differs from the version Expo loads.
