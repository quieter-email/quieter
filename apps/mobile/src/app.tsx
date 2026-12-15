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
import type { ReactNode } from "react";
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
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { Path, Svg } from "react-native-svg";

import { clearAttachments } from "./attachment-cache";
import { Composer } from "./compose";
import type { ComposeDelivery, ComposeTarget } from "./compose-model";
import type { MobileClient } from "./data";
import { SendNotice } from "./send-notice";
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
  const insets = useSafeAreaInsets();
  const [selection, setSelection] = useState<{
    id: string;
    unified: boolean;
  }>();
  const [compose, setCompose] = useState<{
    mailboxId: string;
    target: ComposeTarget;
  }>();
  const [deliveries, setDeliveries] = useState<ComposeDelivery[]>([]);
  const manifest = useQuery(
    client.orpc.mail.listMailboxes.queryOptions({
      input: undefined,
      ...mailboxRefreshOptions,
      refetchOnWindowFocus: ({ state }) =>
        (state.data?.groups ?? []).some((group) =>
          group.mailboxes.some(
            (item) => item.connectionStatus === "needs_reconnect"
          )
        )
          ? "always"
          : mailboxRefreshOptions.refetchOnWindowFocus,
    })
  );
  const accounts =
    manifest.data?.groups.flatMap((group) => group.mailboxes) ?? [];
  const mailboxes = accounts.filter(
    (item) => item.provider !== "api" && !item.archived
  );
  const transactionAccount = accounts.find((item) => item.provider === "api");
  const owners = new Map(mailboxes.map((mailbox) => [mailbox.id, mailbox]));
  const composeMailbox = compose && owners.get(compose.mailboxId);
  if (compose && !composeMailbox) {
    setCompose(undefined);
  }
  const pending = deliveries.flatMap((delivery) => {
    const mailbox = owners.get(delivery.mailboxId);
    return mailbox ? [{ delivery, mailbox }] : [];
  });
  if (pending.length !== deliveries.length) {
    setDeliveries(pending.map(({ delivery }) => delivery));
  }
  const active =
    (selection && owners.get(selection.id)) ??
    mailboxes.find((item) => item.id === manifest.data?.defaultMailboxId) ??
    mailboxes.find((item) => item.connectionStatus === "connected") ??
    mailboxes.at(0);
  if (active && active.id !== selection?.id) {
    setSelection({
      id: active.id,
      unified:
        selection === undefined && manifest.data?.defaultMailboxId === null,
    });
  }
  let content: ReactNode;
  if (!active || active.connectionStatus === "needs_reconnect") {
    const needsSetup = !manifest.isError && !manifest.isPending;
    const consoleOnly = !active && !!transactionAccount;
    const connectTitle = consoleOnly
      ? "Transactional email is in Console"
      : "Connect a mailbox";
    const setupTitle = active ? "Reconnect your mailbox" : connectTitle;
    content = (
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
                    setSelection({ id: item.id, unified: false });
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
  } else {
    content = (
      <Workspace
        key={active.id}
        client={client}
        composing={!!compose}
        initialAllInboxes={selection?.unified === true}
        mailbox={active}
        mailboxes={mailboxes}
        onCompose={(mailboxId, target) => {
          setCompose({ mailboxId, target });
        }}
        selectMailbox={(id) => {
          setSelection({ id, unified: false });
        }}
        signOut={session.signOut}
      />
    );
  }
  return (
    <>
      {content}
      {compose && composeMailbox && (
        <Composer
          key={`composer-${composeMailbox.id}`}
          client={client}
          mailbox={composeMailbox}
          target={compose.target}
          onClose={() => {
            setCompose((current) =>
              current === compose ? undefined : current
            );
          }}
          onSent={(delivery) => {
            if (delivery.mailboxId === compose.mailboxId) {
              setDeliveries((current) => [...current, delivery]);
            }
          }}
        />
      )}
      {pending.map(({ delivery, mailbox }, position) => (
        <SendNotice
          key={JSON.stringify([delivery.mailboxId, delivery.sendOperationId])}
          client={client}
          mailboxAddress={mailbox.emailAddress}
          delivery={delivery}
          visible={!compose && position === pending.length - 1}
          bottom={Math.max(insets.bottom, 12) + 76}
          restore={(draftId) => {
            if (compose) {
              Alert.alert(
                "Send undone",
                `Your message is back in Drafts for ${mailbox.emailAddress}.`
              );
              return;
            }
            setCompose(
              (current) =>
                current ?? {
                  mailboxId: delivery.mailboxId,
                  target: { draftId, kind: "draft" },
                }
            );
          }}
          close={() => {
            setDeliveries((current) =>
              current.filter((entry) => entry !== delivery)
            );
          }}
        />
      ))}
    </>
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
    clearAttachments("expired");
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
