import type {
  MailboxCapabilities,
  MailListCategory,
} from "@quieter/mail/data-plane";
import { getMailConversationFolder } from "@quieter/mail/messages";
import type { MailConversationFolder } from "@quieter/mail/messages";
import {
  isMailSearchFilterSupported,
  serializeStructuredSearchState,
} from "@quieter/mail/search";
import type { MailboxProvider } from "@quieter/mail/search";
import { buildThreadListEntries } from "@quieter/mail/thread-list";
import { Text, Action, Icon, IconButton, useColors } from "@quieter/ui-native";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Keyboard,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import type { MobileClient } from "./data";
import {
  getMailAction,
  mailFolders,
  useMailActions,
  useMailList,
} from "./mail-data";
import { MailRow } from "./mail-row";
import { emptySearch, FilterChips, SearchControls } from "./mail-search";
import type { SearchState } from "./mail-search";
import { mailErrorMessage } from "./reader-error";
import { ReaderMenu } from "./reader-menu";
import { useThreadVerificationCodes } from "./verification-codes";

const inboxFilters = [
  { filters: [], label: "All" },
  { filters: [{ type: "is", value: "unread" }], label: "Unread" },
  { filters: [{ type: "has", value: "attachment" }], label: "Attachments" },
] satisfies { label: string; filters: SearchState["filters"] }[];

type MailProps = {
  bottomInset: number;
  capabilities: MailboxCapabilities;
  client: MobileClient;
  folder: MailListCategory;
  initialSearch?: SearchState;
  labelId?: string;
  labelName?: string;
  mailboxId: string;
  mailboxName: string;
  onCompose: (draftId?: string) => void;
  onFiles: (filename: string) => void;
  onOpenThread: (
    threadId: string,
    queue: string[],
    folder?: MailConversationFolder
  ) => void;
  onSearchingChange: (searching: boolean) => void;
  openDrawer: () => void;
  provider: MailboxProvider;
  searching: boolean;
};

