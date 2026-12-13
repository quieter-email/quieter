import type { ChangeReminder, Reminder } from "@quieter/mail/reminders";
import type { RouterOutputs } from "@quieter/orpc-client";
import {
  Text,
  TextInput,
  Action,
  Icon,
  IconButton,
  useColors,
} from "@quieter/ui-native";
import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { randomUUID } from "expo-crypto";
import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { addDays, calendarFormat, dateAtMidnight } from "./calendar-data";
import type { MobileClient } from "./data";
import { mailErrorMessage } from "./reader-error";
import { DateField, Sheet } from "./schedule-controls";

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
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "long" });

const dayLabel = (time: Date, now: number) => {
  const today = dateAtMidnight(new Date(now));
  if (time < today || time >= addDays(today, 7)) {
    return dateFormat.format(time);
  }
  if (time < addDays(today, 1)) {
    return "Today";
  }
  return time < addDays(today, 2) ? "Tomorrow" : weekday.format(time);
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
  const preferences = useQuery(
    client.orpc.accountPreferences.get.queryOptions()
  );
  const { clock } = useMemo(
    () =>
      calendarFormat(
        preferences.data?.weekStartsOn ?? 1,
        preferences.data ? preferences.data.timeFormat === "12h" : undefined
      ),
    [preferences.data]
  );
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
    <SafeAreaView style={{ backgroundColor: colors.background, flex: 1 }}>
      <View style={styles.header}>
        <IconButton name="ChevronLeft" label="Back" onPress={onBack} />
        <Text
          accessibilityRole="header"
          style={[styles.heading, { color: colors.text }]}
        >
          Reminders
        </Text>
      </View>
      <View
        accessibilityRole="tablist"
        style={[styles.filters, { backgroundColor: colors.section }]}
      >
        {(["active", "history"] as const).map((key) => (
          <Pressable
            key={key}
            hitSlop={{ bottom: 4, top: 4 }}
            onPress={() => {
              setView(key);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: view === key }}
            style={[
              styles.filter,
              view === key && { backgroundColor: colors.control },
            ]}
          >
            <Text
              style={[
                styles.filterText,
                { color: view === key ? colors.text : colors.muted },
                view === key && styles.selected,
              ]}
            >
              {key === "active" ? "Upcoming" : "Past"}
            </Text>
          </Pressable>
        ))}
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
        renderItem={({ item }) => {
          const date = new Date(item.dueAt);
          const active = item.status === "active";
          const overdue = active && date.getTime() <= list.dataUpdatedAt;
          return (
            <View style={styles.itemRow}>
              <IconButton
                name={active ? "Circle" : "CircleCheck"}
                color={colors.muted}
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
                style={({ pressed }) => [
                  styles.item,
                  pressed && { backgroundColor: colors.section },
                ]}
              >
                <View style={styles.copy}>
                  <Text style={[styles.title, { color: colors.text }]}>
                    {item.title}
                  </Text>
                  <Text
                    style={[
                      styles.caption,
                      { color: overdue ? colors.danger : colors.muted },
                    ]}
                  >
                    {overdue ? "Due now, " : ""}
                    {dayLabel(date, list.dataUpdatedAt)}, {clock.format(date)}
                    {item.status === "cancelled" ? ", cancelled" : ""}
                  </Text>
                </View>
                <Icon
                  name={item.target.kind === "thread" ? "Mail" : "ChevronRight"}
                  size={16}
                  color={colors.muted}
                />
              </Pressable>
            </View>
          );
        }}
      />
      <View style={styles.footer}>
        <Action
          label="New reminder"
          icon="Plus"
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
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.editor}
          >
            <TextInput
              accessibilityLabel="Reminder"
              placeholder="What should I remind you about?"
              placeholderTextColor={colors.muted}
              style={[
                styles.input,
                { backgroundColor: colors.section, color: colors.text },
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
                style={styles.cancel}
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
          </ScrollView>
        </Sheet>
      )}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  cancel: { alignItems: "center", justifyContent: "center", minHeight: 48 },
  caption: { fontSize: 13, lineHeight: 18 },
  copy: { flex: 1, gap: 3 },
  editor: { gap: 12, paddingHorizontal: 20, paddingVertical: 12 },
  empty: { padding: 32, textAlign: "center" },
  filter: {
    alignItems: "center",
    borderRadius: 8,
    flex: 1,
    justifyContent: "center",
    minHeight: 36,
    paddingVertical: 6,
  },
  filterText: { fontSize: 14, lineHeight: 20 },
  filters: {
    borderRadius: 11,
    flexDirection: "row",
    marginBottom: 16,
    marginHorizontal: 20,
    marginTop: 12,
    padding: 4,
  },
  footer: { paddingHorizontal: 20, paddingVertical: 12 },
  header: {
    alignItems: "center",
    flexDirection: "row",
    minHeight: 56,
    paddingLeft: 4,
    paddingRight: 20,
  },
  heading: { flex: 1, fontSize: 20, fontWeight: "500", lineHeight: 26 },
  input: { borderRadius: 10, fontSize: 16, minHeight: 48, padding: 13 },
  item: {
    alignItems: "center",
    borderRadius: 10,
    flex: 1,
    flexDirection: "row",
    gap: 14,
    minHeight: 76,
    paddingVertical: 12,
  },
  itemRow: { alignItems: "center", flexDirection: "row" },
  list: { paddingBottom: 30, paddingLeft: 4, paddingRight: 20 },
  row: { alignItems: "center", flexDirection: "row", gap: 10 },
  selected: { fontWeight: "500" },
  title: { fontSize: 15, lineHeight: 21 },
});
