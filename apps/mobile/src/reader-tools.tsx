import { getMessageReminderTitle } from "@quieter/mail/reminders";
import { Action, Icon, Text, useColors } from "@quieter/ui-native";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";

import type { MobileClient } from "./data";
import { MailLabel } from "./mail-label";
import { mailErrorMessage } from "./reader-error";
import { ReminderEditor } from "./reminders";
import { DateField, Sheet, SheetFlow } from "./schedule-controls";

export const ReaderLabels = ({
  client,
  mailboxId,
  threadId,
  labelIds,
  close,
}: {
  client: MobileClient;
  mailboxId: string;
  threadId: string;
  labelIds: string[];
  close: () => void;
}) => {
  const colors = useColors();
  const labels = useQuery(
    client.orpc.mail.listLabels.queryOptions({
      input: { mailboxId },
      staleTime: 60_000,
    })
  );
  const choices =
    labels.data?.filter((label) => label.type === "user" && label.visible) ??
    [];
  const [updates, setUpdates] = useState(new Map<string, boolean>());
  const update = useMutation({
    mutationFn: async () => {
      const addLabelIds: string[] = [];
      const removeLabelIds: string[] = [];
      for (const [id, selected] of updates) {
        if (selected) {
          addLabelIds.push(id);
        } else {
          removeLabelIds.push(id);
        }
      }
      return await client.rpc.mail.updateThreadLabels({
        addLabelIds,
        mailboxId,
        removeLabelIds,
        threadId,
      });
    },
    mutationKey: ["mail", mailboxId, "labels", threadId],
    networkMode: "always",
    onSuccess: () => {
      void client.queryClient.invalidateQueries({
        queryKey: ["mail", mailboxId],
      });
      close();
    },
  });
  return (
    <Sheet title="Edit labels" busy={update.isPending} close={close}>
      <ScrollView contentContainerStyle={styles.content}>
        {labels.isPending && !labels.isPaused && (
          <ActivityIndicator color={colors.muted} />
        )}
        {(labels.isError || labels.isPaused) && (
          <Action
            label="Retry loading labels"
            secondary
            onPress={() => void labels.refetch()}
          />
        )}
        {labels.isSuccess && !choices.length && (
          <Text style={{ color: colors.muted }}>
            Create a label in Mail tools first.
          </Text>
        )}
        {choices.map((label) => {
          const selected = updates.get(label.id) ?? labelIds.includes(label.id);
          return (
            <Pressable
              key={label.id}
              accessibilityRole="checkbox"
              accessibilityLabel={label.name}
              accessibilityState={{ checked: selected }}
              disabled={update.isPending}
              style={({ pressed }) => [
                styles.choice,
                pressed && { backgroundColor: colors.section },
              ]}
              onPress={() => {
                update.reset();
                const next = new Map(updates);
                if (labelIds.includes(label.id) === selected) {
                  next.set(label.id, !selected);
                } else {
                  next.delete(label.id);
                }
                setUpdates(next);
              }}
            >
              <View className="flex-1">
                <MailLabel name={label.name} color={label.color} />
              </View>
              {selected && <Icon name="Check" color={colors.accent} />}
            </Pressable>
          );
        })}
        {update.isError && (
          <Text accessibilityRole="alert" style={{ color: colors.danger }}>
            {mailErrorMessage(update.error)}
          </Text>
        )}
      </ScrollView>
      <View style={styles.footer}>
        <View className="flex-1">
          <Action
            label="Cancel"
            secondary
            onPress={close}
            disabled={update.isPending}
          />
        </View>
        <View className="flex-1">
          <Action
            label="Save"
            disabled={!updates.size || update.isPending}
            onPress={() => {
              update.mutate();
            }}
          />
        </View>
      </View>
    </Sheet>
  );
};

const ReminderFlow = ({
  client,
  mailboxId,
  threadId,
  messageId,
  subject,
  close,
}: {
  client: MobileClient;
  mailboxId: string;
  threadId: string;
  messageId: string;
  subject: string;
  close: () => void;
}) => {
  const colors = useColors();
  const editorId = useId();
  const linked = useQuery({
    gcTime: 0,
    meta: { clearOnAccessLoss: true },
    queryFn: async ({ signal }) =>
      await client.rpc.reminders.list(
        { mailboxId, threadId, view: "active" },
        { signal }
      ),
    queryKey: ["reminders", mailboxId, "thread", threadId, editorId],
  });
  if (!linked.data) {
    return (
      <Sheet title="Reminder" close={close}>
        <View style={styles.content}>
          {linked.isError || linked.isPaused ? (
            <Action
              label="Retry loading reminder"
              onPress={() => void linked.refetch()}
            />
          ) : (
            <ActivityIndicator color={colors.muted} />
          )}
        </View>
      </Sheet>
    );
  }
  const reminder = linked.data.items.find(
    (entry) =>
      entry.status === "active" &&
      entry.target.kind === "thread" &&
      entry.target.threadId === threadId
  );
  return (
    <ReminderEditor
      client={client}
      mailboxId={mailboxId}
      close={close}
      reminder={reminder}
      title={getMessageReminderTitle(subject)}
      target={{
        anchorMessageId: messageId,
        condition: null,
        kind: "thread",
        threadId,
      }}
    />
  );
};

export const ReaderReminder = (props: Parameters<typeof ReminderFlow>[0]) => (
  <SheetFlow>
    <ReminderFlow {...props} />
  </SheetFlow>
);

export const ReaderSnooze = ({
  close,
  onConfirm,
}: {
  close: () => void;
  onConfirm: (date: Date) => void;
}) => {
  const colors = useColors();
  const [date, setDate] = useState(() => {
    const next = new Date();
    next.setMinutes(0, 0, 0);
    next.setHours(next.getHours() + 1);
    return next;
  });
  const [invalid, setInvalid] = useState(false);
  return (
    <Sheet title="Snooze until" close={close}>
      <View style={styles.content}>
        <DateField
          label="Return"
          date={date}
          allDay={false}
          onChange={(value) => {
            setDate(value);
            setInvalid(value.getTime() <= Date.now());
          }}
        />
        {invalid && (
          <Text accessibilityRole="alert" style={{ color: colors.danger }}>
            Choose a time in the future.
          </Text>
        )}
        <Action
          label="Snooze"
          disabled={invalid}
          onPress={() => {
            if (date.getTime() <= Date.now()) {
              setInvalid(true);
              return;
            }
            onConfirm(date);
            close();
          }}
        />
      </View>
    </Sheet>
  );
};

const styles = StyleSheet.create({
  choice: {
    alignItems: "center",
    flexDirection: "row",
    gap: 14,
    justifyContent: "space-between",
    minHeight: 48,
  },
  content: { gap: 12, paddingHorizontal: 20, paddingVertical: 12 },
  footer: {
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
});