export const Mail = ({
  bottomInset,
  capabilities,
  client,
  folder,
  initialSearch = emptySearch,
  labelId,
  labelName,
  mailboxId,
  mailboxName,
  onCompose,
  onFiles,
  onOpenThread,
  onSearchingChange,
  openDrawer,
  provider,
  searching,
}: MailProps) => {
  const colors = useColors();
  const [search, setSearch] = useState<SearchState>(initialSearch);
  const [selected, setSelected] = useState(inboxFilters[0]);
  const quickFilters =
    folder === "inbox" && !labelId && !labelName
      ? inboxFilters.filter(({ filters }) =>
          filters.every((filter) =>
            isMailSearchFilterSupported(provider, filter, "inbox")
          )
        )
      : [];
  const quick = quickFilters.length > 1 ? selected : undefined;
  const [revealed, setRevealed] = useState<string>();
  const [debouncedText, setDebouncedText] = useState(initialSearch.text);
  const { notice, pendingIds, undoPending, act, undo, dismiss } =
    useMailActions(client, mailboxId);
  const labels = useQuery(
    client.orpc.mail.listLabels.queryOptions({
      enabled: provider !== "api",
      input: { mailboxId },
      staleTime: 60_000,
    })
  );
  const visibleLabels =
    labels.data?.filter((item) => item.type === "user" && item.visible) ?? [];
  const category = searching ? search.folder : folder;
  const currentLabel =
    visibleLabels.find((item) => item.id === labelId)?.name ?? labelName;
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedText(search.text);
    }, 250);
    return () => {
      clearTimeout(timer);
    };
  }, [search.text]);
  const waiting = searching && search.text !== debouncedText;
  const query = serializeStructuredSearchState(
    searching
      ? { filters: search.filters, text: debouncedText }
      : {
          filters: currentLabel
            ? [{ type: "label", value: currentLabel }]
            : (quick?.filters ?? []),
          text: "",
        }
  );
  const list = useMailList(client, mailboxId, category, query, !waiting);
  const threads = useMemo(() => {
    const messages = list.data?.pages.flatMap((page) => page.messages) ?? [];
    return buildThreadListEntries(
      category === "drafts"
        ? messages.map((message) => ({
            ...message,
            threadId: message.draftId ?? message.id,
          }))
        : messages
    );
  }, [list.data, category]);
  const codes = useThreadVerificationCodes(
    client,
    mailboxId,
    provider === "api" ||
      category === "drafts" ||
      category === "sent" ||
      category === "spam" ||
      category === "trash" ||
      waiting
      ? []
      : threads
  );
  const rows = threads.filter((item) => !pendingIds.has(item.threadId));
  const unread = rows.filter((thread) => thread.unreadCount > 0).length;
  const count = String(rows.length) + (list.hasNextPage ? "+" : "");
  const enterSearch = (next: SearchState) => {
    setSearch(next);
    setDebouncedText(next.text);
    setRevealed(undefined);
    onSearchingChange(true);
  };
  const refresh = () => {
    void list.refetch();
  };
  const nextPage = () => {
    if (list.hasNextPage && !list.isFetching) {
      void list.fetchNextPage();
    }
  };
  const pending = list.isPending || waiting;
  const searchFolders: MailListCategory[] = ["all", ...capabilities.categories];
  const listError = mailErrorMessage(
    list.error,
    "Couldn’t load your mail. Please try again."
  );
  let footer;
  if (list.isFetchingNextPage) {
    footer = <ActivityIndicator color={colors.primary} />;
  } else if (list.isError && rows.length > 0) {
    footer = (
      <View style={styles.footer}>
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>
          {listError}
        </Text>
        <Action
          label="Retry"
          onPress={list.isFetchNextPageError ? nextPage : refresh}
        />
      </View>
    );
  } else if (list.hasNextPage) {
    footer = (
      <View style={styles.footer}>
        <Action secondary label="Load more" onPress={nextPage} />
      </View>
    );
  }
  const emptyLabel =
    category === "inbox" ? "You’re all caught up" : "No conversations here";
  const emptyMessage =
    searching || (quick?.filters.length ?? 0) > 0
      ? "No conversations found"
      : emptyLabel;
  return (
    <SafeAreaView
      edges={["top", "left", "right"]}
      style={[styles.root, { backgroundColor: colors.background }]}
    >
      {searching ? (
        <>
          <SearchControls
            client={client}
            mailboxId={mailboxId}
            provider={provider}
            folders={searchFolders}
            state={search}
            setState={setSearch}
            onBack={() => {
              onSearchingChange(false);
            }}
            labels={visibleLabels.map((item) => item.name)}
          />
          {provider !== "api" && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Search files"
              onPress={() => {
                const filename = search.filters.find(
                  (filter) => filter.type === "filename"
                );
                onFiles(filename?.value ?? search.text.trim());
              }}
              style={({ pressed }) => [
                styles.files,
                pressed && { backgroundColor: colors.active },
              ]}
            >
              <Icon name="FileText" color={colors.accent} />
              <Text style={{ color: colors.accent }}>Files</Text>
              <View className="flex-1" />
              <Icon name="ChevronRight" color={colors.muted} />
            </Pressable>
          )}
          {!pending && !list.isError && (
            <Text
              style={[styles.summary, { color: colors.muted }]}
              numberOfLines={1}
            >
              {count} {count === "1" ? "conversation" : "conversations"} in{" "}
              {mailFolders[category].toLocaleLowerCase()}, {mailboxName}
            </Text>
          )}
        </>
      ) : (
        <>
          <View style={styles.toolbar}>
            <IconButton name="Menu" label="Open sidebar" onPress={openDrawer} />
            <Text
              style={[styles.account, { color: colors.muted }]}
              numberOfLines={1}
            >
              {mailboxName}
            </Text>
            <IconButton
              name="Search"
              label="Search mail"
              onPress={() => {
                if (quick && quick.filters.length > 0) {
                  enterSearch({
                    filters: quick.filters,
                    folder: "inbox",
                    text: "",
                  });
                  return;
                }
                enterSearch(
                  currentLabel
                    ? {
                        ...emptySearch,
                        filters: [{ type: "label", value: currentLabel }],
                      }
                    : emptySearch
                );
              }}
            />
            <View style={styles.menu}>
              <ReaderMenu
                label="Mailbox actions"
                side="below"
                trigger="Ellipsis"
                groups={[
                  [
                    {
                      icon: "Inbox",
                      label: "Refresh mail",
                      nativeIcon: "tray",
                      onPress: refresh,
                    },
                    ...(!quick && capabilities.categories.includes("unread")
                      ? [
                          {
                            icon: "Mail" as const,
                            label: "Show unread",
                            nativeIcon: "envelope" as const,
                            onPress: () => {
                              enterSearch({ ...emptySearch, folder: "unread" });
                            },
                          },
                        ]
                      : []),
                    ...(capabilities.categories.includes("important")
                      ? [
                          {
                            icon: "Star" as const,
                            label: "Show important",
                            nativeIcon: "star" as const,
                            onPress: () => {
                              enterSearch({
                                ...emptySearch,
                                folder: "important",
                              });
                            },
                          },
                        ]
                      : []),
                  ],
                ]}
              />
            </View>
          </View>
          <Pressable
            accessibilityHint="Refresh mail"
            accessibilityRole="button"
            onPress={refresh}
            style={styles.heading}
          >
            <Text
              accessibilityRole="header"
              numberOfLines={1}
              style={[
                quick ? styles.inbox : styles.title,
                { color: colors.text },
              ]}
            >
              {currentLabel ?? mailFolders[folder]}
            </Text>
            {!quick &&
              unread > 0 &&
              category !== "sent" &&
              category !== "drafts" && (
                <Text style={[styles.subtitle, { color: colors.muted }]}>
                  {unread}
                  {list.hasNextPage ? "+" : ""} unread
                </Text>
              )}
          </Pressable>
          {quick && (
            <View style={styles.quick}>
              <FilterChips
                options={quickFilters}
                selected={(option) => option === quick}
                onPick={(option) => {
                  setRevealed(undefined);
                  setSelected(option);
                }}
              />
            </View>
          )}
        </>
      )}
      <FlatList
        key={JSON.stringify([category, query, searching])}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: bottomInset + (searching ? 24 : 78) },
        ]}
        data={waiting ? [] : rows}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        keyExtractor={(item) => item.threadId}
        ListEmptyComponent={
          pending || pendingIds.size > 0 ? (
            <ActivityIndicator style={styles.empty} color={colors.primary} />
          ) : (
            <View style={styles.empty}>
              <Icon
                name={searching ? "SearchX" : "Inbox"}
                size={26}
                color={colors.muted}
              />
              <Text style={[styles.emptyTitle, { color: colors.text }]}>
                {list.isError ? listError : emptyMessage}
              </Text>
              {list.isError && <Action label="Try again" onPress={refresh} />}
            </View>
          )
        }
        ListFooterComponent={footer}
        onEndReached={() => {
          if (!list.isFetchNextPageError) {
            nextPage();
          }
        }}
        onEndReachedThreshold={0.45}
        onRefresh={refresh}
        onScrollBeginDrag={() => {
          setRevealed(undefined);
        }}
        refreshing={list.isRefetching && !list.isFetchingNextPage}
        renderItem={({ item }) => {
          const message = item.anchorMessage;
          const action = getMailAction(category, message, capabilities);
          const conversationFolder = getMailConversationFolder(message);
          const draft =
            message.draftId ?? (category === "drafts" ? message.id : undefined);
          return (
            <MailRow
              client={client}
              mailboxId={mailboxId}
              action={action}
              category={category}
              thread={item}
              verification={codes.get(item.threadId)}
              label={visibleLabels.find((label) =>
                item.threadLabelIds.includes(label.id)
              )}
              active={revealed === item.threadId}
              match={searching ? debouncedText : undefined}
              searchResult={searching}
              onReveal={(open) => {
                setRevealed(open ? item.threadId : undefined);
              }}
              onAct={() => {
                setRevealed(undefined);
                if (action) {
                  act({
                    action,
                    messageIds: item.messages.map((entry) => entry.id),
                    threadId: item.threadId,
                  });
                }
              }}
              onCopyError={() => {
                Alert.alert("Couldn’t copy the code", "Please try again.");
              }}
              onOpen={() => {
                Keyboard.dismiss();
                setRevealed(undefined);
                if (draft) {
                  onCompose(draft);
                  return;
                }
                const queue = rows
                  .filter(
                    (row) =>
                      getMailConversationFolder(row.anchorMessage) ===
                      conversationFolder
                  )
                  .map((row) => row.threadId);
                onOpenThread(item.threadId, queue, conversationFolder);
              }}
            />
          );
        }}
      />
      {notice ? (
        <View
          accessibilityLiveRegion="polite"
          style={[
            styles.notice,
            {
              backgroundColor: colors.floating,
              borderColor: colors.border,
              bottom: bottomInset + 8,
            },
          ]}
        >
          <Text style={[styles.noticeText, { color: colors.text }]}>
            {notice.title}
          </Text>
          {notice.receipts.length > 0 && (
            <Pressable
              onPress={undo}
              accessibilityRole="button"
              disabled={undoPending}
              style={styles.undo}
            >
              <Text style={[styles.undoText, { color: colors.accent }]}>
                Undo
              </Text>
            </Pressable>
          )}
          <IconButton label="Dismiss" name="X" onPress={dismiss} />
        </View>
      ) : (
        !searching &&
        capabilities.canSend && (
          <Pressable
            style={({ pressed }) => [
              styles.composeTouch,
              { bottom: bottomInset, opacity: pressed ? 0.7 : 1 },
            ]}
            accessibilityLabel="Compose mail"
            accessibilityRole="button"
            onPress={() => {
              onCompose();
            }}
          >
            <View style={[styles.compose, { backgroundColor: colors.primary }]}>
              <Icon name="SquarePen" color={colors.onPrimary} size={18} />
            </View>
          </Pressable>
        )
      )}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  account: { flex: 1, fontSize: 14 },
  compose: {
    alignItems: "center",
    borderRadius: 15,
    boxShadow: "0 3px 8px rgba(0,0,0,0.13)",
    height: 46,
    justifyContent: "center",
    width: 46,
  },
  composeTouch: {
    alignItems: "center",
    height: 56,
    justifyContent: "center",
    position: "absolute",
    right: 15,
    width: 56,
  },
  content: { flexGrow: 1 },
  empty: {
    alignItems: "center",
    flex: 1,
    gap: 16,
    justifyContent: "center",
    paddingHorizontal: 30,
  },
  emptyTitle: { fontSize: 17, fontWeight: "500", textAlign: "center" },
  files: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 20,
  },
  footer: { gap: 10, padding: 20 },
  heading: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    marginBottom: 4,
    minHeight: 48,
    paddingHorizontal: 20,
  },
  inbox: { fontSize: 14, fontWeight: "500" },
  menu: { height: 50, width: 50 },
  notice: {
    alignItems: "center",
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
    boxShadow: "0 5px 16px rgba(0,0,0,0.10)",
    flexDirection: "row",
    left: 20,
    minHeight: 52,
    paddingLeft: 18,
    position: "absolute",
    right: 20,
  },
  noticeText: { flex: 1, fontSize: 15, paddingVertical: 14 },
  quick: { marginBottom: 10, paddingHorizontal: 20 },
  root: { flex: 1 },
  subtitle: { fontSize: 13, lineHeight: 18 },
  summary: { fontSize: 13, paddingHorizontal: 20, paddingVertical: 12 },
  title: {
    flexShrink: 1,
    fontSize: 22,
    fontWeight: "500",
    letterSpacing: -0.77,
    lineHeight: 28,
  },
  toolbar: {
    alignItems: "center",
    flexDirection: "row",
    minHeight: 56,
    paddingHorizontal: 4,
  },
  undo: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 50,
    minWidth: 66,
  },
  undoText: { fontSize: 16, fontWeight: "600" },
});
