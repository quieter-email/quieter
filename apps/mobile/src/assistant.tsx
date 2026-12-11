import type { RouterOutputs } from "@quieter/orpc-client";
import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { randomUUID } from "expo-crypto";
import { useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { AssistantMessage } from "./assistant-message";
import { Message, messageSuggestions, messageText } from "./assistant-message";
import type { MobileClient } from "./data";
import { Icon, IconButton, useColors } from "./ui";

type AssistantProps = {
  bottomInset: number;
  client: MobileClient;
  mailboxId: string;
  mailboxLabel?: string;
  openDrawer: () => void;
  openMessage?: (threadId: string) => void;
};

type Chat = { id: string; saved: boolean; title?: string | null };
type ReplyRequest = Parameters<MobileClient["rpc"]["chat"]["reply"]>[0];
type ChatCursor = { id: string; updatedAt: Date };

const starterPrompts = [
  "What still needs an answer today?",
  "Summarize my latest unread conversations",
  "Help me draft a reply to my latest email",
];

const ConversationHistory = ({
  chatId,
  client,
  close,
  mailboxId,
  select,
  start,
}: {
  chatId: string;
  client: MobileClient;
  close: () => void;
  mailboxId: string;
  select: (chat: Chat) => void;
  start: () => void;
}) => {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState("");
  const history = useInfiniteQuery({
    getNextPageParam: (page: RouterOutputs["chat"]["list"]) =>
      page.length === 30 ? page.at(-1) : undefined,
    initialPageParam: undefined as ChatCursor | undefined,
    queryFn: async ({ pageParam, signal }) =>
      await client.rpc.chat.list({ cursor: pageParam, mailboxId }, { signal }),
    queryKey: ["assistant", mailboxId, "history"],
  });
  const rows = history.data?.pages.flat() ?? [];
  const searchTerm = search.trim().toLocaleLowerCase();
  const visibleRows = rows.filter((item) =>
    (item.title ?? "New chat").toLocaleLowerCase().includes(searchTerm)
  );
  return (
    <Modal animationType="slide" onRequestClose={close} transparent>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.modal}
      >
        <Pressable accessible={false} onPress={close} style={styles.backdrop} />
        <View
          accessibilityViewIsModal
          style={[
            styles.history,
            {
              backgroundColor: colors.background,
              paddingBottom: Math.max(insets.bottom, 12),
            },
          ]}
        >
          <View style={styles.historyHeader}>
            <Text
              accessibilityRole="header"
              style={[styles.sectionTitle, { color: colors.text }]}
            >
              Conversations
            </Text>
            <IconButton label="Close conversations" name="X" onPress={close} />
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            style={styles.historyList}
          >
            {history.isPending ? (
              <ActivityIndicator color={colors.muted} />
            ) : null}
            {history.isError ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void history.refetch();
                }}
                style={styles.centeredAction}
              >
                <Text style={{ color: colors.text }}>
                  Couldn’t load conversations. Try again
                </Text>
              </Pressable>
            ) : null}
            {history.isSuccess && visibleRows.length === 0 ? (
              <Text style={[styles.historyNotice, { color: colors.muted }]}>
                {searchTerm
                  ? "No matching conversations"
                  : "No conversations yet"}
              </Text>
            ) : null}
            {visibleRows.map((item) => (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: item.id === chatId }}
                key={item.id}
                onPress={() => {
                  select({ ...item, saved: true });
                }}
                style={({ pressed }) => [
                  styles.historyRow,
                  {
                    backgroundColor:
                      pressed || item.id === chatId
                        ? colors.active
                        : "transparent",
                  },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[styles.historyTitle, { color: colors.text }]}
                >
                  {item.title ?? "New chat"}
                </Text>
              </Pressable>
            ))}
            {history.hasNextPage ? (
              <Pressable
                accessibilityRole="button"
                disabled={history.isFetchingNextPage}
                onPress={() => {
                  void history.fetchNextPage();
                }}
                style={styles.centeredAction}
              >
                {history.isFetchingNextPage ? (
                  <ActivityIndicator color={colors.muted} />
                ) : (
                  <Text style={{ color: colors.text }}>
                    Load older conversations
                  </Text>
                )}
              </Pressable>
            ) : null}
          </ScrollView>
          <View style={styles.historyFooter}>
            <View style={[styles.search, { backgroundColor: colors.control }]}>
              <Icon color={colors.muted} name="Search" size={18} />
              <TextInput
                accessibilityLabel="Search conversations"
                onChangeText={setSearch}
                placeholder="Search conversations"
                placeholderTextColor={colors.muted}
                style={[styles.searchText, { color: colors.text }]}
                value={search}
              />
            </View>
            <Pressable
              accessibilityLabel="New chat"
              accessibilityRole="button"
              onPress={start}
              style={[
                styles.newHistoryChat,
                { backgroundColor: colors.primary },
              ]}
            >
              <Icon color={colors.onPrimary} name="Plus" size={22} />
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const MailboxAssistant = ({
  bottomInset,
  client,
  mailboxId,
  mailboxLabel,
  openDrawer,
  openMessage,
}: AssistantProps) => {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [chat, setChat] = useState<Chat>(() => ({
    id: randomUUID(),
    saved: false,
  }));
  const [showHistory, setShowHistory] = useState(false);
  const [draft, setDraft] = useState("");
  const request = useRef<AbortController | null>(null);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const lastScrolledTo = useRef<string | undefined>(undefined);

  const queryKey = ["assistant", mailboxId, "conversation", chat.id];
  const transcript = useInfiniteQuery({
    enabled: chat.saved,
    getNextPageParam: (page: RouterOutputs["chat"]["get"]) =>
      page.nextBeforePosition ?? undefined,
    initialPageParam: undefined as number | undefined,
    queryFn: async ({ pageParam, signal }) =>
      await client.rpc.chat.get(
        { beforePosition: pageParam, chatId: chat.id, mailboxId },
        { signal }
      ),
    queryKey,
  });
  const ask = useMutation({
    mutationFn: async ({
      input,
      signal,
    }: {
      input: ReplyRequest;
      signal: AbortSignal;
    }) => {
      const { reply } = await client.rpc.chat.reply(input, { signal });
      if (!reply) {
        throw new Error("The assistant returned an empty reply.");
      }
      return reply;
    },
    onSettled: async () => {
      request.current = null;
      await Promise.all([
        client.queryClient.invalidateQueries({ queryKey }),
        client.queryClient.invalidateQueries({
          queryKey: ["assistant", mailboxId, "history"],
        }),
      ]);
    },
    onSuccess: (_, { input }) => {
      setChat((previous) =>
        previous.id === input.chatId ? { ...previous, saved: true } : previous
      );
    },
  });

  const savedPages = transcript.data?.pages ?? [];
  const savedMessages = savedPages
    .toReversed()
    .flatMap((page) => page.messages);
  const latestSaved = savedMessages.at(-1);
  const priorSaved = savedMessages.at(-2);
  const submitted =
    ask.variables?.input.chatId === chat.id ? ask.variables.input : undefined;
  const savedIndex = savedMessages.findIndex(
    (message) => message.id === submitted?.messageId
  );
  const savedAnswer =
    savedIndex === -1 ? undefined : savedMessages[savedIndex + 1];
  const messages: AssistantMessage[] = [...savedMessages];
  if (submitted && savedIndex === -1) {
    messages.push({
      id: submitted.messageId,
      parts: [{ text: submitted.prompt, type: "text" }],
      role: "user",
    });
  }
  if (
    submitted &&
    ask.data &&
    !messages.some((message) => message.id === ask.data.id)
  ) {
    messages.push(ask.data);
  }
  const lastMessage = messages.at(-1);
  const needsApproval =
    latestSaved?.parts.some(
      (part) => "state" in part && part.state === "approval-requested"
    ) ?? false;
  const awaitingReply =
    latestSaved?.parts.some(
      (part) =>
        part.type === "data-foreground" && latestSaved.role === "assistant"
    ) ?? false;
  const failedPrompt =
    latestSaved?.parts.some(
      (part) => part.type === "data-foreground-failed"
    ) === true && priorSaved?.role === "user"
      ? priorSaved
      : undefined;
  const interruptedPrompt =
    latestSaved?.role === "user" ? latestSaved : failedPrompt;
  const failedSubmission =
    ask.isError && submitted !== undefined && !messageText(savedAnswer);
  const needsRetry = failedSubmission || interruptedPrompt !== undefined;
  const loadingConversation =
    chat.saved && transcript.isPending && messages.length === 0;
  const canSend =
    !ask.isPending &&
    !loadingConversation &&
    !needsRetry &&
    !needsApproval &&
    !awaitingReply;
  const suggestions = canSend ? messageSuggestions(lastMessage) : [];
  const showStarterPrompts = canSend && !chat.saved && messages.length === 0;
  const { error } = ask;
  const userError =
    error instanceof Error &&
    "status" in error &&
    typeof error.status === "number" &&
    error.status >= 400 &&
    error.status < 500;

  const submit = (prompt: string, messageId: string = randomUUID()) => {
    if (!prompt.trim() || request.current || ask.isPending) {
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setDraft("");
    ask.mutate({
      input: { chatId: chat.id, mailboxId, messageId, prompt: prompt.trim() },
      signal: controller.signal,
    });
  };
  const selectChat = (selection: Chat) => {
    if (ask.isPending) {
      return;
    }
    if (selection.id !== chat.id) {
      ask.reset();
      setDraft("");
      setChat(selection);
    }
    setShowHistory(false);
  };
  const start = () => {
    selectChat({ id: randomUUID(), saved: false });
  };
  const tail = ask.isPending ? `pending:${lastMessage?.id}` : lastMessage?.id;
  const title = savedPages[0]?.title ?? chat.title ?? "New chat";

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={[
        styles.screen,
        { backgroundColor: colors.background, paddingTop: insets.top },
      ]}
    >
      <View style={styles.header}>
        <IconButton label="Open navigation" name="Menu" onPress={openDrawer} />
        <View style={styles.headerContent}>
          <Pressable
            accessibilityLabel={`${title}, conversation history`}
            accessibilityRole="button"
            disabled={ask.isPending}
            onPress={() => {
              setShowHistory(true);
            }}
          >
            <Text
              numberOfLines={1}
              style={[styles.title, { color: colors.text }]}
            >
              {title}
            </Text>
          </Pressable>
          {mailboxLabel ? (
            <Pressable
              accessibilityLabel={`${mailboxLabel}, choose mailbox`}
              accessibilityRole="button"
              onPress={openDrawer}
              style={styles.mailbox}
            >
              <Text
                numberOfLines={1}
                style={[styles.mailboxLabel, { color: colors.muted }]}
              >
                {mailboxLabel}
              </Text>
              <Icon color={colors.muted} name="ChevronDown" size={14} />
            </Pressable>
          ) : null}
        </View>
        <IconButton
          disabled={ask.isPending}
          label="Conversation history"
          name="History"
          onPress={() => {
            setShowHistory(true);
          }}
        />
        {chat.saved || messages.length > 0 ? (
          <IconButton
            disabled={ask.isPending}
            label="New chat"
            name="Plus"
            onPress={start}
          />
        ) : null}
      </View>
      <ScrollView
        contentContainerStyle={[
          styles.transcript,
          showStarterPrompts ? styles.emptyTranscript : null,
        ]}
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => {
          if (tail !== undefined && tail !== lastScrolledTo.current) {
            scroll.current?.scrollToEnd({
              animated: lastScrolledTo.current !== undefined,
            });
            lastScrolledTo.current = tail;
          }
        }}
        ref={scroll}
        style={styles.scroll}
      >
        {transcript.hasNextPage ? (
          <Pressable
            accessibilityRole="button"
            disabled={transcript.isFetchingNextPage}
            onPress={() => {
              void transcript.fetchNextPage();
            }}
            style={styles.centeredAction}
          >
            {transcript.isFetchingNextPage ? (
              <ActivityIndicator color={colors.muted} />
            ) : (
              <Text style={{ color: colors.text }}>Load earlier messages</Text>
            )}
          </Pressable>
        ) : null}
        {loadingConversation ? (
          <ActivityIndicator color={colors.muted} />
        ) : null}
        {transcript.isError ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void transcript.refetch();
            }}
            style={styles.centeredAction}
          >
            <Text style={{ color: colors.text }}>
              Couldn’t load messages. Try again
            </Text>
          </Pressable>
        ) : null}
        {messages.map((message) => (
          <Message
            key={message.id}
            message={message}
            openMessage={openMessage}
          />
        ))}
        {ask.isPending ? (
          <View accessibilityLiveRegion="polite" style={styles.waiting}>
            <ActivityIndicator color={colors.muted} />
            <Text style={[styles.historyTitle, { color: colors.muted }]}>
              Working on your request…
            </Text>
          </View>
        ) : null}
        {!ask.isPending && awaitingReply && !ask.data ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void transcript.refetch();
            }}
            style={styles.centeredAction}
          >
            <Text style={{ color: colors.text }}>
              Reply in progress. Check again
            </Text>
          </Pressable>
        ) : null}
        {!ask.isPending && needsRetry && !awaitingReply ? (
          <View style={[styles.retry, { backgroundColor: colors.surface }]}>
            <Text
              accessibilityLiveRegion="polite"
              style={[styles.retryText, { color: colors.text }]}
            >
              {userError ? error.message : "The reply was interrupted."}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                if (failedSubmission) {
                  submit(submitted.prompt, submitted.messageId);
                } else if (interruptedPrompt) {
                  submit(messageText(interruptedPrompt), interruptedPrompt.id);
                }
              }}
              style={styles.centeredAction}
            >
              <Text style={[styles.actionText, { color: colors.primary }]}>
                Retry
              </Text>
            </Pressable>
          </View>
        ) : null}
        {showStarterPrompts ? (
          <View style={styles.starters}>
            <Text
              accessibilityRole="header"
              style={[styles.starterTitle, { color: colors.text }]}
            >
              What should we look at?
            </Text>
            {starterPrompts.map((prompt) => (
              <Pressable
                accessibilityRole="button"
                key={prompt}
                onPress={() => {
                  submit(prompt);
                }}
                style={({ pressed }) => [
                  styles.starter,
                  { backgroundColor: pressed ? colors.active : colors.surface },
                ]}
              >
                <Text style={[styles.promptText, { color: colors.text }]}>
                  {prompt}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </ScrollView>
      <View
        style={[
          styles.composerArea,
          { paddingBottom: Math.max(12, bottomInset + 12) },
        ]}
      >
        {suggestions.length > 0 ? (
          <View style={styles.suggestions}>
            {suggestions.map((suggestion) => (
              <Pressable
                accessibilityRole="button"
                key={suggestion.text}
                onPress={() => {
                  submit(suggestion.text);
                }}
                style={({ pressed }) => [
                  styles.suggestion,
                  { backgroundColor: pressed ? colors.active : colors.surface },
                ]}
              >
                <Text style={[styles.suggestionText, { color: colors.text }]}>
                  {suggestion.label}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        <View style={[styles.composer, { backgroundColor: colors.control }]}>
          <TextInput
            accessibilityLabel="Ask about your mail"
            editable={canSend || ask.isPending}
            maxLength={10_000}
            multiline
            onChangeText={setDraft}
            placeholder="Ask about your mail"
            placeholderTextColor={colors.muted}
            style={[styles.input, { color: colors.text }]}
            value={draft}
          />
          <View style={styles.composerFooter}>
            {ask.isPending ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  request.current?.abort();
                }}
                style={[styles.stop, { backgroundColor: colors.primary }]}
              >
                <Icon color={colors.onPrimary} name="Square" size={13} />
                <Text style={[styles.actionText, { color: colors.onPrimary }]}>
                  Stop
                </Text>
              </Pressable>
            ) : (
              <Pressable
                accessibilityLabel="Send question"
                accessibilityRole="button"
                accessibilityState={{ disabled: !canSend || !draft.trim() }}
                disabled={!canSend || !draft.trim()}
                onPress={() => {
                  submit(draft);
                }}
                style={[
                  styles.send,
                  {
                    backgroundColor:
                      canSend && draft.trim() ? colors.primary : colors.active,
                  },
                ]}
              >
                <Icon
                  color={
                    canSend && draft.trim() ? colors.onPrimary : colors.muted
                  }
                  name="ArrowUp"
                  size={20}
                />
              </Pressable>
            )}
          </View>
        </View>
      </View>
      {showHistory ? (
        <ConversationHistory
          chatId={chat.id}
          client={client}
          close={() => {
            setShowHistory(false);
          }}
          mailboxId={mailboxId}
          select={selectChat}
          start={start}
        />
      ) : null}
    </KeyboardAvoidingView>
  );
};

export const Assistant = (props: AssistantProps) => (
  <MailboxAssistant key={props.mailboxId} {...props} />
);

const styles = StyleSheet.create({
  actionText: { fontSize: 14, fontWeight: "600" },
  backdrop: { backgroundColor: "#0006", ...StyleSheet.absoluteFill },
  centeredAction: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 44,
    paddingHorizontal: 10,
  },
  composer: { borderRadius: 24, padding: 4 },
  composerArea: { gap: 12, marginHorizontal: 8 },
  composerFooter: {
    alignItems: "flex-end",
    justifyContent: "center",
    minHeight: 50,
    paddingHorizontal: 4,
  },
  emptyTranscript: {
    flexGrow: 1,
    justifyContent: "flex-end",
    paddingBottom: 8,
    paddingHorizontal: 8,
  },
  header: {
    alignItems: "center",
    flexDirection: "row",
    minHeight: 56,
    paddingHorizontal: 4,
  },
  headerContent: { flex: 1, minWidth: 0 },
  history: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    height: "64%",
    padding: 8,
  },
  historyFooter: { flexDirection: "row", gap: 6, paddingTop: 8 },
  historyHeader: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    paddingLeft: 12,
  },
  historyList: { flex: 1 },
  historyNotice: { fontSize: 14, padding: 12 },
  historyRow: {
    borderRadius: 15,
    justifyContent: "center",
    minHeight: 48,
    paddingHorizontal: 12,
  },
  historyTitle: { fontSize: 16, lineHeight: 22 },
  input: {
    fontSize: 16,
    lineHeight: 22,
    maxHeight: 132,
    minHeight: 48,
    paddingHorizontal: 14,
    paddingTop: 12,
    textAlignVertical: "top",
  },
  mailbox: { alignItems: "center", flexDirection: "row", gap: 4 },
  mailboxLabel: { flexShrink: 1, fontSize: 14, lineHeight: 20 },
  modal: { flex: 1, justifyContent: "flex-end" },
  newHistoryChat: {
    alignItems: "center",
    borderRadius: 16,
    justifyContent: "center",
    minHeight: 48,
    width: 62,
  },
  promptText: { fontSize: 16, lineHeight: 22 },
  retry: {
    alignItems: "center",
    borderRadius: 16,
    flexDirection: "row",
    gap: 8,
    minHeight: 48,
    paddingHorizontal: 12,
  },
  retryText: { flex: 1, fontSize: 14, lineHeight: 20 },
  screen: { flex: 1 },
  scroll: { flex: 1 },
  search: {
    alignItems: "center",
    borderRadius: 16,
    flex: 1,
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 12,
  },
  searchText: { flex: 1, fontSize: 16, minHeight: 48 },
  sectionTitle: { fontSize: 20, fontWeight: "600", lineHeight: 26 },
  send: {
    alignItems: "center",
    borderRadius: 15,
    height: 44,
    justifyContent: "center",
    width: 44,
  },
  starter: {
    borderRadius: 17,
    justifyContent: "center",
    minHeight: 56,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  starterTitle: {
    fontSize: 22,
    fontWeight: "600",
    lineHeight: 28,
    paddingBottom: 8,
    paddingHorizontal: 12,
  },
  starters: { gap: 4 },
  stop: {
    alignItems: "center",
    borderRadius: 16,
    flexDirection: "row",
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 16,
  },
  suggestion: {
    alignItems: "center",
    borderRadius: 14,
    flex: 1,
    justifyContent: "center",
    minHeight: 44,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  suggestionText: {
    fontSize: 14,
    fontWeight: "500",
    lineHeight: 18,
    textAlign: "center",
  },
  suggestions: { flexDirection: "row", gap: 10, paddingHorizontal: 8 },
  title: { fontSize: 17, fontWeight: "600", lineHeight: 22 },
  transcript: { gap: 16, padding: 20, paddingTop: 16 },
  waiting: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    minHeight: 44,
  },
});
