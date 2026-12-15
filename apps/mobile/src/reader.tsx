import {
  getMailAddressKey,
  splitMailAddressList,
} from "@quieter/mail/compose/schema";
import { getHistoryCorrespondents } from "@quieter/mail/correspondent-history";
import type {
  MailboxCapabilities,
  MailCommand,
} from "@quieter/mail/data-plane";
import {
  describeMailAttachments,
  getConversationPlacementCategory,
  isInboxPlacementMessage,
  getMessageSortTimestamp,
  isIncomingInboxMessage,
  isIncomingConversationMessage,
  isMessageUnread,
  getMailConversationFolder,
} from "@quieter/mail/messages";
import type {
  MailConversationFolder,
  MessageListItem,
} from "@quieter/mail/messages";
import type { MailboxProvider } from "@quieter/mail/search";
import type { MailSnoozeCommand } from "@quieter/mail/snooze";
import { isMailSnoozeLiveStatus } from "@quieter/mail/snooze";
import {
  formatMessageListDate,
  getThreadLabelIds,
  parseSender,
} from "@quieter/mail/thread-list";
import {
  Text,
  Action,
  FloatingBar,
  Icon,
  IconButton,
  useColors,
} from "@quieter/ui-native";
import type { IconName } from "@quieter/ui-native";
import { useMutation, useQuery } from "@tanstack/react-query";
import { randomUUID } from "expo-crypto";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { ComposeAction, ComposeTarget } from "./compose-model";
import { getReplyEnvelope } from "./compose-model";
import type { MobileClient } from "./data";
import { MailLabel } from "./mail-label";
import type { SearchState } from "./mail-search";
import { ProfileAvatar } from "./profile-avatar";
import { AttachmentRow } from "./reader-attachment";
import { readBodyText } from "./reader-content";
import { ReaderDetails } from "./reader-details";
import { mailErrorMessage } from "./reader-error";
import { ReaderHistory } from "./reader-history";
import { ReaderMenu } from "./reader-menu";
import type { ReaderMenuItem } from "./reader-menu";
import { ReaderLabels, ReaderReminder, ReaderSnooze } from "./reader-tools";
import { ReaderUnsubscribe } from "./reader-unsubscribe";
import { SheetFlow } from "./schedule-controls";

type ReaderProps = {
  backLabel: string;
  showMailbox?: boolean;
  provider: MailboxProvider;
  capabilities: MailboxCapabilities;
  client: MobileClient;
  folder?: MailConversationFolder;
  linkedMessageId?: string;
  mailboxAddress: string;
  mailboxId: string;
  navigation?: {
    label: string;
    onNext?: () => void;
    onPrevious?: () => void;
  };
  onBack: () => void;
  onOpenThread: (threadId: string, messageId?: string) => void;
  onCompose: (target: ComposeTarget) => void;
  onFiles: (filename?: string) => void;
  onSearch: (query: SearchState) => void;
  senderDomain?: string | null;
  threadId: string;
};

type ReaderOperation =
  | { kind: "mail"; command: MailCommand; leave?: boolean }
  | { kind: "snooze"; command: MailSnoozeCommand; leave?: boolean };

const actionNames = {
  forward: "Forward",
  reply: "Reply",
  "reply-all": "Reply all",
} satisfies Record<ComposeAction, string>;

const actionIcons = {
  forward: "Forward",
  reply: "Reply",
  "reply-all": "ReplyAll",
} satisfies Record<ComposeAction, IconName>;

const nativeActionIcons: Record<ComposeAction, ReaderMenuItem["nativeIcon"]> = {
  forward: "arrowshape.turn.up.right",
  reply: "arrowshape.turn.up.left",
  "reply-all": "arrowshape.turn.up.left.2",
};

const latestFirst = (left: MessageListItem, right: MessageListItem) => {
  const difference =
    getMessageSortTimestamp(right) - getMessageSortTimestamp(left);
  if (difference !== 0 || left.id === right.id) {
    return difference;
  }
  return right.id > left.id ? 1 : -1;
};

