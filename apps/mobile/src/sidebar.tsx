import type { MailListCategory } from "@quieter/mail/data-plane";
import type { RouterOutputs } from "@quieter/orpc-client";
import { Text, Action, Icon, useColors } from "@quieter/ui-native";
import type { IconName } from "@quieter/ui-native";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import type { MobileClient } from "./data";
import { labelColor } from "./label-color";
import { ProfileAvatar } from "./profile-avatar";
import { openWeb } from "./settings-links";

export type Mailbox =
  RouterOutputs["mail"]["listMailboxes"]["groups"][number]["mailboxes"][number];
export type Location =
  | { view: "unified" }
  | {
      view: "mail";
      folder: MailListCategory;
      label?: { id: string; name: string };
    };

const folders: { id: MailListCategory; title: string; icon: IconName }[] = [
  { icon: "Inbox", id: "inbox", title: "Inbox" },
  { icon: "Star", id: "important", title: "Important" },
  { icon: "CircleCheck", id: "done", title: "Done" },
  { icon: "Send", id: "sent", title: "Sent" },
  { icon: "FileText", id: "drafts", title: "Drafts" },
  { icon: "Mail", id: "unread", title: "Unread" },
  { icon: "Clock", id: "later", title: "Snoozed" },
  { icon: "CircleAlert", id: "spam", title: "Spam" },
  { icon: "Trash2", id: "trash", title: "Trash" },
  { icon: "Archive", id: "all", title: "All mail" },
];

const Row = ({
  icon,
  avatar,
  dot,
  label,
  onPress,
  selected = false,
  detail,
}: {
  icon?: IconName;
  avatar?: React.ReactNode;
  dot?: string;
  label: string;
  onPress: () => void;
  selected?: boolean;
  detail?: string;
}) => {
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={({ pressed }) => [
        styles.row,
        (pressed || selected) && { backgroundColor: colors.active },
      ]}
    >
      {avatar ??
        (icon ? (
          <Icon name={icon} color={selected ? colors.primary : colors.muted} />
        ) : (
          <View style={styles.marker}>
            <View style={[styles.dot, { backgroundColor: dot }]} />
          </View>
        ))}
      <Text
        numberOfLines={1}
        style={[
          styles.name,
          { color: colors.text },
          selected && styles.selected,
          selected && { color: colors.accent },
        ]}
      >
        {label}
      </Text>
      {detail ? <Text style={{ color: colors.muted }}>{detail}</Text> : null}
    </Pressable>
  );
};

