import {
  getConversationPlacementCategory,
  getMailConversationFolder,
  isIncomingConversationMessage,
  MAILBOX_LABELS,
} from "@quieter/mail/messages";
import { formatMessageListDate, parseSender } from "@quieter/mail/thread-list";
import type { ThreadListEntry } from "@quieter/mail/thread-list";
import { Text, Icon, useColors } from "@quieter/ui-native";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import type { MobileClient } from "./data";
import type { MailAction, MailFolder } from "./mail-data";
import { MailLabel } from "./mail-label";
import { ProfileAvatar } from "./profile-avatar";
import type { VerificationCode } from "./verification-codes";

const acknowledge = async () => {
  try {
    await Haptics.selectionAsync();
  } catch {
    // Some hardware does not provide haptic feedback.
  }
};
const revealWidth = 96;
const commitDistance = 166;
const maxDrag = commitDistance * 1.4;
const Highlighted = ({ value, match }: { value: string; match?: string }) => {
  const index = match
    ? value.toLocaleLowerCase().indexOf(match.toLocaleLowerCase())
    : -1;
  if (!match || index === -1) {
    return value;
  }
  return (
    <>
      {value.slice(0, index)}
      <Text style={styles.highlight}>
        {value.slice(index, index + match.length)}
      </Text>
      {value.slice(index + match.length)}
    </>
  );
};