const ReaderMessage = ({
  client,
  mailboxAddress,
  mailboxId,
  message,
  onReply,
  provider,
  earlier = false,
  linked = false,
}: {
  client: MobileClient;
  mailboxAddress: string;
  mailboxId: string;
  message: MessageListItem;
  provider: MailboxProvider;
  earlier?: boolean;
  linked?: boolean;
  onReply?: () => void;
}) => {
  const colors = useColors();
  const sender = parseSender(message.from);
  const title =
    sender.name || sender.email || sender.display || "Unknown sender";
  const date = formatMessageListDate(message);
  const recipients = splitMailAddressList(message.to).map((recipient) => {
    const { display, email, name } = parseSender(recipient);
    return getMailAddressKey(recipient) === getMailAddressKey(mailboxAddress)
      ? "me"
      : name || email || display;
  });
  const detail = recipients.length > 0 ? `To ${recipients.join(", ")}` : "";
  const [expanded, setExpanded] = useState(linked);
  const [showDetails, setShowDetails] = useState(false);
  const [linkError, setLinkError] = useState("");
  if (earlier && !expanded) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Expand message from ${title}, ${date}`}
        accessibilityState={{ expanded: false }}
        onPress={() => {
          setExpanded(true);
        }}
        style={({ pressed }) => [styles.summaryRow, pressed && styles.dim]}
      >
        <ProfileAvatar
          client={client}
          mailboxId={mailboxId}
          label={title}
          muted={false}
          size={24}
          pictureId={message.senderAvatarUrls?.pictureId}
        />
        <Text
          numberOfLines={1}
          style={[styles.caption, styles.previewSender, { color: colors.text }]}
        >
          {title}
        </Text>
        <Text
          numberOfLines={1}
          style={[styles.caption, styles.fill, { color: colors.muted }]}
        >
          {message.snippet}
        </Text>
        <Text numberOfLines={1} style={[styles.stamp, { color: colors.muted }]}>
          {date}
        </Text>
      </Pressable>
    );
  }
  const body = readBodyText(message);
  const followLink = async (url: string) => {
    try {
      await Linking.openURL(url);
    } catch {
      setLinkError("Could not open this link.");
    }
  };
  return (
    <View style={styles.message}>
      <View style={styles.senderHeader}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Message details from ${title}, ${detail}, ${date}`}
          accessibilityState={{ expanded: showDetails }}
          onPress={() => {
            setShowDetails(true);
          }}
          style={[styles.sender, styles.fill]}
        >
          <ProfileAvatar
            client={client}
            mailboxId={mailboxId}
            label={title}
            muted={false}
            pictureId={message.senderAvatarUrls?.pictureId}
          />
          <View style={styles.fill}>
            <Text
              numberOfLines={1}
              style={[styles.senderName, { color: colors.text }]}
            >
              {title}
            </Text>
            {detail ? (
              <Text
                numberOfLines={1}
                style={[styles.caption, { color: colors.muted }]}
              >
                {detail}
              </Text>
            ) : null}
            {earlier && (
              <Text style={[styles.caption, { color: colors.muted }]}>
                {date}
              </Text>
            )}
          </View>
          {!earlier && (
            <Text
              numberOfLines={1}
              style={[styles.stamp, { color: colors.muted }]}
            >
              {date}
            </Text>
          )}
        </Pressable>
        {onReply ? (
          <IconButton
            name="Reply"
            color={colors.muted}
            label={`Reply to ${title}`}
            onPress={onReply}
          />
        ) : null}
        {earlier ? (
          <IconButton
            name="ChevronUp"
            color={colors.muted}
            label="Collapse message"
            onPress={() => {
              setExpanded(false);
            }}
          />
        ) : null}
      </View>
      {showDetails && (
        <ReaderDetails
          client={client}
          mailboxId={mailboxId}
          message={message}
          provider={provider}
          close={() => {
            setShowDetails(false);
          }}
        />
      )}
      {body ? (
        <Text selectable style={[styles.messageBody, { color: colors.text }]}>
          {body
            .split(/(?<url>https?:\/\/[^\s<>"\]]+)/giu)
            .map((part, index) => {
              if (index % 2 === 0) {
                return part;
              }
              const url = part.replace(/[.,!?;:)]+$/u, "");
              return (
                // oxlint-disable-next-line react/no-array-index-key -- A message body is immutable and the same link may appear more than once.
                <Text key={url + index}>
                  <Text
                    accessibilityRole="link"
                    onPress={() => {
                      setLinkError("");
                      void followLink(url);
                    }}
                    style={{
                      color: colors.primary,
                      textDecorationLine: "underline",
                    }}
                  >
                    {url}
                  </Text>
                  {part.slice(url.length)}
                </Text>
              );
            })}
        </Text>
      ) : null}
      {linkError ? (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>
          {linkError}
        </Text>
      ) : null}
      {describeMailAttachments(message.attachments ?? []).map(
        ({ attachment, invitation, title: attachmentTitle }) => (
          <AttachmentRow
            attachment={attachment}
            invitationTitle={invitation ? attachmentTitle : undefined}
            client={client}
            key={attachment.attachmentId}
            mailboxId={mailboxId}
            message={message}
          />
        )
      )}
      {provider === "gmail" && (
        <ReaderUnsubscribe
          client={client}
          mailboxId={mailboxId}
          message={message}
        />
      )}
    </View>
  );
};

