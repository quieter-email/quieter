import { getMailConversationFolder } from "@quieter/mail/messages";
import { getMailSearchIssue } from "@quieter/mail/search-expression";
import { buildThreadListEntries } from "@quieter/mail/thread-list";
import {
  assignMailboxColors,
  buildUnifiedInboxEntries,
  getMailPageBoundary,
} from "@quieter/mail/unified-inbox";
import {
  Action,
  Icon,
  IconButton,
  Text,
  TextInput,
  useColors,
} from "@quieter/ui-native";
import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  LinearTransition,
  ReduceMotion,
} from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";

import type { MobileClient } from "./data";
import { labelColor } from "./label-color";
import { getMailAction, useMailActions, useMailList } from "./mail-data";
import { MailRow } from "./mail-row";
import { ProfileAvatar } from "./profile-avatar";
import { openWeb } from "./settings-links";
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

const layout = LinearTransition.duration(250).reduceMotion(ReduceMotion.System);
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
type ResultsProps = Pick<Props, "bottomInset" | "client" | "openThread"> & {
  reconnect: Mailbox[];
  query: string;
  sources: Source[];
};

const InboxRows = ({
  bottomInset,
  client,
  openThread,
  query,
  reconnect,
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
      <Animated.FlatList
        itemLayoutAnimation={layout}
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
            {reconnect.map(({ id, emailAddress, organizationId }) => (
              <View key={id} style={styles.notice}>
                <Text
                  accessibilityRole="alert"
                  style={[styles.grow, { color: colors.muted }]}
                >
                  {emailAddress} needs to be reconnected.
                </Text>
                <Action
                  label="Reconnect"
                  secondary
                  onPress={() => {
                    openWeb({
                      mailboxId: id,
                      organizationId,
                      tab: "mailboxes",
                    });
                  }}
                />
              </View>
            ))}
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
          !loading &&
          !failed.length &&
          !reconnect.length &&
          !blockingSources.length ? (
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
              client={client}
              mailboxId={mailbox.id}
              mailboxName={name && !duplicate ? name : mailbox.emailAddress}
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
    Pick<Props, "mailboxes"> & {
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
  if (props.paused || (!selected.length && !props.reconnect.length)) {
    return null;
  }
  return <InboxRows {...props} key={props.query} sources={selected} />;
};

const InboxOption = ({
  mailbox,
  client,
  checked,
  color,
  onPress,
}: {
  mailbox: Mailbox;
  client: MobileClient;
  checked: boolean;
  color: string | undefined;
  onPress: () => void;
}) => {
  const colors = useColors();
  const { id, displayName, emailAddress, pictureId } = mailbox;
  const name = displayName?.trim() || emailAddress;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={
        name === emailAddress ? emailAddress : `${name}, ${emailAddress}`
      }
      accessibilityState={{ checked }}
      style={({ pressed }) => [
        styles.option,
        pressed && { backgroundColor: colors.section },
      ]}
      onPress={onPress}
    >
      {pictureId ? (
        <ProfileAvatar
          client={client}
          mailboxId={id}
          pictureId={pictureId}
          size={24}
          label={name}
          muted={false}
        />
      ) : (
        <View style={styles.marker}>
          <View
            style={[styles.swatch, { backgroundColor: labelColor(color) }]}
          />
        </View>
      )}
      <View style={styles.grow}>
        <Text
          numberOfLines={1}
          style={{
            color: checked ? colors.text : colors.muted,
            fontWeight: "500",
          }}
        >
          {name}
        </Text>
        {name !== emailAddress && (
          <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 13 }}>
            {emailAddress}
          </Text>
        )}
      </View>
      <Icon
        name={checked ? "CircleCheck" : "Circle"}
        size={20}
        color={checked ? colors.primary : colors.muted}
      />
    </Pressable>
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
  const { height } = useWindowDimensions();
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
  const available = useMemo(() => {
    const accessible = new Map(
      mailboxes
        .filter(({ provider }) => provider !== "api")
        .map((mailbox) => [mailbox.id, mailbox])
    );
    const swatches = assignMailboxColors([...accessible.keys()], {});
    return [...accessible.values()]
      .filter(
        (mailbox) =>
          !mailbox.archived && mailbox.capabilities.categories.includes("inbox")
      )
      .map((mailbox) => ({ color: swatches.get(mailbox.id), mailbox }));
  }, [mailboxes]);
  const connected = available.flatMap(({ mailbox }) =>
    mailbox.connectionStatus === "connected" ? [mailbox] : []
  );
  const selected = available.filter(({ mailbox }) => !excluded.has(mailbox.id));
  const reconnect = selected.flatMap(({ mailbox }) =>
    mailbox.connectionStatus === "needs_reconnect" ? [mailbox] : []
  );
  const first = connected.at(0);
  const issue = getMailSearchIssue(
    query,
    connected
      .filter(({ id }) => !excluded.has(id))
      .map(({ provider }) => provider),
    "inbox"
  );
  const allSelected = selected.length === available.length;
  let summary = `${selected.length} of ${available.length} inboxes`;
  if (allSelected) {
    summary =
      selected.length === 1 ? "1 inbox" : `All ${selected.length} inboxes`;
  } else if (!selected.length) {
    summary = "No inboxes selected";
  }
  const updateSelection = (next: ReadonlySet<string>) => {
    excludedBySession.set(client, next);
    setExcluded(next);
  };
  const waiting = text.trim() !== query;
  const results: ResultsProps = {
    bottomInset,
    client,
    openThread,
    query,
    reconnect,
    sources: [],
  };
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
          onFocus={() => {
            setChoosing(false);
          }}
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
      {available.length > 0 && (
        <>
          <View style={styles.selection}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: choosing }}
              onPress={() => {
                Keyboard.dismiss();
                setChoosing(!choosing);
              }}
              style={({ pressed }) => [
                styles.summary,
                pressed && { backgroundColor: colors.section },
              ]}
            >
              <Icon name="Inbox" color={colors.muted} size={16} />
              <Text
                accessibilityLiveRegion="polite"
                numberOfLines={1}
                style={[styles.count, { color: colors.text }]}
              >
                {summary}
              </Text>
              <Icon
                name={choosing ? "ChevronUp" : "ChevronDown"}
                color={colors.muted}
                size={16}
              />
            </Pressable>
            {choosing && (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: allSelected }}
                disabled={allSelected}
                onPress={() => {
                  const next = new Set(excluded);
                  for (const { mailbox } of available) {
                    next.delete(mailbox.id);
                  }
                  updateSelection(next);
                }}
                style={({ pressed }) => [
                  styles.summary,
                  pressed && { backgroundColor: colors.section },
                ]}
              >
                <Text
                  style={{ color: allSelected ? colors.muted : colors.accent }}
                >
                  Show all
                </Text>
              </Pressable>
            )}
          </View>
          <Animated.View layout={layout} style={styles.clip}>
            {choosing && (
              <ScrollView
                onAccessibilityEscape={() => {
                  setChoosing(false);
                }}
                style={{ maxHeight: Math.min(height * 0.4, 288) }}
                contentContainerStyle={styles.choices}
              >
                {available.map(({ mailbox, color }) => (
                  <InboxOption
                    key={mailbox.id}
                    client={client}
                    mailbox={mailbox}
                    checked={!excluded.has(mailbox.id)}
                    color={color}
                    onPress={() => {
                      const next = new Set(excluded);
                      if (next.has(mailbox.id)) {
                        next.delete(mailbox.id);
                      } else {
                        next.add(mailbox.id);
                      }
                      updateSelection(next);
                    }}
                  />
                ))}
              </ScrollView>
            )}
          </Animated.View>
        </>
      )}
      <Animated.View layout={layout} style={styles.grow}>
        {waiting && <ActivityIndicator color={colors.primary} />}
        {!waiting && (issue || !selected.length) && (
          <Text style={[styles.empty, { color: colors.muted }]}>
            {issue ??
              (available.length
                ? "Choose an inbox to see its messages."
                : "No inboxes are connected.")}
          </Text>
        )}
        {first && (
          <InboxSource
            {...results}
            key={first.id}
            mailbox={first}
            mailboxes={connected}
            paused={waiting || issue !== null}
            excluded={excluded}
          />
        )}
        {!first && !waiting && !issue && reconnect.length > 0 && (
          <InboxRows {...results} />
        )}
      </Animated.View>
    </SafeAreaView>
  );
};
const styles = StyleSheet.create({
  choices: { paddingBottom: 8, paddingHorizontal: 12 },
  clip: { overflow: "hidden" },
  count: { flexShrink: 1, fontVariant: ["tabular-nums"], fontWeight: "500" },
  empty: { padding: 32, textAlign: "center" },
  field: {
    alignItems: "center",
    borderRadius: 11,
    flexDirection: "row",
    gap: 10,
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
  marker: { alignItems: "center", width: 24 },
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
    borderRadius: 10,
    flexDirection: "row",
    gap: 12,
    minHeight: 52,
    paddingHorizontal: 8,
    paddingVertical: 8,
  },
  selection: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 12,
  },
  summary: {
    alignItems: "center",
    borderRadius: 10,
    flexDirection: "row",
    flexShrink: 1,
    gap: 8,
    minHeight: 48,
    paddingHorizontal: 8,
  },
  swatch: { borderRadius: 3, height: 10, width: 10 },
  title: { flex: 1, fontSize: 20, fontWeight: "500", letterSpacing: -0.55 },
});
