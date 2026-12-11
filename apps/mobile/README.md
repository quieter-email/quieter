# Quieter mobile

This Expo workspace targets iOS and Android. It opens a blank root view during the Paper design phase. It runs without a Quieter account, local services, or secrets.

## Run locally

From the repository root, install the workspace and start Metro.

```bash
vp install
vp run @quieter/mobile#dev
```

Scan the QR code with a phone on the same network that has a [compatible version of Expo Go](https://expo.dev/go). To open an emulator or simulator, start one first and run the matching command below. The iOS simulator requires macOS and Xcode.

```bash
vp run @quieter/mobile#android
vp run @quieter/mobile#ios
```

The launch check passes when Expo Go opens the blank view without showing an error. Metro prints the bundle result. Stop Metro with `Ctrl+C` when done.

## Verify the toolchain

```bash
vp run @quieter/mobile#typecheck
vp run @quieter/mobile#export
cd apps/mobile
vp dlx expo-doctor
```

Keep React, React Native, Gesture Handler, Reanimated, and Worklets aligned with the [installed Expo SDK](https://docs.expo.dev/versions/latest/). [Uniwind](https://docs.uniwind.dev/quickstart) patches Metro, so keep its `metro` and `metro-cache` versions aligned with the copies used by `@expo/metro`. Expo's dependency check skips the separate `metro` peer because its recommendation differs from the version Expo loads.

## Product integration

`createMobileDataClient` accepts the API origin and a header callback bound to one signed-in session. Requests use those headers with the native cookie jar disabled. Its typed oRPC client, TanStack Query utilities, and retry defaults also power the web and desktop apps. Pass its `queryClient` to `QueryClientProvider`, include `mailboxId` in every mailbox query input, and discard that client when the session ends. The blank root view boots without a data client.

Use the [responsive mail baseline](../../docs/responsive-mail.md) for search, selection, and message actions. `@quieter/orpc-client` carries the shared transport and infers procedure types from the existing server router at compile time. Keep credentials and provider access behind the server boundary.
