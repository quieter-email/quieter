import type { MessageAttachment } from "@quieter/mail/messages";
import { Action, Text, useColors } from "@quieter/ui-native";
import { useNetInfo } from "@react-native-community/netinfo";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet } from "react-native";

import {
  CalendarFormat,
  calendarEventQueries,
  calendarEventQueryKey,
  useCalendarFormat,
  calendarKey,
  calendarQueryKey,
  useCalendarSources,
} from "./calendar-data";
import type { CalendarEvent, CalendarSummary } from "./calendar-data";
import {
  CalendarAccess,
  CalendarEditor,
  CalendarEventSheet,
} from "./calendar-events";
import type { MobileClient } from "./data";
import { mailErrorMessage } from "./reader-error";
import { Sheet } from "./schedule-controls";
import { SettingsRow } from "./settings-components";

const styles = StyleSheet.create({
  content: { gap: 12, paddingHorizontal: 20, paddingVertical: 16 },
  message: { fontSize: 15, lineHeight: 23 },
});

export const ReaderInvitation = ({
  client,
  mailboxId,
  messageId,
  attachment,
  close,
}: {
  client: MobileClient;
  mailboxId: string;
  messageId: string;
  attachment: MessageAttachment;
  close: () => void;
}) => {
  const colors = useColors();
  const netInfo = useNetInfo();
  const online =
    netInfo.isConnected !== false && netInfo.isInternetReachable !== false;
  const sources = useCalendarSources({
    client,
    forInvitation: true,
    mailboxId,
  });
  const [editing, setEditing] = useState<CalendarEvent>();
  const format = useCalendarFormat(client);
  const add = useMutation({
    mutationFn: async ({ calendarId, connectionId }: CalendarSummary) =>
      await client.rpc.calendar.importInvitation({
        attachmentId: attachment.attachmentId,
        calendarId,
        connectionId,
        mailboxId,
        messageId,
      }),
    mutationKey: [
      ...calendarQueryKey(mailboxId),
      "import",
      messageId,
      attachment.attachmentId,
    ],
    onSuccess: (result) => {
      client.queryClient.setQueryData(
        calendarEventQueryKey(mailboxId, result.event),
        result.event
      );
      void client.queryClient.invalidateQueries(calendarEventQueries(result));
    },
  });
  if (editing) {
    return (
      <CalendarFormat value={format}>
        <CalendarEditor
          calendars={sources.writable}
          client={client}
          close={() => {
            setEditing(undefined);
          }}
          mailboxId={mailboxId}
          mode={{ event: editing, kind: "edit" }}
          online={online}
          saved={close}
        />
      </CalendarFormat>
    );
  }
  if (add.isSuccess) {
    const { event, outcome } = add.data;
    let notice = "Added to your calendar.";
    if (outcome === "already-present") {
      notice = "This event is already in your calendar.";
    } else if (outcome === "update-available") {
      notice =
        "This invitation differs from your saved event. Your calendar hasn’t changed.";
    }
    return (
      <CalendarFormat value={format}>
        <CalendarEventSheet
          calendarName={add.variables.name}
          client={client}
          close={close}
          edit={setEditing}
          event={event}
          mailboxId={mailboxId}
          notice={notice}
          online={online}
        />
      </CalendarFormat>
    );
  }
  return (
    <Sheet title="Add to calendar" close={close} busy={add.isPending}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.message, { color: colors.muted }]}>
          {attachment.fileName}
        </Text>
        {!online && (
          <Text style={{ color: colors.muted }}>
            Reconnect to add this invitation.
          </Text>
        )}
        {online && sources.loading && (
          <ActivityIndicator
            color={colors.muted}
            accessibilityLabel="Loading calendars"
          />
        )}
        {sources.writable.map((calendar) => (
          <SettingsRow
            key={calendarKey(calendar)}
            icon="CalendarDays"
            disabled={!online || add.isPending}
            label={calendar.name}
            subtitle={
              add.isPending &&
              calendarKey(add.variables) === calendarKey(calendar)
                ? "Adding invitation…"
                : calendar.accountLabel
            }
            onPress={() => {
              add.mutate(calendar);
            }}
          />
        ))}
        {add.isError && (
          <Text accessibilityRole="alert" style={{ color: colors.danger }}>
            {mailErrorMessage(
              add.error,
              "Couldn’t add the invitation. Please try again."
            )}
          </Text>
        )}
        {online && sources.problem && (
          <Action
            secondary
            label="Retry loading calendars"
            disabled={add.isPending}
            onPress={() => {
              sources.retry();
            }}
          />
        )}
        {online && !sources.loading && !add.isPending && (
          <CalendarAccess
            client={client}
            mailboxId={mailboxId}
            issues={sources.accessIssues}
            showConnect={!sources.problem && sources.writable.length === 0}
          />
        )}
      </ScrollView>
    </Sheet>
  );
};