export const MailRow = ({
  action,
  active,
  category,
  client,
  label,
  mailboxId,
  mailboxName,
  match,
  onAct,
  onCopyError,
  onOpen,
  onReveal,
  searchResult,
  thread,
  verification,
}: {
  action?: MailAction;
  active: boolean;
  category: MailFolder;
  client: MobileClient;
  label?: { name: string; color?: string | null };
  mailboxId: string;
  mailboxName?: string;
  match?: string;
  onAct: () => void;
  onCopyError: () => void;
  onOpen: () => void;
  onReveal: (open: boolean) => void;
  searchResult: boolean;
  thread: ThreadListEntry;
  verification?: VerificationCode;
}) => {
  const colors = useColors();
  const offset = useSharedValue(0);
  const armed = useSharedValue(false);
  const start = useSharedValue(0);
  const [copied, setCopied] = useState<string>();
  const message = thread.anchorMessage;
  const recipient = parseSender(message.to);
  const [sender] = thread.participants;
  const outgoing = category === "sent" || category === "drafts";
  const fromMailbox =
    outgoing ||
    message.direction === "outbound" ||
    message.labelIds?.includes(MAILBOX_LABELS.sent) === true;
  const mailboxSuffix = mailboxName
    ? `${fromMailbox ? "from" : "to"} ${mailboxName}`
    : undefined;
  const person = outgoing
    ? recipient.name || recipient.email || recipient.display || "No recipients"
    : (sender?.label ?? "Unknown sender");
  const unread = thread.unreadCount > 0 && !outgoing;
  const code =
    outgoing || category === "spam" || category === "trash"
      ? undefined
      : verification?.code;
  const scheduledAt = message.scheduledSend?.sendAt;
  const snoozedUntil =
    category === "later" ? message.snooze?.returnAt : undefined;
  const date = formatMessageListDate(
    scheduledAt || snoozedUntil
      ? { date: scheduledAt ?? snoozedUntil }
      : message
  );
  const placement =
    searchResult &&
    getMailConversationFolder(message) === "active" &&
    getConversationPlacementCategory(
      message.threadHasIncoming ??
        thread.messages.some(isIncomingConversationMessage),
      thread.threadLabelIds
    ) === "done"
      ? "Done"
      : undefined;
  const mutedAvatar = category === "spam" || category === "trash";
  const subject =
    code === undefined
      ? thread.subject
      : `Your sign-in code${date ? `, ${date}` : ""}`;
  const preview = searchResult && code === undefined ? thread.preview : "";
  const important = thread.isImportant && !mutedAvatar;

  useEffect(() => {
    if (!active) {
      offset.set(withTiming(0));
    }
  }, [active, offset]);

  const copyCode = async (item: VerificationCode) => {
    if (new Date(item.expiresAt).getTime() <= Date.now()) {
      return;
    }
    try {
      if (await Clipboard.setStringAsync(item.code)) {
        setCopied(item.messageId);
      } else {
        onCopyError();
      }
    } catch {
      onCopyError();
    }
  };
  const gesture = usePanGesture({
    activeOffsetX: active ? [-10, 10] : -10,
    enabled: action !== undefined,
    failOffsetY: [-12, 12],
    maxPointers: 1,
    onActivate: () => {
      start.set(offset.get());
      armed.set(false);
    },
    onDeactivate: ({ canceled }) => {
      if (!canceled && offset.get() <= -commitDistance) {
        offset.set(withTiming(0));
        scheduleOnRN(onAct);
        return;
      }
      const open = !canceled && offset.get() <= -revealWidth / 2;
      offset.set(withTiming(open ? -revealWidth : 0));
      scheduleOnRN(onReveal, open);
    },
    onUpdate: ({ translationX }) => {
      offset.set(Math.max(-maxDrag, Math.min(0, start.get() + translationX)));
      const next = offset.get() <= -commitDistance;
      if (next && !armed.get()) {
        scheduleOnRN(acknowledge);
      }
      armed.set(next);
    },
  });
  const animatedRow = useAnimatedStyle(() => ({
    transform: [{ translateX: offset.get() }],
  }));
  const animatedAction = useAnimatedStyle(() => ({
    opacity: offset.get() < -1 ? 1 : 0,
    transform: [{ translateX: offset.get() + maxDrag }],
  }));

  return (
    <View style={styles.swipeViewport}>
      {action && (
        <View style={styles.trayClip}>
          <Animated.View
            style={[
              styles.actionTray,
              { backgroundColor: colors.success },
              animatedAction,
            ]}
          >
            <Pressable
              accessibilityElementsHidden={!active}
              accessibilityLabel={action.label}
              accessibilityRole="button"
              importantForAccessibility={active ? "yes" : "no-hide-descendants"}
              onPress={onAct}
              style={styles.swipeAction}
            >
              <Icon color={colors.onPrimary} name={action.icon} size={18} />
              <Text
                maxFontSizeMultiplier={1.3}
                numberOfLines={2}
                style={[styles.swipeLabel, { color: colors.onPrimary }]}
              >
                {action.label}
              </Text>
            </Pressable>
          </Animated.View>
        </View>
      )}
      <GestureDetector gesture={gesture}>
        <Animated.View
          style={[{ backgroundColor: colors.background }, animatedRow]}
        >
          <View
            style={[
              styles.row,
              (label !== undefined || Boolean(preview)) && styles.withMetadata,
            ]}
          >
            {unread && (
              <View
                pointerEvents="none"
                style={[styles.unreadDot, { backgroundColor: colors.primary }]}
              />
            )}
            <Pressable
              accessibilityActions={
                action
                  ? [{ label: action.label, name: "placement" }]
                  : undefined
              }
              accessibilityHint={unread ? "Unread conversation" : undefined}
              accessibilityLabel={[
                person,
                mailboxSuffix,
                important ? "Important" : undefined,
                subject,
                date,
                label?.name,
                thread.messageCount > 1
                  ? `${thread.messageCount} messages`
                  : undefined,
                thread.attachmentCount > 0
                  ? `${thread.attachmentCount} attachments`
                  : undefined,
              ]
                .filter(Boolean)
                .join(", ")}
              accessibilityRole="button"
              onAccessibilityAction={({ nativeEvent }) => {
                if (nativeEvent.actionName === "placement") {
                  onAct();
                }
              }}
              onLongPress={
                action
                  ? () => {
                      offset.set(withTiming(-revealWidth));
                      onReveal(true);
                    }
                  : undefined
              }
              onPress={() => {
                if (active) {
                  onReveal(false);
                } else {
                  onOpen();
                }
              }}
              style={({ pressed }) => [
                styles.rowBody,
                pressed && styles.pressed,
              ]}
            >
              <ProfileAvatar
                client={client}
                label={person}
                mailboxId={mailboxId}
                muted={mutedAvatar}
                pictureId={
                  outgoing ? undefined : message.senderAvatarUrls?.pictureId
                }
              />
              <View style={styles.rowText}>
                <View style={styles.line}>
                  <View style={[styles.inline, styles.grow]}>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.sender,
                        { color: colors.text },
                        unread && styles.unread,
                      ]}
                    >
                      {category === "sent" ? `To ${person}` : person}
                    </Text>
                    {mailboxSuffix && (
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.meta,
                          styles.mailboxSuffix,
                          { color: colors.muted },
                        ]}
                      >
                        {mailboxSuffix}
                      </Text>
                    )}
                    {thread.messageCount > 1 && (
                      <Text style={[styles.meta, { color: colors.muted }]}>
                        {thread.messageCount}
                      </Text>
                    )}
                  </View>
                  {important && (
                    <Icon color={colors.star} name="Star" size={13} filled />
                  )}
                  {thread.attachmentCount > 0 && (
                    <Icon color={colors.muted} name="Paperclip" size={13} />
                  )}
                  {code === undefined && date !== "" && (
                    <>
                      {(scheduledAt || snoozedUntil) && (
                        <Icon color={colors.muted} name="Clock" size={13} />
                      )}
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.meta,
                          styles.date,
                          { color: colors.muted },
                        ]}
                      >
                        {placement ? `${date}, ${placement}` : date}
                      </Text>
                    </>
                  )}
                </View>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.subject,
                    { color: unread ? colors.text : colors.muted },
                  ]}
                >
                  <Highlighted match={match} value={subject} />
                </Text>
                {preview ? (
                  <Text
                    numberOfLines={1}
                    style={[styles.preview, { color: colors.muted }]}
                  >
                    <Highlighted match={match} value={preview} />
                  </Text>
                ) : null}
                {label && <MailLabel name={label.name} color={label.color} />}
              </View>
            </Pressable>
            {verification && code !== undefined && (
              <Pressable
                accessibilityLabel={
                  copied === verification.messageId
                    ? "Verification code copied"
                    : "Copy verification code"
                }
                accessibilityRole="button"
                onPress={() => {
                  void copyCode(verification);
                }}
                style={styles.copyTouch}
              >
                <View
                  style={[styles.copyPill, { backgroundColor: colors.control }]}
                >
                  <Text
                    numberOfLines={1}
                    style={[styles.code, { color: colors.text }]}
                  >
                    {/^\d{6}$/u.test(code)
                      ? `${code.slice(0, 3)} ${code.slice(3)}`
                      : code}
                  </Text>
                  <Icon
                    color={colors.muted}
                    name={copied === verification.messageId ? "Check" : "Copy"}
                    size={14}
                  />
                </View>
              </Pressable>
            )}
          </View>
        </Animated.View>
      </GestureDetector>
    </View>
  );
};

