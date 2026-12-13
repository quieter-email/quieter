import { getMailConversationFolder } from "@quieter/mail/messages";
import { getMailSearchIssue } from "@quieter/mail/search-expression";
import { buildThreadListEntries } from "@quieter/mail/thread-list";
import {
  buildUnifiedInboxEntries,
  defaultMailboxColor,
  getMailPageBoundary,
} from "@quieter/mail/unified-inbox";
import {
  Action,
  Icon,
  IconButton,
  Switch,
  Text,
  TextInput,
  useColors,
} from "@quieter/ui-native";
import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Keyboard,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import type { MobileClient } from "./data";
import { getMailAction, useMailActions, useMailList } from "./mail-data";
import { MailRow } from "./mail-row";
import { Sheet } from "./schedule-controls";
import type { Mailbox } from "./sidebar";
import { useThreadVerificationCodes } from "./verification-codes";

type Props = {
  client: MobileClient;
  mailboxes: Mailbox[];
  bottomInset: number;
  openDrawer: () => void;
  openThread: (
    mailboxId: string,
    threadId: string,
    queue: { mailboxId: string; threadId: string }[]
  ) => void;
};

const excludedBySession = new WeakMap<MobileClient, ReadonlySet<string>>();

const useInboxSource = (
  client: MobileClient,
  mailbox: Mailbox,
  query: string,
  enabled: boolean
) => {
  const mailboxId = mailbox.id;
  const list = useMailList(client, mailboxId, "inbox", query, enabled);
  const actions = useMailActions(client, mailboxId);
  const threads = useMemo(() => {
    if (!enabled) {
      return [];
    }
    const messages =
      list.data?.pages
        .flatMap((page) => page.messages)
        .filter((message) => getMailConversationFolder(message) === "active") ??
      [];
    const unique = new Map(messages.map((message) => [message.id, message]));
    return buildThreadListEntries([...unique.values()]);
  }, [enabled, list.data]);
  const codes = useThreadVerificationCodes(client, mailboxId, threads);
  const next = list.data?.pages.at(-1)?.nextPageToken;
  const stalled = !!next && list.data?.pageParams.includes(next) === true;
  return {
    actions,
    codes,
    hasNextPage: list.hasNextPage && !list.isError && !stalled,
    list,
    mailbox,
    mailboxId,
    messages: threads.map((thread) => thread.anchorMessage),
    stalled,
    threads: new Map(threads.map((thread) => [thread.threadId, thread])),
  };
};

type Source = ReturnType<typeof useInboxSource>;
type ResultsProps = Pick<Props, "bottomInset" | "openThread"> & {
  query: string;
  sources: Source[];
};

