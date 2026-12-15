import type { RouterOutputs } from "@quieter/orpc-client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Alert } from "react-native";

import { calendarTimeZone } from "./calendar-data";
import { ToolEditor, ToolStatus } from "./mail-tools-editor";
import type { ToolProps } from "./mail-tools-editor";
import { DateField, scheduleTimeError } from "./schedule-controls";
import {
  SettingsGroup,
  SettingsRow,
  SettingsText,
} from "./settings-components";

type ScheduledSend = RouterOutputs["scheduledSends"]["list"][number];
const statuses = {
  cancelled: "Canceled",
  failed: "Failed",
  preparing: "Preparing",
  scheduled: "Scheduled",
  sending: "Sending",
  sent: "Sent",
  uncertain: "Checking delivery",
};

export const Scheduled = ({ client, mailbox }: ToolProps) => {
  const input = { mailboxId: mailbox.id };
  const [selected, setSelected] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const query = useQuery({
    ...client.orpc.scheduledSends.list.queryOptions({ input }),
    refetchInterval: ({ state }) =>
      state.data?.some(
        (item) =>
          item.status === "preparing" ||
          item.status === "sending" ||
          item.status === "uncertain" ||
          (item.status === "scheduled" &&
            Date.parse(item.sendAt) <= Date.now() + 15_000)
      ) === true
        ? 5000
        : 60_000,
  });
  const messages = query.data ?? [];
  const item = messages.find((message) => message.id === selected);
  return (
    <SettingsGroup navigation>
      {notice && <SettingsText>{notice}</SettingsText>}
      <ToolStatus
        query={query}
        empty={messages.length ? undefined : "No scheduled messages"}
      />
      {messages.map((message) => (
        <SettingsRow
          key={message.id}
          label={message.subject || "(No subject)"}
          subtitle={`${message.to}\n${new Date(message.sendAt).toLocaleString()}`}
          value={
            message.status === "scheduled" ? null : statuses[message.status]
          }
          onPress={() => {
            setNotice(undefined);
            setSelected(message.id);
          }}
        />
      ))}
      {item && (
        <ScheduledEditor
          key={item.id}
          message={item}
          mailbox={mailbox}
          client={client}
          close={(result) => {
            setNotice(result);
            setSelected(undefined);
          }}
        />
      )}
    </SettingsGroup>
  );
};

const ScheduledEditor = ({
  client,
  mailbox,
  message,
  close,
}: ToolProps & {
  message: ScheduledSend;
  close: (result?: string) => void;
}) => {
  const [edit, setEdit] = useState<{ original: string; date: Date }>();
  const mailboxId = mailbox.id;
  const input = { id: message.id, mailboxId };
  const preview = useQuery({
    ...client.orpc.scheduledSends.preview.queryOptions({ input }),
    gcTime: 0,
  });
  const held = message.deliveryKind === "undo";
  const canReschedule = !held && message.status === "scheduled";
  const restore = message.status === "failed" || message.status === "cancelled";
  const canCancel =
    restore ||
    message.status === "preparing" ||
    (message.status === "scheduled" && (!held || message.canUndo));
  const sendAt = canReschedule && edit ? edit.date : new Date(message.sendAt);
  const changed = sendAt.getTime() !== Date.parse(message.sendAt);
  const conflict = changed && edit?.original !== message.sendAt;
  const mutation = useMutation({
    mutationFn: async (action: "reschedule" | "cancel") => {
      if (action === "reschedule") {
        await client.rpc.scheduledSends.reschedule({
          ...input,
          sendAt: sendAt.toISOString(),
          timeZone: calendarTimeZone(),
        });
        return "Send time updated.";
      }
      const result = await client.rpc.scheduledSends.cancel(input);
      return result.draftId === null
        ? "Sending canceled. Returning the message to Drafts."
        : "Message returned to Drafts.";
    },
    mutationKey: ["mail", mailboxId, "scheduled", message.id],
    networkMode: "always",
    onSettled: async () => {
      await Promise.all([
        client.queryClient.invalidateQueries({
          queryKey: client.orpc.scheduledSends.list.queryKey({
            input: { mailboxId },
          }),
        }),
        client.queryClient.invalidateQueries({ queryKey: ["mail", mailboxId] }),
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
    onSuccess: close,
  });
  let cancelLabel = "Cancel send";
  if (restore) {
    cancelLabel = "Return to Drafts";
  } else if (held) {
    cancelLabel = "Undo send";
  }
  return (
    <ToolEditor
      title={statuses[message.status]}
      busy={mutation.isPending}
      error={mutation.error}
      close={() => {
        close();
      }}
      dirty={changed}
      action="Reschedule"
      save={
        canReschedule && changed && !conflict
          ? () => {
              const invalid = scheduleTimeError(sendAt);
              if (invalid) {
                Alert.alert(invalid);
                return;
              }
              mutation.mutate("reschedule");
            }
          : undefined
      }
      remove={
        canCancel
          ? {
              confirm: () => {
                mutation.mutate("cancel");
              },
              description: "The message will return to Drafts.",
              title: cancelLabel,
            }
          : undefined
      }
    >
      <SettingsText strong>{message.subject || "(No subject)"}</SettingsText>
      <SettingsText muted>{message.to}</SettingsText>
      {canReschedule ? (
        <DateField
          label="Send at"
          date={sendAt}
          allDay={false}
          onChange={(date) => {
            setEdit(
              date.getTime() === Date.parse(message.sendAt)
                ? undefined
                : { date, original: edit?.original ?? message.sendAt }
            );
          }}
          disabled={mutation.isPending}
        />
      ) : (
        <SettingsText muted>{sendAt.toLocaleString()}</SettingsText>
      )}
      {conflict && (
        <SettingsRow
          label="Send time changed elsewhere"
          subtitle={`Use the latest time, ${new Date(message.sendAt).toLocaleString()}, before editing again.`}
          onPress={() => {
            setEdit(undefined);
          }}
        />
      )}
      <ToolStatus query={preview} />
      {preview.data && (
        <>
          {preview.data.recipients.cc && (
            <SettingsText muted>Cc {preview.data.recipients.cc}</SettingsText>
          )}
          {preview.data.recipients.bcc && (
            <SettingsText muted>Bcc {preview.data.recipients.bcc}</SettingsText>
          )}
          <SettingsText>{preview.data.bodyText}</SettingsText>
          {preview.data.attachments.map(({ name, size }, index) => (
            <SettingsRow
              key={name + String(index)}
              icon="Paperclip"
              label={name}
              value={`${Math.ceil(size / 1000)} KB`}
            />
          ))}
        </>
      )}
    </ToolEditor>
  );
};
