import type { ListMessagesPageResult } from "@quieter/mail/messages";
import { formatMessageListDate, parseSender } from "@quieter/mail/thread-list";
import type { RouterOutputs } from "@quieter/orpc-client";
import { Text, Icon, useColors } from "@quieter/ui-native";
import type { InfiniteData } from "@tanstack/react-query";
import { Pressable, StyleSheet, View } from "react-native";

import type { MobileClient } from "./data";
import { ProfileAvatar } from "./profile-avatar";

type SavedMessage = RouterOutputs["chat"]["get"]["messages"][number];
type Reply = NonNullable<RouterOutputs["chat"]["reply"]["reply"]>;

export type AssistantMessage = Pick<
  SavedMessage | Reply,
  "id" | "parts" | "role"
>;

export const messageText = (message: AssistantMessage | undefined) =>
  message?.parts
    .flatMap((part) =>
      part.type === "text" && "text" in part && typeof part.text === "string"
        ? [part.text.trim()]
        : []
    )
    .filter(Boolean)
    .join("\n\n") ?? "";

export const messageSuggestions = (message: AssistantMessage | undefined) => {
  const part = message?.parts.findLast(
    (item) =>
      item.type === "tool-suggest_replies" &&
      "state" in item &&
      item.state === "output-available"
  );
  if (!part || !("output" in part)) {
    return [];
  }
  const { output } = part;
  if (
    typeof output !== "object" ||
    output === null ||
    !("status" in output) ||
    output.status !== "success" ||
    !("suggestions" in output) ||
    !Array.isArray(output.suggestions)
  ) {
    return [];
  }
  const seen = new Set<string>();
  const suggestions: unknown[] = output.suggestions;
  return suggestions.slice(0, 3).flatMap((item) => {
    if (
      typeof item !== "object" ||
      item === null ||
      !("label" in item) ||
      typeof item.label !== "string" ||
      !("text" in item) ||
      typeof item.text !== "string"
    ) {
      return [];
    }
    const label = item.label.trim();
    const text = item.text.trim();
    if (
      !label ||
      !text ||
      label.length > 40 ||
      text.length > 300 ||
      seen.has(text)
    ) {
      return [];
    }
    seen.add(text);
    return [{ label, text }];
  });
};