const InboxRows = ({
  bottomInset,
  openThread,
  query,
  sources,
}: ResultsProps) => {
  const colors = useColors();
  const [revealed, setRevealed] = useState<string>();
  const byMailbox = new Map(
    sources.map((source) => [source.mailboxId, source])
  );
  const rows = buildUnifiedInboxEntries(sources, new Set()).flatMap(
    ({ mailboxId, message }) => {
      const source = byMailbox.get(mailboxId);
      const thread = source?.threads.get(message.threadId);
      if (
        !source ||
        !thread ||
        source.actions.pendingIds.has(thread.threadId)
      ) {
        return [];
      }
      return [
        { key: JSON.stringify([mailboxId, thread.threadId]), source, thread },
      ];
    }
  );
  const { blockingSources } = getMailPageBoundary(sources);
  const loading = sources.some(({ list }) => list.isPending);
  const fetching = sources.some(({ list }) => list.isFetching);
  const failed = sources.filter(({ list, stalled }) => list.isError || stalled);
  const more = () => {
    if (!fetching) {
      for (const { list } of blockingSources) {
        void list.fetchNextPage({ cancelRefetch: false });
      }
    }
  };
  return (
    <>
      <FlatList
        data={rows}
        contentContainerStyle={{ paddingBottom: bottomInset + 20 }}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        keyExtractor={(row) => row.key}
        refreshing={sources.some(
          ({ list }) => list.isRefetching && !list.isFetchingNextPage
        )}
        onRefresh={() => {
          for (const { list } of sources) {
            void list.refetch();
          }
        }}
        onEndReached={more}
        onEndReachedThreshold={0.4}
        ListHeaderComponent={
          <>
            {failed.map(({ mailbox, list }) => (
              <View key={mailbox.id} style={styles.notice}>
                <Text
                  accessibilityRole="alert"
                  style={[styles.grow, { color: colors.muted }]}
                >
                  Couldn’t load all mail for {mailbox.emailAddress}.
                </Text>
                <Action
                  label="Retry"
                  secondary
                  disabled={list.isFetching}
                  onPress={() =>
                    void (list.isFetchNextPageError
                      ? list.fetchNextPage()
                      : list.refetch())
                  }
                />
              </View>
            ))}
          </>
        }
        ListEmptyComponent={
          !loading && !failed.length && !blockingSources.length ? (
            <Text style={[styles.empty, { color: colors.muted }]}>
              {query ? "No matching conversations" : "Your inboxes are clear"}
            </Text>
          ) : undefined
        }
        ListFooterComponent={
          <View style={styles.footer}>
            {fetching && <ActivityIndicator color={colors.primary} />}
            {!fetching && blockingSources.length > 0 && (
              <Action secondary label="Load more" onPress={more} />
            )}
          </View>
        }
        renderItem={({ item: { key, source, thread } }) => {
          const { mailbox, actions } = source;
          const name = mailbox.displayName?.trim();
          const duplicate = sources.some(
            (item) =>
              item.mailboxId !== mailbox.id &&
              item.mailbox.displayName?.trim() === name
          );
          const action = getMailAction(
            "inbox",
            thread.anchorMessage,
            mailbox.capabilities
          );
          return (
            <MailRow
              thread={thread}
              label={{
                color: defaultMailboxColor(mailbox.id),
                name: name && !duplicate ? name : mailbox.emailAddress,
              }}
              verification={source.codes.get(thread.threadId)}
              category="inbox"
              active={revealed === key}
              action={action}
              searchResult={!!query}
              match={query}
              onCopyError={() => {
                Alert.alert("Couldn’t copy the code", "Please try again.");
              }}
              onReveal={(open) => {
                setRevealed(open ? key : undefined);
              }}
              onOpen={() => {
                Keyboard.dismiss();
                setRevealed(undefined);
                openThread(
                  mailbox.id,
                  thread.threadId,
                  rows.map((row) => ({
                    mailboxId: row.source.mailboxId,
                    threadId: row.thread.threadId,
                  }))
                );
              }}
              onAct={() => {
                setRevealed(undefined);
                if (action) {
                  actions.act({
                    action,
                    messageIds: thread.messages.map(({ id }) => id),
                    threadId: thread.threadId,
                  });
                }
              }}
            />
          );
        }}
      />
      <View style={[styles.notices, { bottom: bottomInset + 8 }]}>
        {sources.map(
          ({ mailbox, actions }) =>
            actions.notice && (
              <View
                key={mailbox.id}
                accessibilityLiveRegion="polite"
                style={[
                  styles.notice,
                  {
                    backgroundColor: colors.floating,
                    borderColor: colors.border,
                    borderWidth: StyleSheet.hairlineWidth,
                  },
                ]}
              >
                <View style={styles.grow}>
                  <Text
                    numberOfLines={1}
                    style={{ color: colors.muted, fontSize: 12 }}
                  >
                    {mailbox.emailAddress}
                  </Text>
                  <Text style={{ color: colors.text }}>
                    {actions.notice.title}
                  </Text>
                </View>
                {actions.notice.receipts.length > 0 && (
                  <Action
                    label="Undo"
                    secondary
                    disabled={actions.undoPending}
                    onPress={() => {
                      actions.undo();
                    }}
                  />
                )}
                <IconButton
                  name="X"
                  label="Dismiss"
                  onPress={() => {
                    actions.dismiss();
                  }}
                />
              </View>
            )
        )}
      </View>
    </>
  );
};

// One keyed component per mailbox keeps hook order stable and reuses the ordinary
// inbox query, verification-code expiry, mutations and Undo for each source.
const InboxSource = (
  props: ResultsProps &
    Pick<Props, "client" | "mailboxes"> & {
      mailbox: Mailbox;
      paused: boolean;
      excluded: ReadonlySet<string>;
    }
) => {
  const source = useInboxSource(
    props.client,
    props.mailbox,
    props.query,
    !props.paused && !props.excluded.has(props.mailbox.id)
  );
  const sources = [...props.sources, source];
  const next = props.mailboxes.at(sources.length);
  if (next) {
    return (
      <InboxSource {...props} key={next.id} mailbox={next} sources={sources} />
    );
  }
  const selected = sources.filter(
    (item) => !props.excluded.has(item.mailboxId)
  );
  return props.paused || !selected.length ? null : (
    <InboxRows {...props} key={props.query} sources={selected} />
  );
};

