import type { MailListCategory } from "@quieter/mail/data-plane";
import type { RouterOutputs } from "@quieter/orpc-client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import type { MobileClient } from "./data";
import { Icon, useColors } from "./ui";
import type { IconName } from "./ui";

export type Mailbox =
  RouterOutputs["mail"]["listMailboxes"]["groups"][number]["mailboxes"][number];
export type Location = {
  folder: MailListCategory;
  label?: { id: string; name: string };
};

const folders: { id: MailListCategory; title: string; icon: IconName }[] = [
  { icon: "Flag", id: "important", title: "Important" },
  { icon: "Inbox", id: "inbox", title: "Inbox" },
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
  label,
  onPress,
  selected = false,
  detail,
}: {
  icon: IconName;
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
      <Icon name={icon} color={selected ? colors.text : colors.muted} />
      <Text
        numberOfLines={1}
        style={[
          styles.name,
          { color: colors.text },
          selected && styles.selected,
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
      enabled: visible && mailbox.capabilities.canManageLabels,
      input,
    })
  );
  const due = useQuery(
    client.orpc.reminders.dueSummary.queryOptions({ enabled: visible, input })
  );
  const customLabels = labels.data?.filter(
    (label) => label.visible && label.type === "user"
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
          <View style={[styles.avatar, { backgroundColor: colors.control }]}>
            <Text style={[styles.selected, { color: colors.text }]}>
              {name.slice(0, 1).toUpperCase()}
            </Text>
          </View>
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
              icon="Mail"
              selected={item.id === mailbox.id}
              label={item.emailAddress}
              onPress={() => {
                setAccounts(false);
                selectMailbox(item.id);
              }}
            />
          ))
        ) : (
          <>
            {folders.map(({ id, title, icon }, index) => {
              if (
                (index >= 5 && !expanded && id !== location.folder) ||
                (id !== "all" && !mailbox.capabilities.categories.includes(id))
              ) {
                return null;
              }
              return (
                <Row
                  key={id}
                  icon={icon}
                  label={title}
                  selected={location.folder === id && !location.label}
                  onPress={() => {
                    navigate({ folder: id });
                  }}
                />
              );
            })}
            <Row
              icon={expanded ? "ChevronUp" : "ChevronDown"}
              label={expanded ? "Fewer folders" : "More folders"}
              onPress={() => {
                setExpanded(!expanded);
              }}
            />
            {(customLabels?.length ?? 0) > 0 ? section("Labels") : null}
            {customLabels?.map((label) => (
              <Row
                key={label.id}
                icon="Tag"
                label={label.name}
                selected={location.label?.id === label.id}
                onPress={() => {
                  navigate({
                    folder: "all",
                    label: { id: label.id, name: label.name },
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
  avatar: {
    alignItems: "center",
    borderRadius: 13,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  content: { paddingBottom: 20, paddingHorizontal: 14 },
  email: { fontSize: 13, marginTop: 3 },
  heading: {
    fontSize: 13,
    fontWeight: "500",
    paddingBottom: 8,
    paddingHorizontal: 14,
    paddingTop: 20,
  },
  name: { flex: 1, fontSize: 16 },
  row: {
    alignItems: "center",
    borderRadius: 14,
    flexDirection: "row",
    gap: 14,
    minHeight: 50,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  selected: { fontSize: 16, fontWeight: "600" },
  separation: { height: 20 },
});
