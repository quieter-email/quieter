import { formatMessageListDate, parseSender } from "@quieter/mail/thread-list";
import type { ThreadListEntry } from "@quieter/mail/thread-list";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useEffect, useId, useState } from "react";
import {
  Image,
  Pressable,
  StyleSheet,
  Text,
  useColorScheme,
  View,
} from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { scheduleOnRN } from "react-native-worklets";

import type { MailAction, MailFolder } from "./mail-data";
import { Icon, useColors } from "./ui";

const acknowledge = async () => {
  try {
    await Haptics.selectionAsync();
  } catch {
    // Some hardware does not provide haptic feedback.
  }
};
const revealWidth = 112;
const commitDistance = 166;
const avatarTones = {
  dark: [
    "#BC9CFA",
    "#77C9DB",
    "#F5AD78",
    "#8CB9FA",
    "#92C99D",
    "#ECA2C9",
    "#E3C677",
  ],
  light: [
    "#7241AF",
    "#236878",
    "#914911",
    "#2459A1",
    "#346848",
    "#993E70",
    "#765B17",
  ],
};

export const MailAvatar = ({
  label,
  muted,
  searchResult,
  uri,
}: {
  label: string;
  muted: boolean;
  searchResult: boolean;
  uri?: string;
}) => {
  const colors = useColors();
  const scheme = useColorScheme() ?? "light";
  const [failedUri, setFailedUri] = useState<string>();
  let index = 0;
  for (const character of label.toLocaleLowerCase()) {
    index =
      (index * 31 + (character.codePointAt(0) ?? 0)) %
      avatarTones[scheme].length;
  }
  const tone = avatarTones[scheme][index];
  return (
    <View
      style={[
        styles.avatar,
        searchResult && styles.searchAvatar,
        {
          backgroundColor: muted
            ? colors.control
            : `${tone}${scheme === "dark" ? "39" : "23"}`,
        },
      ]}
    >
      {!muted && uri && failedUri !== uri ? (
        <Image
          accessible={false}
          onError={() => {
            setFailedUri(uri);
          }}
          source={{ uri }}
          style={styles.logo}
        />
      ) : (
        <Text style={[styles.initial, { color: muted ? colors.muted : tone }]}>
          {(label.charAt(0) || "?").toLocaleUpperCase()}
        </Text>
      )}
    </View>
  );
};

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
  label,
  match,
  onAct,
  onCopyError,
  onOpen,
  onReveal,
  searchResult,
  thread,
}: {
  action?: MailAction;
  active: boolean;
  category: MailFolder;
  label?: string;
  match?: string;
  onAct: () => void;
  onCopyError: () => void;
  onOpen: () => void;
  onReveal: (open: boolean) => void;
  searchResult: boolean;
  thread: ThreadListEntry;
}) => {
  const colors = useColors();
  const scheme = useColorScheme() ?? "light";
  const gradientId = useId();
  const offset = useSharedValue(0);
  const armed = useSharedValue(false);
  const start = useSharedValue(0);
  const [copied, setCopied] = useState<string>();
  const message = thread.anchorMessage;
  const recipient = parseSender(message.to);
  const [sender] = thread.participants;
  const avatarUri =
    scheme === "dark" ? sender?.avatarUrlDark : sender?.avatarUrlLight;
  const outgoing = category === "sent" || category === "drafts";
  const person = outgoing
    ? recipient.name || recipient.email || recipient.display || "No recipients"
    : (sender?.label ?? "Unknown sender");
  const unread = thread.unreadCount > 0 && !outgoing;
  const code =
    outgoing || category === "spam" || category === "trash"
      ? undefined
      : message.otpToken?.code;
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
    !message.draftId &&
    (message.threadLabelIds ?? message.labelIds)?.includes("INBOX") === false &&
    (message.threadHasIncoming ?? message.direction !== "outbound")
      ? "Done"
      : undefined;
  const mutedAvatar = category === "spam" || category === "trash";
  const subject =
    code === undefined
      ? thread.subject
      : `Your sign-in code${date ? `, ${date}` : ""}`;
  const success = scheme === "dark" ? "#75D99A" : "#246640";
  const onSuccess = scheme === "dark" ? "#111612" : "#FFFFFF";

  useEffect(() => {
    if (!active) {
      offset.set(withTiming(0));
    }
  }, [active, offset]);

  const copyCode = async (value: string) => {
    try {
      if (await Clipboard.setStringAsync(value)) {
        setCopied(value);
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
      offset.set(
        Math.max(-commitDistance * 1.4, Math.min(0, start.get() + translationX))
      );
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
    transform: [{ translateX: offset.get() }],
  }));

  return (
    <View style={styles.swipeViewport}>
      {action && (
        <Animated.View
          style={[
            styles.actionTray,
            { backgroundColor: success },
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
            <Icon color={onSuccess} name={action.icon} size={18} />
            <Text style={[styles.swipeLabel, { color: onSuccess }]}>
              {action.label}
            </Text>
          </Pressable>
        </Animated.View>
      )}
      <GestureDetector gesture={gesture}>
        <Animated.View
          style={[{ backgroundColor: colors.background }, animatedRow]}
        >
          <View style={[styles.row, searchResult && styles.searchRow]}>
            {thread.isImportant && !mutedAvatar && (
              <View
                pointerEvents="none"
                style={[StyleSheet.absoluteFill, styles.gradient]}
              >
                <Svg width="100%" height="100%">
                  <Defs>
                    <LinearGradient
                      id={gradientId}
                      x1="0%"
                      x2="70%"
                      y1="0%"
                      y2="0%"
                    >
                      <Stop offset="0" stopColor="#F5AD78" stopOpacity={0.09} />
                      <Stop offset="1" stopColor="#F5AD78" stopOpacity={0} />
                    </LinearGradient>
                  </Defs>
                  <Rect
                    fill={`url(#${gradientId})`}
                    height="100%"
                    width="100%"
                  />
                </Svg>
              </View>
            )}
            {unread && (
              <View
                pointerEvents="none"
                style={[styles.rail, { backgroundColor: colors.primary }]}
              />
            )}
            <Pressable
              accessibilityActions={
                action
                  ? [{ label: action.label, name: "placement" }]
                  : undefined
              }
              accessibilityHint={unread ? "Unread conversation" : undefined}
              accessibilityLabel={[person, subject, date]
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
              <MailAvatar
                label={person}
                muted={mutedAvatar}
                searchResult={searchResult}
                uri={outgoing ? undefined : avatarUri}
              />
              <View style={styles.rowText}>
                <View style={styles.line}>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.sender,
                      styles.grow,
                      { color: colors.text },
                      unread && styles.unread,
                    ]}
                  >
                    {category === "sent" ? `To ${person}` : person}
                  </Text>
                  {code === undefined && date !== "" && (
                    <View style={styles.inline}>
                      {(scheduledAt || snoozedUntil) && (
                        <Icon color={colors.muted} name="Clock" size={14} />
                      )}
                      <Text
                        style={[
                          styles.date,
                          { color: unread ? colors.text : colors.muted },
                          unread && styles.unread,
                        ]}
                      >
                        {placement ? `${date}, ${placement}` : date}
                      </Text>
                    </View>
                  )}
                </View>
                <Text
                  numberOfLines={1}
                  style={[styles.subject, { color: colors.text }]}
                >
                  <Highlighted match={match} value={subject} />
                </Text>
                {code === undefined && (
                  <View style={styles.line}>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.preview,
                        styles.grow,
                        { color: colors.muted },
                      ]}
                    >
                      <Highlighted match={match} value={thread.preview} />
                    </Text>
                    {thread.attachmentCount > 0 && (
                      <View style={styles.inline}>
                        <Icon color={colors.muted} name="Paperclip" size={13} />
                        <Text style={[styles.count, { color: colors.muted }]}>
                          {thread.attachmentCount}
                        </Text>
                      </View>
                    )}
                    {thread.messageCount > 1 && (
                      <View style={styles.inline}>
                        <Icon
                          color={colors.muted}
                          name="MessageSquare"
                          size={13}
                        />
                        <Text style={[styles.count, { color: colors.muted }]}>
                          {thread.messageCount}
                        </Text>
                      </View>
                    )}
                    {label && (
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.badge,
                          {
                            backgroundColor: colors.active,
                            color: colors.text,
                          },
                        ]}
                      >
                        {label}
                      </Text>
                    )}
                  </View>
                )}
              </View>
            </Pressable>
            {code !== undefined && (
              <Pressable
                accessibilityLabel={
                  copied === code
                    ? "Verification code copied"
                    : "Copy verification code"
                }
                accessibilityRole="button"
                onPress={() => {
                  void copyCode(code);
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
                    name={copied === code ? "Check" : "Copy"}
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
    bottom: 0,
    left: "100%",
    position: "absolute",
    top: 0,
    width: 240,
  },
  avatar: {
    alignItems: "center",
    borderRadius: 11,
    height: 36,
    justifyContent: "center",
    overflow: "hidden",
    width: 36,
  },
  badge: {
    borderRadius: 6,
    fontSize: 11,
    lineHeight: 16,
    maxWidth: 75,
    overflow: "hidden",
    paddingHorizontal: 7,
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
  count: { fontSize: 12, lineHeight: 16 },
  date: { fontSize: 13, lineHeight: 17 },
  gradient: { borderRadius: 14, overflow: "hidden" },
  grow: { flex: 1, minWidth: 0 },
  highlight: { fontWeight: "700" },
  initial: { fontSize: 14, fontWeight: "600", lineHeight: 19 },
  inline: { alignItems: "center", flexDirection: "row", gap: 4 },
  line: { alignItems: "center", flexDirection: "row", gap: 8 },
  logo: { height: "100%", width: "100%" },
  pressed: { opacity: 0.6 },
  preview: { fontSize: 14, lineHeight: 19 },
  rail: {
    borderRadius: 2,
    height: 20,
    left: 0,
    position: "absolute",
    top: 24,
    width: 3,
  },
  row: {
    alignItems: "flex-start",
    borderRadius: 14,
    flexDirection: "row",
    gap: 10,
    marginHorizontal: 8,
    paddingHorizontal: 12,
    paddingVertical: 16,
  },
  rowBody: { alignItems: "flex-start", flex: 1, flexDirection: "row", gap: 14 },
  rowText: { flex: 1, gap: 2, minWidth: 0 },
  searchAvatar: { height: 40, width: 40 },
  searchRow: { minHeight: 94 },
  sender: { fontSize: 15, lineHeight: 20 },
  subject: { fontSize: 14, lineHeight: 19 },
  swipeAction: {
    alignItems: "center",
    flex: 1,
    gap: 4,
    justifyContent: "center",
    width: revealWidth,
  },
  swipeLabel: { fontSize: 12, fontWeight: "600", lineHeight: 16 },
  swipeViewport: { borderRadius: 14, overflow: "hidden" },
  unread: { fontWeight: "600" },
});
