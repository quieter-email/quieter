import { getReminderPresetTime } from "@quieter/calendar/time";
import type {
  ChangeReminder,
  Reminder,
  ReminderTarget,
} from "@quieter/mail/reminders";
import type { RouterOutputs } from "@quieter/orpc-client";
import {
  Text,
  TextInput,
  Action,
  Icon,
  IconButton,
  useColors,
} from "@quieter/ui-native";
import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { randomUUID } from "expo-crypto";
import { useState } from "react";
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

import {
  addDays,
  calendarTimeZone,
  dateAtMidnight,
  useCalendarFormat,
} from "./calendar-data";
import type { MobileClient } from "./data";
import { mailErrorMessage } from "./reader-error";
import { DateField, Sheet } from "./schedule-controls";

type Editor = {
  target: ReminderTarget;
  title: string;
  date: Date;
  requestId: string;
  timeZone: string;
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

const useReminderList = (
  client: MobileClient,
  mailboxId: string,
  view: "active" | "history"
) =>
  useInfiniteQuery({
    getNextPageParam: (
      page: RouterOutputs["reminders"]["list"],
      _pages,
      _param,
      params
    ) =>
      page.nextCursor && !params.includes(page.nextCursor)
        ? page.nextCursor
        : undefined,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) =>
      await client.rpc.reminders.list(
        { cursor: pageParam, mailboxId, view },
        { signal }
      ),
    queryKey: ["reminders", mailboxId, "remote", view],
  });

const useReminderSave = (
  client: MobileClient,
  mailboxId: string,
  editor?: {
    close: () => void;
    onConflict: (latest: Reminder) => void;
  }
) =>
  useMutation({
    mutationFn: async (input: Editor | ChangeReminder) => {
      if ("command" in input) {
        return await client.rpc.reminders.change({ ...input, mailboxId });
      }
      const { date, reminder, requestId, title } = input;
      const fields = {
        dueAt: date.toISOString(),
        target: input.target,
        timeZone: input.timeZone,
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
        ifNoActiveThreadReminder: fields.target.kind === "thread",
        mailboxId,
        requestId,
      });
    },
    mutationKey: ["reminders", mailboxId, "save"],
    networkMode: "always",
    onError: async (error, input) => {
      const reminderId =
        "command" in input ? input.reminderId : input.reminder?.id;
      if (
        editor &&
        reminderId &&
        "code" in error &&
        error.code === "CONFLICT"
      ) {
        try {
          const latest = await client.rpc.reminders.get({
            mailboxId,
            reminderId,
          });
          editor.onConflict(latest);
          Alert.alert(
            "Reminder changed",
            "Review the latest reminder with your edits before saving again."
          );
        } catch (reloadError) {
          Alert.alert(
            "Couldn’t reload reminder",
            mailErrorMessage(reloadError)
          );
        }
        return;
      }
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
      void client.queryClient.invalidateQueries({
        queryKey: ["correspondent-history", mailboxId],
      });
      editor?.close();
    },
  });

