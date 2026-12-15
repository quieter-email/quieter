import type { getHistoryCorrespondents } from "@quieter/mail/correspondent-history";
import type { MessageListItem } from "@quieter/mail/messages";
import type { Reminder } from "@quieter/mail/reminders";
import {
  buildThreadListEntries,
  formatMessageListDate,
  parseSender,
} from "@quieter/mail/thread-list";
import type { RouterInputs, RouterOutputs } from "@quieter/orpc-client";
import { Action, Text, TextInput, useColors } from "@quieter/ui-native";
import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import type { ComponentProps } from "react";
import { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";

import type { MobileClient } from "./data";
import { ProfileAvatar } from "./profile-avatar";
import { mailErrorMessage } from "./reader-error";
import { ReaderPanel } from "./reader-panel";
import { ReminderEditor } from "./reminders";
import { Sheet, SheetFlow } from "./schedule-controls";
import { SettingsRow } from "./settings-components";

type HistoryPage = RouterOutputs["correspondentHistory"]["list"];
type MailSource = RouterInputs["correspondentHistory"]["openSource"]["source"];
type Note = Extract<HistoryPage, { section: "memory" }>["items"][number];
type HistoryProps = {
  client: MobileClient;
  mailboxId: string;
  threadId: string;
  onOpenThread: (threadId: string, messageId?: string) => void;
  close: () => void;
};
const sections = [
  {
    empty: "No mail with this person in this mailbox.",
    label: "Mail",
    value: "mail",
  },
  {
    empty: "No private notes about this person.",
    label: "Context",
    value: "memory",
  },
  {
    empty: "No pending commitments with this person.",
    label: "Commitments",
    value: "commitments",
  },
] as const;

const EditNote = ({
  client,
  mailboxId,
  note,
  close,
}: Pick<HistoryProps, "client" | "mailboxId" | "close"> & { note: Note }) => {
  const colors = useColors();
  const [content, setContent] = useState(note.content);
  const save = useMutation({
    mutationFn: async () =>
      await client.rpc.ai.saveMemory({
        category: note.category,
        content,
        correspondents: note.correspondents,
        memoryId: note.id,
        version: note.version,
      }),
    mutationKey: ["memory", mailboxId, note.id],
    networkMode: "always",
    onSuccess: () => {
      void client.queryClient.invalidateQueries({
        queryKey: client.orpc.ai.memories.key(),
      });
      void client.queryClient.invalidateQueries({
        queryKey: client.orpc.ai.settings.key(),
      });
    },
  });
  const cancel = () => {
    if (content === note.content) {
      close();
    } else {
      Alert.alert("Discard note changes?", undefined, [
        { style: "cancel", text: "Keep editing" },
        { onPress: close, style: "destructive", text: "Discard" },
      ]);
    }
  };
  return (
    <Sheet busy={save.isPending} title="Edit private note" close={cancel}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
      >
        <TextInput
          accessibilityLabel="Private note"
          multiline
          maxLength={2000}
          editable={!save.isPending}
          style={[
            styles.note,
            { backgroundColor: colors.section, color: colors.text },
          ]}
          value={content}
          onChangeText={setContent}
        />
        {save.isError && (
          <Text accessibilityRole="alert" style={{ color: colors.danger }}>
            {mailErrorMessage(save.error)}
          </Text>
        )}
        <View style={styles.actions}>
          <View className="flex-1">
            <Action
              label="Cancel"
              secondary
              onPress={cancel}
              disabled={save.isPending}
            />
          </View>
          <View className="flex-1">
            <Action
              label="Save"
              onPress={() => {
                save.mutate(undefined, { onSuccess: close });
              }}
              disabled={
                save.isPending || !content.trim() || note.content === content
              }
            />
          </View>
        </View>
      </ScrollView>
    </Sheet>
  );
};

type HistoryEdit = { note: Note } | { reminder: Reminder };

const HistoryRows = ({
  setEditing,
  client,
  close,
  mailboxId,
  threadId,
  onOpenThread,
  correspondentEmail,
  section,
}: HistoryProps & {
  setEditing: (next: HistoryEdit) => void;
  correspondentEmail: string;
  section: HistoryPage["section"];
}) => {
  const colors = useColors();

  const history = useInfiniteQuery({
    gcTime: 0,
    getNextPageParam: (last: HistoryPage, _pages, _lastParam, params) =>
      last.nextCursor && !params.includes(last.nextCursor)
        ? last.nextCursor
        : undefined,
    initialPageParam: undefined as string | undefined,
    meta: { clearOnAccessLoss: true },
    queryFn: async ({ signal, pageParam }): Promise<HistoryPage> => {
      const page = await client.rpc.correspondentHistory.list(
        { correspondentEmail, cursor: pageParam, mailboxId, section },
        { signal }
      );
      if (
        page.mailboxId !== mailboxId ||
        page.section !== section ||
        page.correspondentEmail !== correspondentEmail
      ) {
        throw new Error("Contact selection changed.");
      }
      return page;
    },
    queryKey: [
      "correspondent-history",
      mailboxId,
      threadId,
      correspondentEmail,
      section,
    ],
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    retry: false,
  });
  // oxlint-disable-next-line react-doctor/query-mutation-missing-invalidation -- openSource is a read-only revision check before navigation.
  const open = useMutation({
    gcTime: 0,
    mutationFn: async (source: MailSource) => {
      const result = await client.rpc.correspondentHistory.openSource({
        correspondentEmail,
        mailboxId,
        source,
      });
      if (
        result.thread.threadId !== source.threadId ||
        result.messageId !== source.messageId ||
        !result.thread.messages.some(
          (message) =>
            message.id === source.messageId &&
            message.threadId === source.threadId
        )
      ) {
        throw new Error("Conversation changed.");
      }
      return source;
    },
    mutationKey: [
      "correspondent-history",
      mailboxId,
      threadId,
      correspondentEmail,
      "open",
    ],
    networkMode: "always",
  });
  const openSource = (source: MailSource) => {
    open.mutate(source, {
      onError: (error) => {
        if (
          "status" in error &&
          (error.status === 401 || error.status === 403)
        ) {
          close();
          void client.queryClient.invalidateQueries({
            queryKey: ["mail", mailboxId],
          });
        }
      },
      onSuccess: (target) => {
        close();
        onOpenThread(target.threadId, target.messageId);
      },
    });
  };
  const pages = history.data?.pages ?? [];
  const mail = pages.flatMap((page) =>
    page.section === "mail" ? page.items : []
  );
  const sources = new Map(
    mail.map(({ message, source }) => [message.id, source])
  );
  const notes = pages.flatMap((page) =>
    page.section === "memory" ? page.items : []
  );
  const commitments = pages.flatMap((page) =>
    page.section === "commitments" ? page.items : []
  );
  return (
    <ScrollView contentContainerStyle={styles.content}>
      {history.isFetching && (
        <ActivityIndicator
          accessibilityLabel="Loading contact history"
          color={colors.muted}
        />
      )}
      {history.isSuccess &&
        !mail.length &&
        !notes.length &&
        !commitments.length &&
        !history.hasNextPage && (
          <Text style={{ color: colors.muted }}>
            {sections.find((tab) => tab.value === section)?.empty}
          </Text>
        )}
      {buildThreadListEntries(mail.map((item) => item.message)).map(
        (thread) => {
          const source = sources.get(thread.anchorMessage.id);
          const pending =
            open.isPending && open.variables.messageId === source?.messageId;
          return (
            <SettingsRow
              key={thread.threadId}
              label={thread.subject || "No subject"}
              strong={thread.unreadCount > 0}
              subtitle={[
                formatMessageListDate(thread.anchorMessage),
                thread.threadId === threadId ? "Current" : null,
                thread.preview,
                source ? null : "Source unavailable",
              ]
                .filter(Boolean)
                .join(", ")}
              end={
                pending ? <ActivityIndicator color={colors.muted} /> : undefined
              }
              disabled={open.isPending}
              onPress={
                source
                  ? () => {
                      openSource(source);
                    }
                  : undefined
              }
            />
          );
        }
      )}
      {notes.map((note) => (
        <SettingsRow
          key={note.id}
          label={note.content}
          subtitle="Edit private note"
          onPress={() => {
            setEditing({ note });
          }}
        />
      ))}
      {commitments.map(({ reminder, source }) => (
        <View key={reminder.id}>
          <SettingsRow
            label={reminder.title}
            subtitle={[
              new Date(reminder.dueAt).toLocaleString(),
              reminder.status === "suspended" ? "Paused" : null,
              reminder.evaluationStatus === "pending" ? "Checking reply" : null,
              source ? null : "Source unavailable",
            ]
              .filter(Boolean)
              .join(", ")}
            onPress={() => {
              setEditing({ reminder });
            }}
            disabled={open.isPending}
          />
          {source && (
            <Action
              label={
                open.isPending && open.variables.messageId === source.messageId
                  ? "Opening…"
                  : "Open source"
              }
              secondary
              disabled={open.isPending}
              onPress={() => {
                openSource(source);
              }}
            />
          )}
        </View>
      ))}
      {(history.isError || history.isPaused || open.isError) && (
        <>
          <Text accessibilityRole="alert" style={{ color: colors.danger }}>
            {mailErrorMessage(
              history.error ?? open.error,
              open.isError
                ? "Could not open this conversation."
                : "Could not load contact history."
            )}
          </Text>
          <Action
            label="Refresh history"
            secondary
            onPress={() => {
              open.reset();
              void history.refetch();
            }}
          />
        </>
      )}
      {history.hasNextPage && (
        <Action
          label={
            history.isFetchNextPageError ? "Try loading more" : "Load more"
          }
          secondary
          disabled={history.isFetching}
          onPress={() => void history.fetchNextPage()}
        />
      )}
    </ScrollView>
  );
};

const HistoryFlow = ({
  contacts,
  messages,
  ...props
}: HistoryProps & {
  contacts: ReturnType<typeof getHistoryCorrespondents>;
  messages: MessageListItem[];
}) => {
  const [editing, setEditing] = useState<HistoryEdit>();
  const [email, setEmail] = useState(
    contacts.length === 1 ? contacts[0].email : undefined
  );
  const [section, setSection] = useState<HistoryPage["section"]>("mail");
  const person = contacts.find((item) => item.email === email);
  const pictures = new Map<string, string>();
  for (const message of messages) {
    const id = message.senderAvatarUrls?.pictureId;
    if (id) {
      pictures.set(parseSender(message.from).email.toLowerCase(), id);
    }
  }
  const contact = (choice: (typeof contacts)[number], onPress?: () => void) => (
    <SettingsRow
      key={choice.email}
      label={choice.name ?? choice.email}
      subtitle={choice.name ? choice.email : undefined}
      onPress={onPress}
      avatar={
        <ProfileAvatar
          client={props.client}
          mailboxId={props.mailboxId}
          label={choice.name ?? choice.email}
          muted={false}
          pictureId={pictures.get(choice.email)}
        />
      }
    />
  );
  if (!person) {
    return (
      <Sheet title="Choose a contact" close={props.close}>
        <ScrollView contentContainerStyle={styles.content}>
          {contacts.map((choice) =>
            contact(choice, () => {
              setSection("mail");
              setEmail(choice.email);
            })
          )}
        </ScrollView>
      </Sheet>
    );
  }
  const finish = () => {
    setEditing(undefined);
    void props.client.queryClient.invalidateQueries({
      queryKey: [
        "correspondent-history",
        props.mailboxId,
        props.threadId,
        person.email,
        section,
      ],
    });
  };
  return (
    <>
      <ReaderPanel
        covered={!!editing}
        title="Contact history"
        close={props.close}
        tabs={sections}
        value={section}
        onChange={setSection}
        header={
          <View style={styles.contact}>
            {contact(
              person,
              contacts.length > 1
                ? () => {
                    setEmail(undefined);
                  }
                : undefined
            )}
          </View>
        }
      >
        <HistoryRows
          setEditing={setEditing}
          key={section}
          {...props}
          section={section}
          correspondentEmail={person.email}
        />
      </ReaderPanel>
      {editing &&
        ("note" in editing ? (
          <EditNote
            note={editing.note}
            mailboxId={props.mailboxId}
            client={props.client}
            close={finish}
          />
        ) : (
          <ReminderEditor
            mailboxId={props.mailboxId}
            client={props.client}
            reminder={editing.reminder}
            close={finish}
          />
        ))}
    </>
  );
};

export const ReaderHistory = (props: ComponentProps<typeof HistoryFlow>) => (
  <SheetFlow>
    <HistoryFlow {...props} />
  </SheetFlow>
);

const styles = StyleSheet.create({
  actions: { flexDirection: "row", gap: 12 },
  contact: { marginHorizontal: 20 },
  content: { gap: 12, paddingHorizontal: 20, paddingVertical: 8 },
  note: {
    borderRadius: 12,
    fontSize: 15,
    lineHeight: 22,
    minHeight: 140,
    padding: 12,
    textAlignVertical: "top",
  },
});
