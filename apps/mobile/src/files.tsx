import {
  getMailConversationFolder,
  getMessageSortTimestamp,
} from "@quieter/mail/messages";
import type { ThreadFile } from "@quieter/mail/messages";
import { buildFilesQuery } from "@quieter/mail/search";
import {
  Action,
  Icon,
  IconButton,
  Text,
  TextInput,
  useColors,
} from "@quieter/ui-native";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ComponentRef } from "react";
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  StyleSheet,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import type { MobileClient } from "./data";
import { AttachmentRow } from "./reader-attachment";
import { mailErrorMessage } from "./reader-error";
import { ReaderMenu } from "./reader-menu";
import type { Mailbox } from "./sidebar";

type FileEntry = ThreadFile & { threadId: string };

const dateFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "long",
  year: "numeric",
});

const listFiles = async (
  client: MobileClient,
  mailboxId: string,
  query: string,
  pageToken: string | undefined,
  signal: AbortSignal
) => {
  const page = await client.rpc.mail.listThreads(
    {
      category: "all",
      includeThreadFiles: true,
      mailboxId,
      maxResults: 25,
      pageToken,
      query,
      scope: "all_mail",
    },
    { signal }
  );
  const items: FileEntry[] = [];
  const missing: string[] = [];
  for (const { threadId, threadFiles } of page.messages) {
    if (!threadFiles) {
      missing.push(threadId);
      continue;
    }
    for (const file of threadFiles) {
      items.push({ ...file, threadId });
    }
  }

  // Older web deployments only return filenames. Get the actual source IDs
  // before enabling downloads, without issuing a whole page of concurrent reads.
  for (let index = 0; index < missing.length; index += 3) {
    const threads = await Promise.all(
      missing
        .slice(index, index + 3)
        .map(
          async (threadId) =>
            await client.rpc.mail.getThread({ mailboxId, threadId }, { signal })
        )
    );
    for (const thread of threads) {
      for (const message of thread.messages) {
        if (getMailConversationFolder(message) !== "active") {
          continue;
        }
        for (const file of message.attachments ?? []) {
          items.push({
            ...file,
            from: message.from,
            messageId: message.id,
            threadId: message.threadId,
            timestamp: getMessageSortTimestamp(message),
          });
        }
      }
    }
  }
  return { items, nextPageToken: page.nextPageToken };
};