export const Sidebar = ({
  client,
  mailbox,
  mailboxes,
  selectMailbox,
  location,
  navigate,
  compose,
  openTools,
  openSettings,
  openReminders,
  visible,
}: {
  client: MobileClient;
  mailbox: Mailbox;
  mailboxes: Mailbox[];
  selectMailbox: (id: string) => void;
  location: Location;
  navigate: (location: Location) => void;
  compose: () => void;
  openTools: () => void;
  openSettings: () => void;
  openReminders: () => void;
  visible: boolean;
}) => {
  const colors = useColors();
  const [accounts, setAccounts] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const input = { mailboxId: mailbox.id };
  const labels = useQuery(
    client.orpc.mail.listLabels.queryOptions({
      enabled: visible,
      input,
    })
  );
  const due = useQuery(
    client.orpc.reminders.dueSummary.queryOptions({ enabled: visible, input })
  );
  const customLabels = labels.data?.filter(
    (label) => label.visible && label.type === "user"
  );
  const current = location.view === "mail" ? location : undefined;
  const preferences = useQuery(
    client.orpc.accountPreferences.get.queryOptions({ enabled: visible })
  );
  const name = mailbox.displayName || mailbox.emailAddress;
  const section = (heading: string) => (
    <Text style={[styles.heading, { color: colors.muted }]}>{heading}</Text>
  );
  return (
    <SafeAreaView style={{ flex: 1 }} accessibilityViewIsModal={visible}>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <Pressable
          onPress={() => {
            setAccounts(!accounts);
          }}
          accessibilityRole="button"
          accessibilityLabel="Switch mailbox"
          accessibilityState={{ expanded: accounts }}
          style={styles.account}
        >
          <ProfileAvatar
            client={client}
            mailboxId={mailbox.id}
            pictureId={mailbox.pictureId}
            label={name}
            muted={false}
          />
          <View className="flex-1">
            <Text
              style={[styles.selected, { color: colors.text }]}
              numberOfLines={1}
            >
              {name}
            </Text>
            <Text
              style={[styles.email, { color: colors.muted }]}
              numberOfLines={1}
            >
              {mailbox.displayName ? mailbox.emailAddress : mailbox.groupName}
            </Text>
          </View>
          <Icon
            name={accounts ? "ChevronUp" : "ChevronDown"}
            color={colors.muted}
          />
        </Pressable>
        {accounts ? (
          mailboxes.map((item) => (
            <Row
              key={item.id}
              avatar={
                <ProfileAvatar
                  client={client}
                  mailboxId={item.id}
                  pictureId={item.pictureId}
                  size={24}
                  label={item.displayName || item.emailAddress}
                  muted={false}
                />
              }
              selected={item.id === mailbox.id}
              label={item.emailAddress}
              detail={
                item.connectionStatus === "needs_reconnect"
                  ? "Reconnect"
                  : undefined
              }
              onPress={() => {
                setAccounts(false);
                selectMailbox(item.id);
              }}
            />
          ))
        ) : (
          <>
            {mailbox.capabilities.canSend && (
              <View style={styles.compose}>
                <Action label="Compose" icon="SquarePen" onPress={compose} />
              </View>
            )}
            {mailboxes.some((item) =>
              item.capabilities.categories.includes("inbox")
            ) && (
              <Row
                icon="Mails"
                label="All inboxes"
                selected={location.view === "unified"}
                onPress={() => {
                  navigate({ view: "unified" });
                }}
              />
            )}
            {folders.map(({ id, title, icon }, index) => {
              if (
                (index >= 5 && !expanded && id !== current?.folder) ||
                (id !== "all" && !mailbox.capabilities.categories.includes(id))
              ) {
                return null;
              }
              return (
                <Row
                  key={id}
                  icon={icon}
                  label={title}
                  selected={current?.folder === id && !current.label}
                  onPress={() => {
                    navigate({ folder: id, view: "mail" });
                  }}
                />
              );
            })}
            <Row
              icon={expanded ? "ChevronUp" : "Ellipsis"}
              label={expanded ? "Fewer folders" : "More folders"}
              onPress={() => {
                setExpanded(!expanded);
              }}
            />
            <Row icon="Tags" label="Mail tools" onPress={openTools} />
            {(customLabels?.length ?? 0) > 0 ? section("Labels") : null}
            {customLabels?.map((label) => (
              <Row
                key={label.id}
                dot={labelColor(label.color)}
                label={label.name}
                selected={current?.label?.id === label.id}
                onPress={() => {
                  navigate({
                    folder: "all",
                    label: { id: label.id, name: label.name },
                    view: "mail",
                  });
                }}
              />
            ))}
          </>
        )}
        <View style={styles.separation} />
        <Row
          icon="Bell"
          label="Reminders"
          detail={
            (due.data?.totalCount ?? 0) > 0
              ? `${String(due.data?.totalCount)} due`
              : undefined
          }
          onPress={openReminders}
        />
        {preferences.data?.showWorkspaceShortcut === true && (
          <Row
            icon="ExternalLink"
            label="Open Console"
            onPress={() => {
              openWeb({
                organizationId: mailbox.organizationId ?? undefined,
                view: "emails",
              });
            }}
          />
        )}
        <Row icon="Settings" label="Settings" onPress={openSettings} />
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  account: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    minHeight: 72,
    paddingHorizontal: 12,
  },
  compose: { marginBottom: 14, marginTop: 8 },
  content: { flexGrow: 1, paddingBottom: 20, paddingHorizontal: 14 },
  dot: { borderRadius: 4, height: 8, width: 8 },
  email: { fontSize: 13, marginTop: 3 },
  heading: {
    fontSize: 13,
    fontWeight: "500",
    paddingBottom: 8,
    paddingHorizontal: 12,
    paddingTop: 20,
  },
  marker: { alignItems: "center", width: 17 },
  name: { flex: 1, fontSize: 15, lineHeight: 21 },
  row: {
    alignItems: "center",
    borderRadius: 10,
    flexDirection: "row",
    gap: 14,
    minHeight: 50,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  selected: { fontSize: 15, fontWeight: "500" },
  separation: { flexGrow: 1, minHeight: 20 },
});