export const ConversationReader = (props: ReaderProps) => (
  <Conversation
    key={`${props.mailboxId}:${props.threadId}:${props.folder ?? "linked"}:${props.linkedMessageId ?? ""}`}
    {...props}
  />
);

const Conversation = ({
  backLabel,
  showMailbox = false,
  provider,
  capabilities,
  client,
  folder: explicitFolder,
  linkedMessageId,
  mailboxAddress,
  mailboxId,
  navigation,
  onBack,
  onOpenThread,
  onCompose,
  onFiles,
  onSearch,
  senderDomain,
  threadId,
}: ReaderProps) => {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [tool, setTool] = useState<
    "history" | "labels" | "snooze" | { messageId: string; subject: string }
  >();
  const [showAllEarlier, setShowAllEarlier] = useState(false);
  const [error, setError] = useState("");
  const hasMarkedRead = useRef(false);
  const { canSend, canMarkRead, canSetPlacement } = capabilities;
  const thread = useQuery({
    queryFn: async ({ signal }) =>
      await client.rpc.mail.getThread({ mailboxId, threadId }, { signal }),
    queryKey: ["mail", mailboxId, "thread", threadId],
  });
  const ordered = (thread.data?.messages ?? [])
    .filter((message) => getMailConversationFolder(message) !== undefined)
    .toSorted(latestFirst);
  const anchor =
    ordered.find((message) => message.id === linkedMessageId) ??
    ordered.find(
      (message) => getMailConversationFolder(message) === "active"
    ) ??
    ordered.at(0);
  const folder =
    explicitFolder ?? (anchor && getMailConversationFolder(anchor)) ?? "active";
  const messages = ordered.filter(
    (message) => getMailConversationFolder(message) === folder
  );
  const latest = messages.at(0);
  const failed = thread.isError || thread.isPaused;
  const waiting = !failed && thread.isPending;
  const earlier = messages.slice(1).toReversed();
  const hidden = earlier
    .slice(0, -2)
    .filter((message) => message.id !== linkedMessageId);
  const participants = new Set(
    messages.flatMap((message) =>
      [message.from, message.to, message.cc]
        .flatMap(splitMailAddressList)
        .map(getMailAddressKey)
        .filter(Boolean)
    )
  );
  const threadLabelIds = getThreadLabelIds(messages);
  const labels = useQuery(
    client.orpc.mail.listLabels.queryOptions({
      enabled: provider !== "api" && threadLabelIds.length > 0,
      input: { mailboxId },
      staleTime: 60_000,
    })
  );
  const visibleLabels =
    labels.data?.filter(
      (label) =>
        label.visible &&
        label.type === "user" &&
        threadLabelIds.includes(label.id)
    ) ?? [];
  const incoming = messages.filter(isIncomingConversationMessage);
  const unread = messages.some(isMessageUnread);
  const important = messages.some(
    (message) =>
      message.isImportant === true || message.threadIsImportant === true
  );
  const placement = getConversationPlacementCategory(
    incoming.length > 0,
    threadLabelIds
  );
  const done = placement === "done";
  const snoozeState = thread.data?.snooze;
  const snoozed =
    snoozeState !== null &&
    snoozeState !== undefined &&
    isMailSnoozeLiveStatus(snoozeState.status);
  const action = useMutation({
    mutationFn: async (operation: ReaderOperation) => {
      const requestId = randomUUID();
      if (operation.kind === "snooze") {
        const response = await client.rpc.mail.applySnooze({
          command: operation.command,
          mailboxId,
          requestId,
          targets: [
            {
              expectedVersion: snoozed ? snoozeState.version : null,
              messageIds:
                operation.command.kind === "snooze"
                  ? incoming.map((message) => message.id)
                  : [],
              threadId,
            },
          ],
        });
        return response.targets[0];
      }
      const { command } = operation;
      const conversationTarget =
        command.kind === "set-read" || command.kind === "move";
      const response = await client.rpc.mail.applyChanges({
        command,
        mailboxId,
        requestId,
        targets: [
          {
            conversationFolder: conversationTarget ? folder : undefined,
            messageIds: conversationTarget
              ? []
              : messages
                  .filter(
                    (message) =>
                      isIncomingConversationMessage(message) ||
                      (command.kind === "set-placement" &&
                        command.placement === "done" &&
                        isInboxPlacementMessage(message))
                  )
                  .map((message) => message.id),
            threadId,
          },
        ],
      });
      return response.targets[0];
    },
    mutationKey: ["mail", mailboxId, "update", threadId],
    onError: (cause) => {
      setError(mailErrorMessage(cause));
    },
    onMutate: () => {
      setError("");
    },
    onSuccess: (result) => {
      void client.queryClient.invalidateQueries({
        queryKey: ["mail", mailboxId],
      });
      if (result?.status !== "applied") {
        setError(
          result?.message ||
            "Could not update this conversation. Please try again."
        );
      }
    },
  });
  const { mutate: apply } = action;
  const mutate = (operation: ReaderOperation) => {
    apply(operation, {
      onSuccess: (result) => {
        if (result?.status !== "applied" || operation.leave !== true) {
          return;
        }
        onBack();
      },
    });
  };
  useEffect(() => {
    if (canMarkRead && unread && !hasMarkedRead.current) {
      hasMarkedRead.current = true;
      apply({ command: { kind: "set-read", read: true }, kind: "mail" });
    }
  }, [canMarkRead, apply, unread]);

  const openCompose = (kind: ComposeAction, message: MessageListItem) => {
    const draftId = (thread.data?.messages ?? [])
      .toSorted(latestFirst)
      .find(
        (candidate) =>
          Boolean(candidate.draftId) &&
          candidate.draftAnchor?.seededBy === kind &&
          candidate.draftAnchor.sourceMessageId === message.id &&
          candidate.draftAnchor.sourceThreadId === threadId
      )?.draftId;
    onCompose(draftId ? { draftId, kind: "draft" } : { kind, message });
  };
  const replyEnvelope =
    latest && getReplyEnvelope(latest, mailboxAddress, senderDomain);
  const replyAction =
    (replyEnvelope?.cc.length ?? 0) > 0 ? "reply-all" : "reply";
  const replyDetails = (kind: ComposeAction): string | undefined => {
    if (!replyEnvelope || kind === "forward") {
      return undefined;
    }
    const addresses =
      kind === "reply"
        ? replyEnvelope.to
        : [...replyEnvelope.to, ...replyEnvelope.cc];
    return addresses
      .map((address) => {
        const sender = parseSender(address);
        return sender.name || sender.email || sender.display;
      })
      .join(", ");
  };
  const composeMenu: ReaderMenuItem[] =
    latest && canSend
      ? (["reply", "reply-all", "forward"] as const).map((kind) => ({
          detail: replyDetails(kind),
          icon: actionIcons[kind],
          label: actionNames[kind],
          nativeIcon: nativeActionIcons[kind],
          onPress: () => {
            openCompose(kind, latest);
          },
        }))
      : [];
  const tools: ReaderMenuItem[] = [];
  const contacts =
    provider === "api"
      ? []
      : getHistoryCorrespondents(messages).filter(
          (person) => person.email !== mailboxAddress.trim().toLowerCase()
        );
  if (contacts.length > 0) {
    tools.push({
      icon: "UserRound",
      label: "Contact history",
      nativeIcon: "person",
      onPress: () => {
        setTool("history");
      },
    });
  }
  if (latest && provider !== "api") {
    const sender = parseSender(latest.from);
    if (sender.email) {
      const address = sender.email;
      tools.push({
        icon: "UserRound",
        label: `More from ${sender.name || address}`,
        nativeIcon: "person",
        onPress: () => {
          onSearch({
            filters: [{ type: "from", value: address }],
            folder: "all",
            text: "",
          });
        },
      });
    }
    if (canSetPlacement) {
      tools.push({
        icon: "Tags",
        label: "Edit labels",
        nativeIcon: "tag",
        onPress: () => {
          setTool("labels");
        },
      });
    }
    tools.push({
      icon: "Bell",
      label: "Remind me",
      nativeIcon: "bell",
      onPress: () => {
        setTool({
          messageId: latest.id,
          subject: thread.data?.subject || latest.subject || "",
        });
      },
    });
    const files = messages.flatMap((message) => message.attachments ?? []);
    if (folder === "active" && files.length > 0) {
      tools.push({
        icon: "FileText",
        label: "Open in Files",
        nativeIcon: "doc.text",
        onPress: () => {
          onFiles(files.length === 1 ? files[0].fileName : undefined);
        },
      });
    }
  }
  tools.push({
    icon: "Search",
    label: "Search mail",
    nativeIcon: "magnifyingglass",
    onPress: () => {
      onSearch({
        filters: [],
        folder: provider === "api" ? "sent" : "all",
        text: "",
      });
    },
  });
  const threadMenu: ReaderMenuItem[] = [
    ...(canMarkRead
      ? [
          {
            icon: "Mail" as const,
            label: "Mark as unread",
            nativeIcon: "envelope" as const,
            onPress: () => {
              mutate({
                command: { kind: "set-read", read: false },
                kind: "mail",
                leave: true,
              });
            },
          },
        ]
      : []),
    ...(capabilities.canSetImportance
      ? [
          {
            icon: "Star" as const,
            label: important ? "Remove importance" : "Mark as important",
            nativeIcon: "star" as const,
            onPress: () => {
              mutate({
                command: { important: !important, kind: "set-importance" },
                kind: "mail",
              });
            },
          },
        ]
      : []),
    ...(folder !== "active" && capabilities.canMoveToInbox
      ? [
          {
            icon: "Inbox" as const,
            label: "Move to Inbox",
            nativeIcon: "tray" as const,
            onPress: () => {
              mutate({
                command: { destination: "inbox", kind: "move" },
                kind: "mail",
                leave: true,
              });
            },
          },
        ]
      : []),
  ];
  const moveMenu: ReaderMenuItem[] = [];
  if (
    folder === "active" &&
    capabilities.canMoveToSpam &&
    incoming.some(isIncomingInboxMessage)
  ) {
    moveMenu.push({
      destructive: true,
      icon: "ShieldBan",
      label: "Mark as Spam",
      nativeIcon: "exclamationmark.shield",
      onPress: () => {
        mutate({
          command: { destination: "spam", kind: "move" },
          kind: "mail",
          leave: true,
        });
      },
    });
  }
  if (folder !== "trash" && capabilities.canMoveToTrash) {
    moveMenu.push({
      destructive: true,
      icon: "Trash2",
      label: "Move to trash",
      nativeIcon: "trash",
      onPress: () => {
        mutate({
          command: { destination: "trash", kind: "move" },
          kind: "mail",
          leave: true,
        });
      },
    });
  }
  const snoozeUntil = (date: Date) => {
    mutate({
      command: {
        kind: snoozed ? "reschedule" : "snooze",
        returnAt: date.toISOString(),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
      },
      kind: "snooze",
      leave: true,
    });
  };
  const snoozeMenu: ReaderMenuItem[] = [
    ...[
      { days: 1, label: "Tomorrow morning" },
      { days: 7, label: "Next week" },
    ].map(({ days, label }) => ({
      icon: "Clock" as const,
      label,
      nativeIcon: "clock" as const,
      onPress: () => {
        const date = new Date();
        date.setDate(date.getDate() + days);
        date.setHours(9, 0, 0, 0);
        snoozeUntil(date);
      },
    })),
    {
      icon: "CalendarDays",
      label: "Choose date and time",
      nativeIcon: "calendar",
      onPress: () => {
        setTool("snooze");
      },
    },
    ...(snoozed
      ? [
          {
            icon: "Inbox" as const,
            label: "Return to Inbox",
            nativeIcon: "tray" as const,
            onPress: () => {
              mutate({
                command: { kind: "return-now" },
                kind: "snooze",
                leave: true,
              });
            },
          },
        ]
      : []),
  ];
  const closeTool = () => {
    setTool(undefined);
  };
  const canPlace =
    canSetPlacement && folder === "active" && placement !== "sent";
  const canSnooze =
    canPlace &&
    incoming.length > 0 &&
    (snoozed ||
      incoming.some((message) => message.labelIds?.includes("INBOX") === true));
  const showBar = latest !== undefined;
  const subject = thread.data?.subject || latest?.subject || "(No subject)";

  return (
    <View
      style={[
        styles.screen,
        { backgroundColor: colors.background, paddingTop: insets.top },
      ]}
    >
      <View style={styles.top}>
        <Pressable
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel={`Back to ${backLabel}`}
          style={({ pressed }) => [styles.back, pressed && { opacity: 0.6 }]}
        >
          <Icon name="ChevronLeft" />
          <Text
            numberOfLines={1}
            style={[styles.navTitle, { color: colors.muted }]}
          >
            {backLabel}
          </Text>
        </Pressable>
        {navigation ? (
          <>
            <Text style={[styles.caption, { color: colors.muted }]}>
              {navigation.label}
            </Text>
            <IconButton
              disabled={navigation.onPrevious === undefined}
              label="Previous conversation"
              name="ChevronUp"
              onPress={() => navigation.onPrevious?.()}
            />
            <IconButton
              disabled={navigation.onNext === undefined}
              label="Next conversation"
              name="ChevronDown"
              onPress={() => navigation.onNext?.()}
            />
          </>
        ) : null}
      </View>
      {waiting ? (
        <View style={styles.empty}>
          <ActivityIndicator
            accessibilityLabel="Loading conversation"
            color={colors.muted}
          />
        </View>
      ) : null}
      {latest ? (
        <ScrollView
          contentContainerStyle={[
            styles.content,
            { paddingBottom: insets.bottom + 96 },
          ]}
        >
          <View style={styles.subjectSection}>
            <Text
              accessibilityRole="header"
              selectable
              style={[styles.subject, { color: colors.text }]}
            >
              {subject}
            </Text>
            {showMailbox && (
              <Text
                style={[styles.caption, { color: colors.muted }]}
                selectable
              >
                {mailboxAddress}
              </Text>
            )}
            {earlier.length > 0 || visibleLabels.length > 0 || important ? (
              <View style={styles.metadata}>
                {important && (
                  <Icon name="Star" size={14} color={colors.star} filled />
                )}
                {visibleLabels.map((label) => (
                  <Pressable
                    key={label.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Search ${label.name}`}
                    hitSlop={8}
                    style={styles.label}
                    onPress={() => {
                      onSearch({
                        filters: [{ type: "label", value: label.name }],
                        folder: "all",
                        text: "",
                      });
                    }}
                  >
                    <MailLabel name={label.name} color={label.color} />
                  </Pressable>
                ))}
                {earlier.length > 0 && (
                  <Text style={[styles.caption, { color: colors.muted }]}>
                    {messages.length} messages
                  </Text>
                )}
                {earlier.length > 0 && participants.size > 0 && (
                  <Text style={[styles.caption, { color: colors.muted }]}>
                    {participants.size}{" "}
                    {participants.size === 1 ? "person" : "people"}
                  </Text>
                )}
              </View>
            ) : null}
          </View>
          {earlier.length > 0 && (
            <View>
              {hidden.length > 0 && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: showAllEarlier }}
                  onPress={() => {
                    setShowAllEarlier(!showAllEarlier);
                  }}
                  style={styles.earlier}
                >
                  <Text style={[styles.caption, { color: colors.muted }]}>
                    {showAllEarlier
                      ? "Show fewer messages"
                      : `Show ${hidden.length} older ${hidden.length === 1 ? "message" : "messages"}`}
                  </Text>
                  <Icon
                    color={colors.muted}
                    name={showAllEarlier ? "ChevronUp" : "ChevronDown"}
                    size={14}
                  />
                </Pressable>
              )}
              {(showAllEarlier
                ? earlier
                : earlier.filter(
                    (message, index) =>
                      index >= earlier.length - 2 ||
                      message.id === linkedMessageId
                  )
              ).map((message) => (
                <ReaderMessage
                  earlier
                  linked={message.id === linkedMessageId}
                  provider={provider}
                  key={message.id}
                  client={client}
                  mailboxAddress={mailboxAddress}
                  mailboxId={mailboxId}
                  message={message}
                  onReply={
                    canSend
                      ? () => {
                          openCompose("reply", message);
                        }
                      : undefined
                  }
                />
              ))}
            </View>
          )}
          <ReaderMessage
            client={client}
            key={latest.id}
            provider={provider}
            mailboxAddress={mailboxAddress}
            mailboxId={mailboxId}
            message={latest}
            onReply={
              canSend
                ? () => {
                    openCompose("reply", latest);
                  }
                : undefined
            }
          />
        </ScrollView>
      ) : null}
      {!waiting && !latest ? (
        <View style={styles.empty}>
          <Text style={{ color: colors.text, textAlign: "center" }}>
            {failed
              ? mailErrorMessage(
                  thread.error,
                  "Could not open this conversation. Please try again."
                )
              : "This conversation has no messages in this folder."}
          </Text>
          <Action
            label={failed ? "Try again" : "Go back"}
            onPress={
              failed
                ? () => {
                    void thread.refetch();
                  }
                : onBack
            }
          />
        </View>
      ) : null}
      {error ? (
        <View
          style={[
            styles.error,
            {
              backgroundColor: colors.section,
              bottom: insets.bottom + (showBar ? 88 : 12),
            },
          ]}
        >
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.fill, { color: colors.danger }]}
          >
            {error}
          </Text>
          <IconButton
            color={colors.muted}
            label="Dismiss error"
            name="X"
            onPress={() => {
              setError("");
            }}
          />
        </View>
      ) : null}
      {tool === "history" && latest && (
        <ReaderHistory
          client={client}
          mailboxId={mailboxId}
          threadId={threadId}
          messages={messages}
          contacts={contacts}
          close={closeTool}
          onOpenThread={onOpenThread}
        />
      )}
      {tool === "labels" && (
        <ReaderLabels
          client={client}
          mailboxId={mailboxId}
          threadId={threadId}
          labelIds={threadLabelIds}
          close={closeTool}
        />
      )}
      {tool === "snooze" && (
        <ReaderSnooze close={closeTool} onConfirm={snoozeUntil} />
      )}
      {typeof tool === "object" && latest && (
        <SheetFlow>
          <ReaderReminder
            client={client}
            mailboxId={mailboxId}
            threadId={threadId}
            messageId={tool.messageId}
            subject={tool.subject}
            close={closeTool}
          />
        </SheetFlow>
      )}
      {showBar ? (
        <View style={[styles.bar, { bottom: insets.bottom + 12 }]}>
          <FloatingBar>
            {canSend ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  openCompose(replyAction, latest);
                }}
                style={({ pressed }) => [
                  styles.barLabel,
                  pressed && styles.dim,
                ]}
              >
                <Icon name={actionIcons[replyAction]} size={17} />
                <Text
                  numberOfLines={1}
                  style={[styles.barText, { color: colors.text }]}
                >
                  {actionNames[replyAction]}
                </Text>
              </Pressable>
            ) : null}
            {canSnooze ? (
              <ReaderMenu
                disabled={action.isPending}
                groups={[snoozeMenu]}
                label="Snooze"
                trigger="AlarmClock"
              />
            ) : null}
            <ReaderMenu
              disabled={action.isPending}
              groups={[tools, composeMenu, threadMenu, moveMenu]}
              label="More conversation actions"
              trigger="Ellipsis"
            />
            {canPlace ? (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: action.isPending }}
                disabled={action.isPending}
                onPress={() => {
                  mutate({
                    command: {
                      kind: "set-placement",
                      placement: done ? "inbox" : "done",
                    },
                    kind: "mail",
                    leave: true,
                  });
                }}
                style={({ pressed }) => [
                  styles.barLabel,
                  (pressed || action.isPending) && styles.dim,
                ]}
              >
                <Icon name={done ? "Inbox" : "CircleCheck"} size={17} />
                <Text
                  numberOfLines={1}
                  style={[styles.barText, { color: colors.text }]}
                >
                  {done ? "Inbox" : "Done"}
                </Text>
              </Pressable>
            ) : null}
          </FloatingBar>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  back: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: 16,
    minHeight: 48,
    paddingLeft: 15,
  },
  bar: { left: 20, position: "absolute", right: 20 },
  barLabel: {
    alignItems: "center",
    flex: 1.5,
    flexDirection: "row",
    gap: 7,
    justifyContent: "center",
    minHeight: 50,
    paddingHorizontal: 4,
  },
  barText: { flexShrink: 1, fontSize: 15, fontWeight: "500", lineHeight: 20 },
  caption: { fontSize: 13, lineHeight: 18 },
  content: { gap: 18, paddingHorizontal: 20, paddingTop: 14 },
  dim: { opacity: 0.45 },
  earlier: {
    alignItems: "center",
    alignSelf: "flex-start",
    flexDirection: "row",
    gap: 6,
    minHeight: 48,
  },
  empty: {
    alignItems: "center",
    flex: 1,
    gap: 16,
    justifyContent: "center",
    padding: 24,
  },
  error: {
    alignItems: "center",
    borderRadius: 12,
    flexDirection: "row",
    left: 20,
    paddingLeft: 12,
    position: "absolute",
    right: 20,
  },
  fill: { flex: 1, minWidth: 0 },
  label: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
    maxWidth: "100%",
  },
  message: { gap: 22 },
  messageBody: { fontSize: 16, lineHeight: 25 },
  metadata: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    rowGap: 4,
  },
  navTitle: { flexShrink: 1, fontSize: 14, lineHeight: 20 },
  previewSender: { maxWidth: "35%" },
  screen: { flex: 1 },
  sender: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    minHeight: 48,
  },
  senderHeader: {
    alignItems: "center",
    flexDirection: "row",
    marginRight: -10,
  },
  senderName: { fontSize: 15, fontWeight: "500", lineHeight: 20 },
  stamp: { fontSize: 12, lineHeight: 17, maxWidth: "40%" },
  subject: { fontSize: 22, fontWeight: "500", lineHeight: 28 },
  subjectSection: { gap: 12 },
  summaryRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    minHeight: 44,
  },
  top: {
    alignItems: "center",
    flexDirection: "row",
    minHeight: 56,
    paddingHorizontal: 4,
  },
});