export const Files = ({
  bottomInset,
  client,
  filename,
  mailbox,
  onBack,
  openDrawer,
  openThread,
}: {
  bottomInset: number;
  client: MobileClient;
  filename: string;
  mailbox: Mailbox;
  onBack?: () => void;
  openDrawer: () => void;
  openThread: (threadId: string, queue: string[]) => void;
}) => {
  const colors = useColors();
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  const [text, setText] = useState(filename);
  const [search, setSearch] = useState(filename.trim());
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(text.trim());
    }, 250);
    return () => {
      clearTimeout(timer);
    };
  }, [text]);
  const query = buildFilesQuery(search);
  const waiting = search !== text.trim();
  const files = useInfiniteQuery({
    enabled: !waiting && mailbox.provider !== "api",
    getNextPageParam: (page: Awaited<ReturnType<typeof listFiles>>) =>
      page.nextPageToken,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) =>
      await listFiles(client, mailbox.id, query, pageParam, signal),
    queryKey: ["mail", mailbox.id, "files", query],
    staleTime: 30_000,
  });
  const { rows, queue } = useMemo(() => {
    const term = search.replaceAll(/\s+/gu, " ").toLocaleLowerCase();
    const seen = new Map<string, FileEntry>();
    for (const page of files.data?.pages ?? []) {
      for (const file of page.items) {
        if (
          !term ||
          file.fileName
            .replaceAll(/\s+/gu, " ")
            .toLocaleLowerCase()
            .includes(term)
        ) {
          seen.set(JSON.stringify([file.messageId, file.attachmentId]), file);
        }
      }
    }
    const sorted = [...seen.values()].toSorted(
      (left, right) => right.timestamp - left.timestamp
    );
    return {
      queue: [...new Set(sorted.map((file) => file.threadId))],
      rows: sorted,
    };
  }, [search, files.data]);
  const pending = waiting || files.isPending;
  const more = () => {
    if (files.hasNextPage && !files.isFetching && !waiting) {
      void files.fetchNextPage();
    }
  };
  const refresh = () => {
    void files.refetch();
  };
  const today = new Date(files.dataUpdatedAt);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  return (
    <SafeAreaView
      edges={["top", "right", "left"]}
      style={[styles.root, { backgroundColor: colors.background }]}
    >
      <View style={styles.toolbar}>
        <IconButton
          name={onBack ? "ChevronLeft" : "Menu"}
          label={onBack ? "Back to conversation" : "Open sidebar"}
          onPress={onBack ?? openDrawer}
        />
        <Text
          accessibilityRole="header"
          style={[styles.title, { color: colors.text }]}
        >
          Files
        </Text>
        <View style={styles.menu}>
          <ReaderMenu
            label="File options"
            side="below"
            trigger="Ellipsis"
            groups={[
              [
                {
                  icon: "Search",
                  label: "Search by filename",
                  nativeIcon: "magnifyingglass",
                  onPress: () => field.current?.focus(),
                },
                {
                  icon: "History",
                  label: "Refresh files",
                  nativeIcon: "clock",
                  onPress: refresh,
                },
              ],
            ]}
          />
        </View>
      </View>
      <View style={[styles.search, { backgroundColor: colors.section }]}>
        <Icon name="Search" size={16} color={colors.muted} />
        <TextInput
          accessibilityLabel="Search by filename"
          autoCorrect={false}
          autoCapitalize="none"
          ref={field}
          onChangeText={setText}
          placeholder="Search by filename"
          placeholderTextColor={colors.muted}
          returnKeyType="search"
          onSubmitEditing={() => {
            setSearch(text.trim());
          }}
          style={[styles.input, { color: colors.text }]}
          value={text}
        />
        {text.length > 0 && (
          <IconButton
            name="X"
            label="Clear filename"
            onPress={() => {
              setText("");
            }}
          />
        )}
      </View>
      <FlatList
        key={query}
        data={pending ? [] : rows}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: bottomInset + 16 },
        ]}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        refreshing={files.isRefetching}
        onRefresh={refresh}
        keyExtractor={(item) =>
          JSON.stringify([item.messageId, item.attachmentId])
        }
        onEndReached={files.isError || !rows.length ? undefined : more}
        onEndReachedThreshold={0.35}
        ListEmptyComponent={
          pending ? (
            <ActivityIndicator style={styles.empty} color={colors.muted} />
          ) : undefined
        }
        ListFooterComponent={
          <View style={styles.footer}>
            {!pending &&
              !rows.length &&
              !files.isError &&
              !files.hasNextPage && (
                <Text style={{ color: colors.muted }}>
                  {search
                    ? "No files match that name."
                    : "No files in this mailbox."}
                </Text>
              )}
            {files.isError && !waiting && (
              <>
                <Text
                  accessibilityRole="alert"
                  style={{ color: colors.danger }}
                >
                  {mailErrorMessage(
                    files.error,
                    "Couldn’t load files. Please try again."
                  )}
                </Text>
                <Action
                  label="Try again"
                  onPress={files.isFetchNextPageError ? more : refresh}
                />
              </>
            )}
            {!pending && !files.isError && files.hasNextPage && (
              <Action
                secondary
                label={
                  files.isFetchingNextPage ? "Loading…" : "Load more files"
                }
                disabled={files.isFetching}
                onPress={more}
              />
            )}
          </View>
        }
        renderItem={({ item, index }) => {
          const date = new Date(item.timestamp);
          const previous = rows[index - 1];
          const showDate =
            index === 0 ||
            new Date(previous.timestamp).toDateString() !== date.toDateString();
          let day = item.timestamp ? dateFormat.format(date) : "Unknown date";
          if (date.toDateString() === today.toDateString()) {
            day = "Today";
          } else if (date.toDateString() === yesterday.toDateString()) {
            day = "Yesterday";
          }
          return (
            <View>
              {showDate && (
                <Text
                  accessibilityRole="header"
                  style={[styles.day, { color: colors.text }]}
                >
                  {day}
                </Text>
              )}
              <AttachmentRow
                client={client}
                mailboxId={mailbox.id}
                attachment={item}
                message={{
                  from: item.from,
                  id: item.messageId,
                  threadId: item.threadId,
                }}
                openThread={() => {
                  Keyboard.dismiss();
                  openThread(item.threadId, queue);
                }}
              />
            </View>
          );
        }}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  content: { paddingHorizontal: 20, paddingTop: 10 },
  day: {
    fontSize: 15,
    fontWeight: "500",
    lineHeight: 20,
    paddingBottom: 8,
    paddingTop: 20,
  },
  empty: { marginTop: 50 },
  footer: { gap: 12, marginTop: 18 },
  input: { flex: 1, fontSize: 15, minHeight: 46, paddingHorizontal: 0 },
  menu: { height: 50, width: 48 },
  root: { flex: 1 },
  search: {
    alignItems: "center",
    borderRadius: 11,
    flexDirection: "row",
    gap: 12,
    marginHorizontal: 20,
    paddingLeft: 14,
  },
  title: { flex: 1, fontSize: 20, fontWeight: "500" },
  toolbar: {
    alignItems: "center",
    flexDirection: "row",
    minHeight: 56,
    paddingHorizontal: 4,
  },
});