const styles = StyleSheet.create({
  actionTray: {
    alignSelf: "flex-end",
    borderRadius: 12,
    height: "100%",
    width: maxDrag,
  },
  code: {
    flexShrink: 1,
    fontSize: 14,
    fontVariant: ["tabular-nums"],
    fontWeight: "600",
  },
  copyPill: {
    alignItems: "center",
    borderRadius: 11,
    flexDirection: "row",
    gap: 7,
    minHeight: 36,
    paddingHorizontal: 11,
  },
  copyTouch: { justifyContent: "center", maxWidth: "42%", minHeight: 44 },
  date: { fontVariant: ["tabular-nums"], maxWidth: "45%" },
  grow: { flex: 1, minWidth: 0 },
  highlight: { fontWeight: "600" },
  inline: { alignItems: "center", flexDirection: "row", gap: 6 },
  line: { alignItems: "center", flexDirection: "row", gap: 7 },
  mailboxSuffix: { maxWidth: "40%" },
  meta: { fontSize: 12, lineHeight: 17 },
  pressed: { opacity: 0.6 },
  preview: { fontSize: 13, lineHeight: 18 },
  row: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    minHeight: 72,
    paddingHorizontal: 20,
  },
  rowBody: {
    alignItems: "center",
    alignSelf: "stretch",
    flex: 1,
    flexDirection: "row",
    gap: 12,
    paddingVertical: 10,
  },
  rowText: { flex: 1, gap: 3, minWidth: 0 },
  sender: { flexShrink: 1, fontSize: 15, lineHeight: 21 },
  subject: { fontSize: 14, lineHeight: 19 },
  swipeAction: {
    alignItems: "center",
    flex: 1,
    gap: 4,
    justifyContent: "center",
    paddingHorizontal: 8,
    width: revealWidth,
  },
  swipeLabel: {
    fontSize: 13,
    fontWeight: "500",
    lineHeight: 18,
    textAlign: "center",
  },
  swipeViewport: { overflow: "hidden" },
  trayClip: {
    borderRadius: 12,
    bottom: 3,
    left: 0,
    overflow: "hidden",
    position: "absolute",
    right: 0,
    top: 3,
  },
  unread: { fontWeight: "600" },
  unreadDot: {
    borderRadius: 3,
    height: 6,
    left: 7,
    position: "absolute",
    width: 6,
  },
  withMetadata: { minHeight: 86 },
});