export const AllInboxes = ({
  client,
  mailboxes,
  bottomInset,
  openDrawer,
  openThread,
}: Props) => {
  const colors = useColors();
  const [choosing, setChoosing] = useState(false);
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(
    () => excludedBySession.get(client) ?? new Set()
  );
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(text.trim());
    }, 250);
    return () => {
      clearTimeout(timer);
    };
  }, [text]);
  const connected = [
    ...new Map(
      mailboxes
        .filter(
          (mailbox) =>
            mailbox.provider !== "api" &&
            mailbox.connectionStatus === "connected" &&
            mailbox.capabilities.categories.includes("inbox")
        )
        .map((mailbox) => [mailbox.id, mailbox])
    ).values(),
  ];
  const selected = connected.filter((mailbox) => !excluded.has(mailbox.id));
  const first = connected.at(0);
  const issue = getMailSearchIssue(
    query,
    selected.map(({ provider }) => provider),
    "inbox"
  );
  const waiting = text.trim() !== query;
  return (
    <SafeAreaView
      edges={["top", "right", "left"]}
      style={[styles.grow, { backgroundColor: colors.background }]}
    >
      <View style={styles.header}>
        <IconButton name="Menu" label="Open sidebar" onPress={openDrawer} />
        <Text
          accessibilityRole="header"
          style={[styles.title, { color: colors.text }]}
        >
          All inboxes
        </Text>
        <IconButton
          name="SlidersHorizontal"
          label="Choose inboxes"
          onPress={() => {
            Keyboard.dismiss();
            setChoosing(true);
          }}
        />
      </View>
      <View style={[styles.field, { backgroundColor: colors.section }]}>
        <Icon name="Search" color={colors.muted} size={16} />
        <TextInput
          accessibilityLabel="Search inboxes"
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="Search inboxes"
          placeholderTextColor={colors.muted}
          value={text}
          onChangeText={setText}
          returnKeyType="search"
          onSubmitEditing={() => {
            setQuery(text.trim());
          }}
          style={[styles.grow, styles.input, { color: colors.text }]}
        />
        {!!text && (
          <IconButton
            name="X"
            label="Clear search"
            onPress={() => {
              setText("");
              setQuery("");
            }}
          />
        )}
      </View>
      {waiting && <ActivityIndicator color={colors.primary} />}
      {!waiting && (issue || !selected.length) && (
        <Text style={[styles.empty, { color: colors.muted }]}>
          {issue ??
            (first
              ? "Choose an inbox to see its messages."
              : "No inboxes are connected.")}
        </Text>
      )}
      {first && (
        <InboxSource
          key={first.id}
          client={client}
          mailbox={first}
          mailboxes={connected}
          paused={waiting || issue !== null}
          excluded={excluded}
          sources={[]}
          query={query}
          bottomInset={bottomInset}
          openThread={openThread}
        />
      )}
      {choosing && (
        <Sheet
          title="Choose inboxes"
          close={() => {
            setChoosing(false);
          }}
        >
          <ScrollView contentContainerStyle={styles.choices}>
            {connected.map(({ id, emailAddress, displayName }) => (
              <View key={id} style={styles.option}>
                <View style={styles.grow}>
                  {!!displayName && (
                    <Text
                      numberOfLines={1}
                      style={{ color: colors.text, fontWeight: "500" }}
                    >
                      {displayName}
                    </Text>
                  )}
                  <Text numberOfLines={1} style={{ color: colors.muted }}>
                    {emailAddress}
                  </Text>
                </View>
                <Switch
                  accessibilityLabel={emailAddress}
                  value={!excluded.has(id)}
                  onValueChange={(include) => {
                    const next = new Set(excludedBySession.get(client));
                    if (include) {
                      next.delete(id);
                    } else {
                      next.add(id);
                    }
                    excludedBySession.set(client, next);
                    setExcluded(next);
                  }}
                />
              </View>
            ))}
          </ScrollView>
          <View style={styles.footer}>
            <Action
              label="Done"
              onPress={() => {
                setChoosing(false);
              }}
            />
          </View>
        </Sheet>
      )}
    </SafeAreaView>
  );
};
const styles = StyleSheet.create({
  choices: { paddingHorizontal: 20 },
  empty: { padding: 32, textAlign: "center" },
  field: {
    alignItems: "center",
    borderRadius: 11,
    flexDirection: "row",
    gap: 10,
    marginBottom: 12,
    marginHorizontal: 20,
    minHeight: 46,
    paddingLeft: 14,
  },
  footer: { padding: 20 },
  grow: { flex: 1, minWidth: 0 },
  header: {
    alignItems: "center",
    flexDirection: "row",
    minHeight: 56,
    paddingHorizontal: 4,
  },
  input: { fontSize: 15, minHeight: 46, paddingHorizontal: 0 },
  notice: {
    alignItems: "center",
    borderRadius: 13,
    flexDirection: "row",
    gap: 8,
    marginHorizontal: 20,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  notices: { gap: 6, left: 0, position: "absolute", right: 0 },
  option: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    minHeight: 60,
    paddingVertical: 8,
  },
  title: { flex: 1, fontSize: 20, fontWeight: "500", letterSpacing: -0.55 },
});
