import "../global.css";
import { mailboxRefreshOptions } from "@quieter/orpc-client/query";
import { Text, Action, Typography, useColors } from "@quieter/ui-native";
import { addEventListener } from "@react-native-community/netinfo";
import {
  focusManager,
  onlineManager,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Linking,
  ScrollView,
  StatusBar,
  StyleSheet,
  useColorScheme,
  View,
} from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { Path, Svg } from "react-native-svg";

import type { MobileClient } from "./data";
import { clearExpiredAttachments } from "./reader-attachment";
import { mobileAPIOrigin, useMobileSession } from "./session";
import { openWeb } from "./settings-links";
import { Workspace } from "./workspace";

onlineManager.setEventListener((setOnline) =>
  addEventListener((state) => {
    setOnline(
      state.isConnected !== false && state.isInternetReachable !== false
    );
  })
);

type Session = ReturnType<typeof useMobileSession>;

const Welcome = ({ session }: { session: Session }) => {
  const colors = useColors();
  return (
    <SafeAreaView style={{ flex: 1 }}>
      <ScrollView
        contentContainerStyle={styles.welcome}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.welcomeIntro}>
          <Svg
            width={48}
            height={48}
            viewBox="90 90 820 820"
            accessible={false}
          >
            <Path
              fill={colors.text}
              d="M721.882 305.554C932.706 516.378 932.706 538.57 721.882 749.356C584.322 886.916 415.678 886.916 278.118 749.356C67.294 538.57 67.294 516.378 278.118 305.554C488.904 94.768 511.096 94.768 721.882 305.554Z"
            />
          </Svg>
          <Text
            accessibilityRole="header"
            style={[styles.title, { color: colors.text }]}
          >
            Continue to quieter
          </Text>
          <Text style={[styles.subtitle, { color: colors.muted }]}>
            Your mail, calendar and assistant.
          </Text>
        </View>
        {session.error ? (
          <Text accessibilityRole="alert" style={{ color: colors.danger }}>
            {session.error}
          </Text>
        ) : null}
        {session.restoring ? (
          <ActivityIndicator color={colors.primary} />
        ) : (
          <>
            <Action
              label={
                session.signingIn
                  ? "Waiting for sign-in…"
                  : "Sign in with Quieter"
              }
              disabled={session.signingIn}
              onPress={() => void session.signIn()}
            />
            {session.restoreFailed ? (
              <Action
                secondary
                label="Try reconnecting"
                onPress={() => void session.retryRestore()}
              />
            ) : null}
            <Text style={[styles.hint, { color: colors.muted }]}>
              Continue in your browser, then return to the app.
            </Text>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
};

const Account = ({
  client,
  session,
}: {
  client: MobileClient;
  session: Session;
}) => {
  const colors = useColors();
  const [selectedId, setSelectedId] = useState<string>();
  const manifest = useQuery(
    client.orpc.mail.listMailboxes.queryOptions({
      input: undefined,
      ...mailboxRefreshOptions,
    })
  );
  const accounts =
    manifest.data?.groups.flatMap((group) => group.mailboxes) ?? [];
  const mailboxes = accounts.filter(
    (item) => item.provider !== "api" && !item.archived
  );
  const transactionAccount = accounts.find((item) => item.provider === "api");
  const active =
    mailboxes.find((item) => item.id === selectedId) ??
    mailboxes.find((item) => item.id === manifest.data?.defaultMailboxId) ??
    mailboxes.find((item) => item.connectionStatus === "connected") ??
    mailboxes.at(0);
  if (active && active.id !== selectedId) {
    setSelectedId(active.id);
  }
  if (!active || active.connectionStatus === "needs_reconnect") {
    const needsSetup = !manifest.isError && !manifest.isPending;
    const consoleOnly = !active && !!transactionAccount;
    const connectTitle = consoleOnly
      ? "Transactional email is in Console"
      : "Connect a mailbox";
    const setupTitle = active ? "Reconnect your mailbox" : connectTitle;
    return (
      <SafeAreaView style={styles.center}>
        {manifest.isPending ? (
          <ActivityIndicator color={colors.primary} />
        ) : (
          <>
            <Text style={[styles.title, { color: colors.text }]}>
              {needsSetup ? setupTitle : "Couldn’t load your mailboxes"}
            </Text>
            {needsSetup && consoleOnly && (
              <Action
                label="Open Console"
                onPress={() => {
                  openWeb({
                    organizationId:
                      transactionAccount.organizationId ?? undefined,
                    view: "emails",
                  });
                }}
              />
            )}
            {needsSetup && (
              <Action
                label={
                  active
                    ? "Reconnect in browser"
                    : "Connect a mailbox in browser"
                }
                secondary={consoleOnly}
                onPress={() => {
                  openWeb({
                    mailboxId: active?.id,
                    organizationId: active?.organizationId ?? undefined,
                    tab: "mailboxes",
                  });
                }}
              />
            )}
            {mailboxes
              .filter((item) => item.connectionStatus === "connected")
              .map((item) => (
                <Action
                  key={item.id}
                  label={item.emailAddress}
                  secondary
                  onPress={() => {
                    setSelectedId(item.id);
                  }}
                />
              ))}
            <Action
              label="Try again"
              secondary={needsSetup}
              onPress={() => void manifest.refetch()}
            />
            <Action
              label="Sign out"
              secondary
              onPress={() => void session.signOut()}
            />
          </>
        )}
      </SafeAreaView>
    );
  }
  return (
    <Workspace
      key={active.id}
      client={client}
      mailbox={active}
      mailboxes={mailboxes}
      selectMailbox={setSelectedId}
      signOut={session.signOut}
    />
  );
};

export const App = () => {
  const colors = useColors();
  const scheme = useColorScheme();
  const session = useMobileSession();
  useEffect(() => {
    if (session.client && session.error) {
      Alert.alert("Sign out", session.error);
    }
  }, [session.client, session.error]);
  useEffect(() => {
    clearExpiredAttachments();
    const subscription = AppState.addEventListener("change", (state) => {
      focusManager.setFocused(state === "active");
    });
    return () => {
      subscription.remove();
    };
  }, []);
  return (
    <GestureHandlerRootView
      style={{ backgroundColor: colors.background, flex: 1 }}
    >
      <Typography>
        <SafeAreaProvider>
          <StatusBar
            barStyle={scheme === "dark" ? "light-content" : "dark-content"}
          />
          {session.client ? (
            <QueryClientProvider client={session.client.queryClient}>
              {session.user?.needsOnboarding === true ? (
                <SafeAreaView style={styles.center}>
                  <Text style={[styles.title, { color: colors.text }]}>
                    Finish setting up Quieter
                  </Text>
                  <Text style={[styles.subtitle, { color: colors.muted }]}>
                    Connect your first mailbox in the browser, then come back
                    here.
                  </Text>
                  <Action
                    label="Continue setup"
                    onPress={() =>
                      void Linking.openURL(
                        new URL("/onboarding", mobileAPIOrigin).href
                      )
                    }
                  />
                  <Action
                    label="Sign out"
                    secondary
                    onPress={() => void session.signOut()}
                  />
                </SafeAreaView>
              ) : (
                <Account
                  key={session.user?.sessionId}
                  client={session.client}
                  session={session}
                />
              )}
            </QueryClientProvider>
          ) : (
            <Welcome session={session} />
          )}
        </SafeAreaProvider>
      </Typography>
    </GestureHandlerRootView>
  );
};

const styles = StyleSheet.create({
  center: { flex: 1, gap: 16, justifyContent: "center", padding: 24 },
  hint: { fontSize: 13, lineHeight: 19, textAlign: "center" },
  subtitle: { fontSize: 16, lineHeight: 24, marginTop: 7 },
  title: {
    fontSize: 25,
    fontWeight: "500",
    letterSpacing: -0.8,
    lineHeight: 32,
    marginTop: 24,
  },
  welcome: {
    alignSelf: "center",
    flexGrow: 1,
    gap: 16,
    justifyContent: "flex-end",
    maxWidth: 520,
    padding: 24,
    paddingBottom: 26,
    width: "100%",
  },
  welcomeIntro: { flexGrow: 1, justifyContent: "center", paddingVertical: 40 },
});