export const ReminderEditor = ({
  client,
  mailboxId,
  close,
  reminder,
  openMessage,
  title: initialTitle,
  target,
}: {
  client: MobileClient;
  mailboxId: string;
  close: () => void;
  reminder?: Reminder;
  openMessage?: (threadId: string) => void;
  title?: string;
  target?: ReminderTarget;
}) => {
  const colors = useColors();
  const [initial, setInitial] = useState<Editor>(() => {
    const timeZone = reminder?.timeZone ?? calendarTimeZone();
    return {
      date: new Date(
        reminder?.dueAt ?? getReminderPresetTime({ days: 1, timeZone })
      ),
      reminder,
      requestId: randomUUID(),
      target: reminder?.target ?? target ?? { kind: "standalone" },
      timeZone,
      title: reminder?.title ?? initialTitle ?? "",
    };
  });
  const [editor, setEditor] = useState(initial);
  const original = editor.reminder;
  const linked = editor.target;
  const linkedId = linked.kind === "thread" ? linked.threadId : undefined;
  const baseTarget = initial.target;
  const baseTime = initial.date.getTime();
  const scheduleChanged =
    editor.date.getTime() !== baseTime || editor.timeZone !== initial.timeZone;
  const titleChanged = editor.title !== initial.title;
  const targetChanged =
    linked.kind !== baseTarget.kind ||
    (linked.kind === "thread" &&
      baseTarget.kind === "thread" &&
      (linked.condition !== baseTarget.condition ||
        linked.threadId !== baseTarget.threadId ||
        linked.anchorMessageId !== baseTarget.anchorMessageId));
  const dirty = titleChanged || scheduleChanged || targetChanged;
  const save = useReminderSave(client, mailboxId, {
    close,
    onConflict: (latest) => {
      const base = {
        date: new Date(latest.dueAt),
        reminder: latest,
        requestId: initial.requestId,
        target: latest.target,
        timeZone: latest.timeZone,
        title: latest.title,
      };
      setInitial(base);
      setEditor({
        ...base,
        date: scheduleChanged ? editor.date : base.date,
        target: targetChanged ? linked : base.target,
        timeZone: scheduleChanged ? editor.timeZone : base.timeZone,
        title: titleChanged ? editor.title : base.title,
      });
    },
  });
  const leave = (afterClose?: () => void) => {
    const dismiss = () => {
      close();
      afterClose?.();
    };
    if (!dirty) {
      dismiss();
      return;
    }
    Alert.alert("Discard changes?", "Your reminder edits will be lost.", [
      { style: "cancel", text: "Keep editing" },
      { onPress: dismiss, style: "destructive", text: "Discard" },
    ]);
  };
  const presets =
    original?.status === "active"
      ? ([
          { delay: "hour", label: "+1 hour" },
          { delay: 1, label: "Next AM" },
          { delay: 7, label: "+1 week" },
        ] as const)
      : ([
          { delay: 1, label: "Tomorrow" },
          { delay: 7, label: "Next week" },
        ] as const);
  return (
    <Sheet
      title={editor.reminder ? "Reminder" : "New reminder"}
      close={() => {
        leave();
      }}
      busy={save.isPending}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.editor}
      >
        <TextInput
          editable={!save.isPending}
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
          {presets.map(({ delay, label }) => (
            <View key={delay} className="flex-1">
              <Action
                disabled={save.isPending}
                label={label}
                secondary
                onPress={() => {
                  const from =
                    original?.status === "active"
                      ? Math.max(Date.now(), baseTime)
                      : Date.now();
                  const date =
                    delay === "hour"
                      ? new Date(from + 60 * 60_000)
                      : new Date(
                          getReminderPresetTime({
                            days: delay,
                            now: new Date(from),
                            timeZone: editor.timeZone,
                          })
                        );
                  setEditor({ ...editor, date });
                }}
              />
            </View>
          ))}
        </View>
        <DateField
          disabled={save.isPending}
          label="When"
          allDay={false}
          date={editor.date}
          timeZone={editor.timeZone}
          onChange={(date) => {
            setEditor({ ...editor, date });
          }}
        />
        {editor.timeZone !== calendarTimeZone() && (
          <Text style={[styles.caption, { color: colors.muted }]}>
            Times shown in {editor.timeZone.replaceAll("_", " ")}.
          </Text>
        )}
        {linked.kind === "thread" && (
          <TextInput
            accessibilityLabel="Reminder condition"
            placeholder="Condition, if any"
            placeholderTextColor={colors.muted}
            style={[
              styles.input,
              { backgroundColor: colors.section, color: colors.text },
            ]}
            editable={!save.isPending}
            value={linked.condition ?? ""}
            onChangeText={(condition) => {
              setEditor({
                ...editor,
                target: {
                  ...linked,
                  condition: condition.trim() ? condition : null,
                },
              });
            }}
            maxLength={2000}
            multiline
          />
        )}
        {linkedId && openMessage ? (
          <Action
            secondary
            disabled={save.isPending}
            label="Open linked mail"
            onPress={() => {
              leave(() => {
                openMessage(linkedId);
              });
            }}
          />
        ) : null}
        {original?.status === "active" && (
          <Pressable
            accessibilityRole="button"
            style={styles.cancel}
            onPress={() => {
              Alert.alert(
                "Cancel reminder?",
                dirty
                  ? "Your unsaved changes will also be lost."
                  : original.title,
                [
                  { style: "cancel", text: "Keep reminder" },
                  {
                    onPress: () => {
                      save.mutate({
                        command: { kind: "cancel" },
                        expectedVersion: original.version,
                        mailboxId,
                        reminderId: original.id,
                      });
                    },
                    style: "destructive",
                    text: "Cancel reminder",
                  },
                ]
              );
            }}
            disabled={save.isPending}
          >
            <Text style={{ color: colors.danger }}>Cancel reminder</Text>
          </Pressable>
        )}
        <Action
          label={editor.reminder ? "Save changes" : "Set reminder"}
          disabled={
            save.isPending || !editor.title.trim() || (!!original && !dirty)
          }
          onPress={() => {
            if (
              original?.status === "active" &&
              !titleChanged &&
              !targetChanged &&
              editor.date.getTime() > baseTime
            ) {
              save.mutate({
                command: {
                  dueAt: editor.date.toISOString(),
                  kind: "snooze",
                  timeZone: editor.timeZone,
                },
                expectedVersion: original.version,
                mailboxId,
                reminderId: original.id,
              });
              return;
            }
            save.mutate(editor);
          }}
        />
      </ScrollView>
    </Sheet>
  );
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
  const [editor, setEditor] = useState<Reminder | "new">();
  const { clock } = useCalendarFormat(client);
  const local = clock.resolvedOptions();
  const list = useReminderList(client, mailboxId, view);
  const save = useReminderSave(client, mailboxId);
  const change = (reminder: Reminder, kind: "complete" | "reactivate") => {
    save.mutate({
      command: { kind },
      expectedVersion: reminder.version,
      mailboxId,
      reminderId: reminder.id,
    });
  };
  const history = view === "history";
  const reminders = list.data?.pages.flatMap((page) => page.items) ?? [];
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
          const due =
            item.timeZone === local.timeZone
              ? `${dayLabel(date, list.dataUpdatedAt)}, ${clock.format(date)}`
              : date.toLocaleString(undefined, {
                  day: "numeric",
                  hour: "numeric",
                  hour12: local.hour12,
                  minute: "2-digit",
                  month: "short",
                  timeZone: item.timeZone,
                  timeZoneName: "short",
                  year: "numeric",
                });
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
                  setEditor(item);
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
                    {due}
                    {item.status === "cancelled" ? ", cancelled" : ""}
                    {item.status === "suspended" ? ", paused" : ""}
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
            setEditor("new");
          }}
        />
      </View>
      {editor !== undefined && (
        <ReminderEditor
          client={client}
          mailboxId={mailboxId}
          reminder={editor === "new" ? undefined : editor}
          openMessage={openMessage}
          close={close}
        />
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