const mailReferenceLink =
  /\[(?<label>[^\]\n]+)\]\(\/mail-reference\?(?<query>[^\s)#]+)\)/gu;
const mailIdentifier = /^[\w-]{1,256}$/u;

const formatReply = (text: string) => {
  const sources = new Map<
    string,
    { from: string; threadId: string | null; title: string }
  >();
  const body = text
    .replaceAll(mailReferenceLink, (_, label: string, query: string) => {
      const params = new URLSearchParams(query);
      const keys = [...params.keys()];
      const messageId = params.get("messageId");
      const threadId = params.get("threadId");
      const title = params.get("subject")?.trim() || label;
      const from = params.get("from")?.trim() ?? "";
      if (
        !messageId ||
        !mailIdentifier.test(messageId) ||
        (threadId !== null && !mailIdentifier.test(threadId)) ||
        new Set(keys).size !== keys.length ||
        keys.some(
          (key) => !["from", "messageId", "subject", "threadId"].includes(key)
        ) ||
        title.length > 1000 ||
        from.length > 320
      ) {
        return label;
      }
      sources.set(messageId, { from, threadId, title });
      return "";
    })
    .replaceAll(/^[\t ]*[-*][\t ]*$/gmu, "")
    .replaceAll(/\n{3,}/gu, "\n\n")
    .trim();
  return { body, sources };
};

export const Message = ({
  client,
  mailboxId,
  message,
  openMessage,
}: {
  client: MobileClient;
  mailboxId: string;
  message: AssistantMessage;
  openMessage?: (threadId: string, messageId: string) => void;
}) => {
  const colors = useColors();
  const cache = client.queryClient;
  const text = messageText(message);
  if (message.role === "system") {
    return null;
  }
  if (message.role === "user") {
    return text ? (
      <View style={[styles.bubble, { backgroundColor: colors.control }]}>
        <Text selectable style={[styles.question, { color: colors.text }]}>
          {text}
        </Text>
      </View>
    ) : null;
  }
  const { body, sources } = formatReply(text);
  const cachedMessages =
    sources.size > 0
      ? cache
          .getQueriesData<InfiniteData<ListMessagesPageResult>>({
            queryKey: ["mail", mailboxId, "list"],
          })
          .flatMap(([, data]) => data?.pages ?? [])
          .flatMap((page) => page.messages)
      : [];
  const mailReads = message.parts.filter(
    (part) =>
      ["tool-read_gmail_thread", "tool-read_mail_thread"].includes(part.type) &&
      "state" in part &&
      part.state === "output-available"
  ).length;
  const searchedMail = message.parts.some(
    (part) =>
      [
        "tool-search_mail",
        "tool-search_gmail_mail",
        "tool-search_semantic_mail",
      ].includes(part.type) &&
      "state" in part &&
      part.state === "output-available"
  );
  const approval = message.parts.some(
    (part) => "state" in part && part.state === "approval-requested"
  );
  const interrupted = message.parts.some(
    (part) => part.type === "data-chat-interruption"
  );
  const activity = [
    searchedMail ? "Searched mail" : "",
    mailReads === 1 ? "Read 1 conversation" : "",
    mailReads > 1 ? `Read ${mailReads} conversations` : "",
  ]
    .filter(Boolean)
    .join(", ");
  if (!body && !sources.size && !activity && !approval && !interrupted) {
    return null;
  }
  return (
    <View style={styles.reply}>
      {activity ? (
        <View style={styles.activity}>
          <Icon color={colors.muted} name="Check" size={16} />
          <Text style={[styles.metadata, { color: colors.muted }]}>
            {activity}
          </Text>
        </View>
      ) : null}
      {body ? (
        <Text selectable style={[styles.body, { color: colors.text }]}>
          {body.split(/(?<bold>\*\*[^*\n]+\*\*)/u).map((chunk, index) =>
            chunk.startsWith("**") && chunk.endsWith("**") ? (
              // oxlint-disable-next-line react/no-array-index-key -- Immutable text spans can repeat the same word.
              <Text key={`${index}-${chunk}`} style={styles.strong}>
                {chunk.slice(2, -2)}
              </Text>
            ) : (
              chunk
            )
          )}
        </Text>
      ) : null}
      {[...sources].map(([id, source]) => {
        const row = cachedMessages.find((item) => item.id === id);
        const threadId = row?.threadId ?? source.threadId;
        const thread = threadId
          ? cache.getQueryData<RouterOutputs["mail"]["getThread"]>([
              "mail",
              mailboxId,
              "thread",
              threadId,
            ])
          : undefined;
        const mail = thread?.messages.find((item) => item.id === id) ?? row;
        const sender = parseSender(mail?.from ?? source.from);
        const senderName = sender.name || sender.email || sender.display;
        const title = mail?.subject?.trim() || source.title;
        const canOpen = threadId !== null && openMessage !== undefined;
        return (
          <Pressable
            accessibilityRole={canOpen ? "button" : undefined}
            accessibilityLabel={
              canOpen ? `Open conversation, ${title}, ${senderName}` : undefined
            }
            disabled={!canOpen}
            key={id}
            onPress={
              canOpen
                ? () => {
                    openMessage(threadId, id);
                  }
                : undefined
            }
            style={({ pressed }) => [
              styles.source,
              pressed && { backgroundColor: colors.active },
            ]}
          >
            {senderName ? (
              <ProfileAvatar
                client={client}
                label={senderName}
                mailboxId={mailboxId}
                muted={false}
                pictureId={mail?.senderAvatarUrls?.pictureId}
              />
            ) : (
              <Icon name="Mail" color={colors.muted} size={17} />
            )}
            <View style={styles.sourceLabel}>
              {senderName ? (
                <Text
                  numberOfLines={1}
                  style={[styles.sender, { color: colors.text }]}
                >
                  {senderName}
                </Text>
              ) : null}
              <Text
                numberOfLines={2}
                style={[styles.sourceTitle, { color: colors.text }]}
              >
                {title}
              </Text>
            </View>
            {mail && (
              <Text style={[styles.metadata, { color: colors.muted }]}>
                {formatMessageListDate(mail)}
              </Text>
            )}
            {canOpen ? (
              <Icon color={colors.muted} name="ChevronRight" size={15} />
            ) : null}
          </Pressable>
        );
      })}
      {approval ? (
        <Text
          style={[
            styles.notice,
            { backgroundColor: colors.section, color: colors.text },
          ]}
        >
          Open this conversation on the web to review and approve the proposed
          change.
        </Text>
      ) : null}
      {interrupted ? (
        <Text style={{ color: colors.muted }}>The reply was interrupted.</Text>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  activity: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    minHeight: 36,
  },
  body: { fontSize: 16, lineHeight: 25 },
  bubble: {
    alignSelf: "flex-end",
    borderRadius: 14,
    maxWidth: "90%",
    paddingHorizontal: 15,
    paddingVertical: 12,
  },
  metadata: { fontSize: 13, lineHeight: 18 },
  notice: { borderRadius: 12, fontSize: 14, lineHeight: 20, padding: 16 },
  question: { fontSize: 15, lineHeight: 21 },
  reply: { gap: 14 },
  sender: { fontSize: 15, fontWeight: "500", lineHeight: 21 },
  source: {
    alignItems: "center",
    borderRadius: 10,
    flexDirection: "row",
    gap: 14,
    minHeight: 64,
    paddingVertical: 8,
  },
  sourceLabel: { flex: 1, gap: 3 },
  sourceTitle: { fontSize: 14, lineHeight: 19 },
  strong: { fontWeight: "600" },
});
