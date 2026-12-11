import type { ChangeReminder, Reminder } from "@quieter/mail/reminders";
import type { RouterOutputs } from "@quieter/orpc-client";
import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { randomUUID } from "expo-crypto";
import { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import type { MobileClient } from "./data";
import { mailErrorMessage } from "./reader-error";
import { DateField, Sheet } from "./schedule-controls";
import { Action, IconButton, useColors } from "./ui";

const quickDate = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  date.setHours(9, 0, 0, 0);
  return date;
};

type Editor = {
  title: string;
  date: Date;
  requestId: string;
  reminder?: Reminder;
};
const dateFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

const heading = (time: Date) => {
  if (time.getTime() <= Date.now()) {
    return "Due now";
  }
  return time.toDateString() === new Date().toDateString()
    ? "Later today"
    : "Coming up";
};

export const Reminders = ({
  client,
  mailboxId,
  onBack,
  openMessage,
}: {
  client: MobileClient;
  mailboxId: string;
  onBack: () => void;
  openMessage: (threadId: string) => void;
}) => {
  const colors = useColors();
  const [view, setView] = useState<"active" | "history">("active");
  const [editor, setEditor] = useState<Editor>();
  const list = useInfiniteQuery({
    getNextPageParam: (page: RouterOutputs["reminders"]["list"]) =>
      page.nextCursor,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) =>
      await client.rpc.reminders.list(
        { cursor: pageParam, mailboxId, view },
        { signal }
      ),
    queryKey: ["reminders", mailboxId, "remote", view],
  });
  const save = useMutation({
    mutationFn: async (input: Editor | ChangeReminder) => {
      if ("command" in input) {
        return await client.rpc.reminders.change(input);
      }
      const { date, reminder, requestId, title } = input;
      const fields = {
        dueAt: date.toISOString(),
        target: reminder?.target ?? { kind: "standalone" as const },
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        title: title.trim(),
      };
      if (reminder) {
        return await client.rpc.reminders.change({
          command: { kind: "edit", ...fields },
          expectedVersion: reminder.version,
          mailboxId,
          reminderId: reminder.id,
        });
      }
      return await client.rpc.reminders.create({
        ...fields,
        mailboxId,
        requestId,
      });
    },
    onError: (error) => {
      Alert.alert("Couldn’t update reminder", mailErrorMessage(error));
    },
    onSettled: async () => {
      await Promise.all([
        client.queryClient.invalidateQueries({
          queryKey: ["reminders", mailboxId],
        }),
        client.queryClient.invalidateQueries({
          queryKey: client.orpc.reminders.dueSummary.queryKey({
            input: { mailboxId },
          }),
        }),
      ]);
    },
    onSuccess: () => {
      setEditor(undefined);
    },
  });
  const change = (
    reminder: Reminder,
    kind: "complete" | "reactivate" | "cancel"
  ) => {
    save.mutate({
      command: { kind },
      expectedVersion: reminder.version,
      mailboxId,
      reminderId: reminder.id,
    });
  };
  const history = view === "history";
  const reminders = list.data?.pages.flatMap((page) => page.items) ?? [];
  const linked = editor?.reminder?.target;
  const linkedId = linked?.kind === "thread" ? linked.threadId : undefined;
  const close = () => {
    setEditor(undefined);
  };
  return (
    <SafeAreaView style={{ flex: 1 }}>
      <View style={styles.row}>
        <IconButton name="ChevronLeft" label="Back" onPress={onBack} />
        <Text
          accessibilityRole="header"
          style={[styles.heading, { color: colors.text }]}
        >
          Reminders
        </Text>
      </View>
      <FlatList
        contentContainerStyle={styles.list}
        data={reminders}
        keyExtractor={(item) => item.id}
        onRefresh={() => void list.refetch()}
        refreshing={list.isRefetching}
        onEndReached={() => {
          if (list.hasNextPage && !list.isFetching) {
            void list.fetchNextPage();
          }
        }}
        ListEmptyComponent={
          list.isPending ? (
            <ActivityIndicator color={colors.muted} />
          ) : (
            <Text style={[styles.empty, { color: colors.muted }]}>
              {history ? "No past reminders" : "No upcoming reminders"}
            </Text>
          )
        }
        ListFooterComponent={
          list.isError ? (
            <Action
              secondary
              label="Try again"
              onPress={() => void list.refetch()}
            />
          ) : undefined
        }
        renderItem={({ item, index }) => {
          const date = new Date(item.dueAt);
          const previous = reminders.at(index - 1);
          const showHeading =
            !history &&
            (index === 0 ||
              !previous ||
              heading(new Date(previous.dueAt)) !== heading(date));
          const active = item.status === "active";
          return (
            <>
              {showHeading ? (
                <Text style={[styles.group, { color: colors.muted }]}>
                  {heading(date)}
                </Text>
              ) : null}
              <View style={styles.row}>
                <IconButton
                  name={active ? "Circle" : "CircleCheck"}
                  label={active ? "Complete reminder" : "Reactivate reminder"}
                  disabled={save.isPending}
                  onPress={() => {
                    change(item, active ? "complete" : "reactivate");
                  }}
                />
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setEditor({
                      date,
                      reminder: item,
                      requestId: randomUUID(),
                      title: item.title,
                    });
                  }}
                  style={styles.item}
                >
                  <Text style={[styles.title, { color: colors.text }]}>
                    {item.title}
                  </Text>
                  <Text style={[styles.caption, { color: colors.muted }]}>
                    {dateFormat.format(date)}
                    {item.status === "cancelled" ? ", cancelled" : ""}
                  </Text>
                </Pressable>
              </View>
            </>
          );
        }}
      />
      <View style={styles.footer}>
        <View style={[styles.filters, { backgroundColor: colors.surface }]}>
          {(["active", "history"] as const).map((key) => (
            <Pressable
              key={key}
              onPress={() => {
                setView(key);
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: view === key }}
              style={[
                styles.filter,
                view === key && { backgroundColor: colors.active },
              ]}
            >
              <Text
                style={{ color: view === key ? colors.text : colors.muted }}
              >
                {key === "active" ? "Upcoming" : "History"}
              </Text>
            </Pressable>
          ))}
        </View>
        <IconButton
          label="New reminder"
          name="Plus"
          onPress={() => {
            setEditor({
              date: quickDate(1),
              requestId: randomUUID(),
              title: "",
            });
          }}
        />
      </View>
      {editor && (
        <Sheet
          title={editor.reminder ? "Reminder" : "New reminder"}
          close={close}
          busy={save.isPending}
        >
          <TextInput
            accessibilityLabel="Reminder"
            placeholder="What should I remind you about?"
            placeholderTextColor={colors.muted}
            style={[
              styles.input,
              { backgroundColor: colors.surface, color: colors.text },
            ]}
            value={editor.title}
            onChangeText={(title) => {
              setEditor({ ...editor, title });
            }}
            maxLength={240}
          />
          <View style={styles.row}>
            {[1, 7].map((days) => (
              <View key={days} className="flex-1">
                <Action
                  label={days === 1 ? "Tomorrow" : "Next week"}
                  secondary
                  onPress={() => {
                    setEditor({ ...editor, date: quickDate(days) });
                  }}
                />
              </View>
            ))}
          </View>
          <DateField
            label="When"
            allDay={false}
            date={editor.date}
            onChange={(date) => {
              setEditor({ ...editor, date });
            }}
          />
          {linkedId ? (
            <Action
              secondary
              label="Open linked mail"
              onPress={() => {
                close();
                openMessage(linkedId);
              }}
            />
          ) : null}
          {editor.reminder && !history && (
            <Pressable
              accessibilityRole="button"
              style={styles.filter}
              onPress={() => {
                if (editor.reminder) {
                  change(editor.reminder, "cancel");
                }
              }}
              disabled={save.isPending}
            >
              <Text style={{ color: colors.danger }}>Cancel reminder</Text>
            </Pressable>
          )}
          <Action
            label={editor.reminder ? "Save changes" : "Set reminder"}
            disabled={save.isPending || !editor.title.trim()}
            onPress={() => {
              save.mutate(editor);
            }}
          />
        </Sheet>
      )}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  caption: { fontSize: 14, lineHeight: 20 },
  empty: { padding: 32, textAlign: "center" },
  filter: {
    alignItems: "center",
    borderRadius: 13,
    flex: 1,
    justifyContent: "center",
    minHeight: 50,
  },
  filters: { borderRadius: 15, flex: 1, flexDirection: "row", padding: 3 },
  footer: { alignItems: "center", flexDirection: "row", gap: 10, padding: 12 },
  group: { fontSize: 14, paddingHorizontal: 14, paddingTop: 20 },
  heading: { fontSize: 18, fontWeight: "600" },
  input: { borderRadius: 14, fontSize: 18, minHeight: 52, padding: 14 },
  item: { flex: 1, gap: 4, paddingRight: 20, paddingVertical: 14 },
  list: { paddingBottom: 30, paddingHorizontal: 6 },
  row: { alignItems: "center", flexDirection: "row", gap: 6 },
  title: { fontSize: 16, fontWeight: "500" },
});
