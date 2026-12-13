import {
  extractMailAddress,
  findInvalidMailAddresses,
  resolveSnippetVariables,
  splitMailAddressList,
} from "@quieter/mail/compose/schema";
import type { SnippetContextValues } from "@quieter/mail/compose/schema";
import { resolveMailSender } from "@quieter/mail/compose/sender";
import { getFollowUpReminderTitle } from "@quieter/mail/reminders";
import type { ScheduledSendTime } from "@quieter/mail/scheduled-send";
import { parseSender } from "@quieter/mail/thread-list";
import { Action, Icon, Text, TextInput, useColors } from "@quieter/ui-native";
import { useQuery } from "@tanstack/react-query";
import { randomUUID } from "expo-crypto";
import { useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";

import { calendarTimeZone } from "./calendar-data";
import type { ComposeDraft } from "./compose-model";
import type { MobileClient } from "./data";
import { mailErrorMessage } from "./reader-error";
import { ReaderMenu } from "./reader-menu";
import type { ReaderMenuItem } from "./reader-menu";
import { DateField, Sheet } from "./schedule-controls";
import type { Mailbox } from "./sidebar";

type Option = "snippet" | "sender" | "schedule" | "followUp";
type Props = {
  mailbox: Mailbox;
  client: MobileClient;
  draft: ComposeDraft;
  disabled: boolean;
  edit: (change: Partial<ComposeDraft>) => void;
  insert: (text: string) => void;
  schedule: (time: ScheduledSendTime) => void;
};

const titles = {
  followUp: "Follow up",
  schedule: "Schedule send",
  sender: "Sender name",
  snippet: "Insert snippet",
};

const Snippets = ({
  mailbox,
  client,
  draft,
  insert,
}: Pick<Props, "client" | "mailbox" | "draft" | "insert">) => {
  const colors = useColors();
  const [query, setQuery] = useState("");
  const snippets = useQuery(
    client.orpc.mailSnippets.list.queryOptions({
      input: { mailboxId: mailbox.id },
    })
  );
  if (snippets.isPending) {
    return <ActivityIndicator color={colors.muted} style={styles.loading} />;
  }
  if (snippets.isError) {
    return (
      <View style={styles.content}>
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>
          {mailErrorMessage(snippets.error, "Couldn’t load your snippets.")}
        </Text>
        <Action label="Try again" onPress={() => void snippets.refetch()} />
      </View>
    );
  }
  const sender = resolveMailSender(
    mailbox,
    mailbox.capabilities.canSetSenderName ? draft.senderName : undefined,
    draft.senderAddress?.trim() || mailbox.emailAddress
  );
  const context: SnippetContextValues = { "sender.name": sender.name };
  if (!sender.address.startsWith("*@")) {
    context["sender.email"] = sender.address;
  }
  const { to } = draft.recipients;
  const recipients = splitMailAddressList(to);
  if (recipients.length === 1 && findInvalidMailAddresses(to).length === 0) {
    const recipient = parseSender(recipients[0]);
    context["recipient.email"] = recipient.email;
    if (recipient.name && recipients[0] !== extractMailAddress(recipients[0])) {
      context["recipient.name"] = recipient.name;
    }
  }
  const needle = query.trim().toLocaleLowerCase();
  const matches = snippets.data.snippets.filter(
    ({ name, bodyText }) =>
      name.toLocaleLowerCase().includes(needle) ||
      bodyText.toLocaleLowerCase().includes(needle)
  );
  return (
    <ScrollView
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <TextInput
        accessibilityLabel="Search snippets"
        placeholder="Search snippets"
        style={[
          styles.input,
          { backgroundColor: colors.section, color: colors.text },
        ]}
        placeholderTextColor={colors.muted}
        value={query}
        onChangeText={setQuery}
      />
      {matches.length === 0 && (
        <Text style={{ color: colors.muted }}>
          {needle
            ? "No matching snippets."
            : "Create a snippet in Mail tools to use it here."}
        </Text>
      )}
      {matches.map((snippet) => {
        const { text, fields } = resolveSnippetVariables(
          snippet.bodyText,
          context
        );
        return (
          <Pressable
            key={snippet.id}
            accessibilityRole="button"
            onPress={() => {
              insert(text);
            }}
            style={({ pressed }) => [
              styles.snippet,
              pressed && { backgroundColor: colors.active },
            ]}
          >
            <Text style={[styles.name, { color: colors.text }]}>
              {snippet.name}
            </Text>
            <Text
              numberOfLines={2}
              style={[styles.description, { color: colors.muted }]}
            >
              {text}
            </Text>
            {fields.length > 0 && (
              <Text style={[styles.description, { color: colors.accent }]}>
                Fill in {fields.join(", ")} after inserting.
              </Text>
            )}
          </Pressable>
        );
      })}
    </ScrollView>
  );
};

const OptionSheet = ({
  client,
  mailbox,
  draft,
  edit,
  insert,
  option,
  close,
  schedule,
  disabled,
}: Props & { option: Option; close: () => void }) => {
  const colors = useColors();
  const followUp = draft.followUpReminder;
  const [date, setDate] = useState(() => {
    if (option === "followUp" && followUp) {
      return new Date(followUp.dueAt);
    }
    const next = new Date();
    next.setDate(next.getDate() + (option === "followUp" ? 7 : 1));
    next.setHours(9, 0, 0, 0);
    return next;
  });
  const [sender, setSender] = useState(draft.senderName ?? "");
  const defaultTitle = getFollowUpReminderTitle(draft.subject);
  const [title, setTitle] = useState(
    followUp?.titleMode === "subject"
      ? defaultTitle
      : (followUp?.title ?? defaultTitle)
  );
  const [condition, setCondition] = useState(
    followUp?.condition ??
      "The recipient gives a substantive reply to this message"
  );
  const [error, setError] = useState("");
  const field = [
    styles.input,
    { backgroundColor: colors.section, color: colors.text },
  ];
  const save = () => {
    if (disabled) {
      return;
    }
    if (option === "sender") {
      edit({ senderName: sender.trim() || undefined });
      close();
      return;
    }
    const timeZone = calendarTimeZone();
    if (option === "schedule") {
      const now = new Date();
      const latest = new Date(now);
      latest.setUTCFullYear(latest.getUTCFullYear() + 5);
      if (date.getTime() < now.getTime() + 60_000 || date > latest) {
        setError(
          "Choose a time at least a minute from now and within five years."
        );
        return;
      }
      if (followUp && Date.parse(followUp.dueAt) <= date.getTime()) {
        setError(
          "Choose a send time before the follow-up reminder, or change the reminder."
        );
        return;
      }
      close();
      schedule({ sendAt: date.toISOString(), timeZone });
      return;
    }
    if (date.getTime() <= Date.now()) {
      setError("Choose a future reminder time.");
      return;
    }
    if (!title.trim() || !condition.trim()) {
      setError("Enter a reminder title and a condition.");
      return;
    }
    edit({
      followUpReminder: {
        title: title.trim(),
        ...(title.trim() === defaultTitle
          ? { titleMode: "subject" as const }
          : {}),
        condition: condition.trim(),
        dueAt: date.toISOString(),
        requestId: followUp?.requestId ?? randomUUID(),
        timeZone,
      },
    });
    close();
  };
  return (
    <Sheet title={titles[option]} close={close}>
      {option === "snippet" ? (
        <Snippets
          mailbox={mailbox}
          client={client}
          draft={draft}
          insert={(text) => {
            insert(text);
            close();
          }}
        />
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          {option === "sender" ? (
            <>
              <Text style={{ color: colors.muted }}>
                Name recipients see on this message
              </Text>
              <TextInput
                accessibilityLabel="Sender name"
                style={field}
                value={sender}
                onChangeText={setSender}
                maxLength={120}
                placeholder={
                  resolveMailSender(
                    mailbox,
                    undefined,
                    draft.senderAddress || mailbox.emailAddress
                  ).name || "Your name"
                }
                placeholderTextColor={colors.muted}
              />
            </>
          ) : (
            <>
              {option === "followUp" && (
                <>
                  <TextInput
                    accessibilityLabel="Reminder title"
                    value={title}
                    onChangeText={setTitle}
                    maxLength={240}
                    placeholder="Reminder title"
                    placeholderTextColor={colors.muted}
                    style={field}
                  />
                  <Text style={{ color: colors.muted }}>Remind me unless</Text>
                  <TextInput
                    accessibilityLabel="Follow-up condition"
                    value={condition}
                    onChangeText={setCondition}
                    multiline
                    maxLength={2000}
                    placeholder="What should happen?"
                    placeholderTextColor={colors.muted}
                    style={field}
                  />
                </>
              )}
              <DateField
                label={option === "schedule" ? "Send" : "Due"}
                allDay={false}
                date={date}
                onChange={(next) => {
                  setDate(next);
                  setError("");
                }}
              />
              <Text style={[styles.description, { color: colors.muted }]}>
                Times shown in {calendarTimeZone()}.
              </Text>
            </>
          )}
          {error ? (
            <Text accessibilityRole="alert" style={{ color: colors.danger }}>
              {error}
            </Text>
          ) : null}
          <View style={styles.actions}>
            {option === "followUp" && followUp && (
              <View style={styles.fill}>
                <Action
                  secondary
                  label="Clear"
                  onPress={() => {
                    edit({ followUpReminder: undefined });
                    close();
                  }}
                />
              </View>
            )}
            <View style={styles.fill}>
              <Action
                disabled={disabled}
                label={option === "schedule" ? "Schedule send" : "Save"}
                onPress={save}
              />
            </View>
          </View>
        </ScrollView>
      )}
    </Sheet>
  );
};

export const ComposeOptions = (props: Props) => {
  const [option, setOption] = useState<Option>();
  const { draft, mailbox } = props;
  const colors = useColors();
  const open = (next: Option) => {
    Keyboard.dismiss();
    setOption(next);
  };
  const items: ReaderMenuItem[] = [
    {
      icon: "FileText",
      label: titles.snippet,
      nativeIcon: "doc.text",
      onPress: () => {
        open("snippet");
      },
    },
    {
      icon: "Clock",
      label: titles.schedule,
      nativeIcon: "clock",
      onPress: () => {
        open("schedule");
      },
    },
    {
      icon: "Bell",
      label: titles.followUp,
      nativeIcon: "bell",
      onPress: () => {
        open("followUp");
      },
    },
  ];
  if (mailbox.capabilities.canSetSenderName) {
    items.push({
      icon: "UserRound",
      label: titles.sender,
      nativeIcon: "person",
      onPress: () => {
        open("sender");
      },
    });
  }
  return (
    <>
      <View style={styles.menu}>
        <ReaderMenu
          label="More compose options"
          trigger="Ellipsis"
          groups={[items]}
          disabled={props.disabled}
        />
      </View>
      {draft.followUpReminder && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Change follow-up reminder"
          style={styles.reminder}
          disabled={props.disabled}
          onPress={() => {
            open("followUp");
          }}
        >
          <Icon name="Bell" color={colors.accent} size={15} />
          <Text
            numberOfLines={1}
            style={[styles.date, { color: colors.accent }]}
          >
            {new Date(draft.followUpReminder.dueAt).toLocaleDateString(
              undefined,
              { day: "numeric", month: "short" }
            )}
          </Text>
        </Pressable>
      )}
      {option && (
        <OptionSheet
          {...props}
          option={option}
          close={() => {
            setOption(undefined);
          }}
        />
      )}
    </>
  );
};

const styles = StyleSheet.create({
  actions: { flexDirection: "row", gap: 10 },
  content: { gap: 12, paddingHorizontal: 20, paddingVertical: 16 },
  date: { flexShrink: 1, fontSize: 13 },
  description: { fontSize: 14, lineHeight: 20 },
  fill: { flex: 1 },
  input: {
    borderRadius: 10,
    fontSize: 15,
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  loading: { padding: 24 },
  menu: { height: 50, width: 48 },
  name: { fontSize: 15, fontWeight: "500" },
  reminder: {
    alignItems: "center",
    flexDirection: "row",
    flexShrink: 1,
    gap: 6,
    minHeight: 48,
  },
  snippet: { gap: 5, minHeight: 48, paddingVertical: 10 },
});
