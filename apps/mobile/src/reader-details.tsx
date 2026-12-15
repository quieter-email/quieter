import { MAILBOX_LABELS } from "@quieter/mail/messages";
import type {
  MessageInspectorResult,
  MessageListItem,
} from "@quieter/mail/messages";
import type { MailboxProvider } from "@quieter/mail/search";
import { formatMessageDate } from "@quieter/mail/thread-list";
import { Action, Icon, Text, useColors } from "@quieter/ui-native";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";

import type { MobileClient } from "./data";
import { mailErrorMessage } from "./reader-error";
import { ReaderPanel } from "./reader-panel";
import { SettingsSearchField } from "./settings-components";

const formats = [
  { label: "Original message", value: "rawText" },
  { label: "Source record", value: "raw" },
  { label: "Message structure", value: "payload" },
] as const;
type Format = (typeof formats)[number]["value"];

const SourceText = ({
  inspector,
  format,
}: {
  inspector: MessageInspectorResult;
  format: Format;
}) => {
  const colors = useColors();
  const source = useMemo(
    () =>
      format === "payload"
        ? JSON.stringify(inspector.payload, null, 2)
        : (inspector[format] ?? ""),
    [inspector, format]
  );
  // Large sources can include entire base64 files. Bound native text layout to a screenful of chunks.
  const chunks = useMemo(
    () => source.match(/[\s\S]{1,4096}/gu) ?? [],
    [source]
  );
  const [visible, setVisible] = useState(1);
  return (
    <View>
      {chunks.slice(0, visible).map((text, index) => (
        <Text
          // oxlint-disable-next-line react/no-array-index-key -- Each slice has a fixed position in one immutable message.
          key={index}
          selectable
          style={[styles.small, { color: colors.text }]}
        >
          {text}
        </Text>
      ))}
      {chunks.length > visible && (
        <Action
          secondary
          label="Show more source"
          onPress={() => {
            setVisible(visible + 1);
          }}
        />
      )}
    </View>
  );
};

const Delivery = ({
  client,
  mailboxId,
  messageId,
}: {
  client: MobileClient;
  mailboxId: string;
  messageId: string;
}) => {
  const colors = useColors();
  const query = useQuery({
    meta: { clearOnAccessLoss: true },
    queryFn: async ({ signal }) =>
      await client.rpc.mail.getMessageDelivery(
        { mailboxId, messageId },
        { signal }
      ),
    queryKey: ["message-delivery", mailboxId, messageId],
    refetchInterval: ({ state }) => {
      const delivery = state.data;
      if (!delivery || state.dataUpdateCount + state.errorUpdateCount >= 12) {
        return false;
      }
      const unsettled =
        delivery.recipients.length === 0 ||
        delivery.recipients.some(({ status }) =>
          ["sent", "queued", "delayed"].includes(status)
        );
      return unsettled ? 5000 : false;
    },
  });
  const delivery = query.data;
  if (!delivery) {
    return query.isError || query.isPaused ? (
      <Action
        secondary
        label="Retry delivery details"
        onPress={() => void query.refetch()}
      />
    ) : null;
  }
  return (
    <View style={styles.group}>
      {delivery.deliveryTrackingAvailable && (
        <>
          <Text style={[styles.heading, { color: colors.text }]}>Delivery</Text>
          {delivery.recipients.length === 0 && (
            <Text style={{ color: colors.muted }}>Accepted for sending</Text>
          )}
          {delivery.recipients.map(({ recipient, status }) => (
            <Text key={recipient} selectable style={{ color: colors.text }}>
              {recipient}, {status === "sent" ? "sending" : status}
            </Text>
          ))}
          {delivery.events.map((event, index) => (
            <Text
              // oxlint-disable-next-line react/no-array-index-key -- Several events of the same kind can share a timestamp and recipient.
              key={index}
              selectable
              style={[styles.small, { color: colors.muted }]}
            >
              {[
                event.recipient,
                event.eventType === "opened"
                  ? "tracking image loaded"
                  : event.eventType,
                event.occurredAt.toLocaleString(),
                event.reason,
                event.providerStatus,
                event.diagnosticCode,
              ]
                .filter(Boolean)
                .join(", ")}
            </Text>
          ))}
        </>
      )}
      {delivery.openTracking !== null && (
        <>
          <Text style={[styles.heading, { color: colors.text }]}>
            Open tracking
          </Text>
          <Text style={{ color: colors.text }}>
            {delivery.openTracking.reportedLoadCount} tracking image{" "}
            {delivery.openTracking.reportedLoadCount === 1 ? "load" : "loads"}
            {delivery.openTracking.firstLoadedAt &&
              `\nFirst loaded ${delivery.openTracking.firstLoadedAt.toLocaleString()}`}
            {delivery.openTracking.lastLoadedAt &&
              `\nLast loaded ${delivery.openTracking.lastLoadedAt.toLocaleString()}`}
          </Text>
          <Text style={[styles.small, { color: colors.muted }]}>
            A mail app or privacy proxy can load the image even if the person
            hasn’t read your message.
          </Text>
        </>
      )}
    </View>
  );
};

export const ReaderDetails = ({
  client,
  close,
  mailboxId,
  message,
  provider,
}: {
  client: MobileClient;
  close: () => void;
  mailboxId: string;
  message: MessageListItem;
  provider: MailboxProvider;
}) => {
  const colors = useColors();
  const [tab, setTab] = useState<"overview" | "headers" | "source">("overview");
  const [filter, setFilter] = useState("");
  const [format, setFormat] = useState<Format>();
  const request = useQuery({
    gcTime: 0,
    meta: { clearOnAccessLoss: true },
    queryFn: async ({ signal }) =>
      await client.rpc.mail.getMessageInspector(
        { mailboxId, messageId: message.id },
        { signal }
      ),
    queryKey: ["message-inspector", mailboxId, message.id],
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  });
  const inspector = request.data;
  const details = inspector ?? message;
  const headers = inspector?.headers ?? [];
  const rows =
    inspector?.messageHeaderId?.trim() &&
    !headers.some(({ name }) => name.toLowerCase() === "message-id")
      ? [{ name: "Message-ID", value: inspector.messageHeaderId }, ...headers]
      : headers;
  const query = filter.trim().toLowerCase();
  const matches = rows.flatMap(({ name, value }, position) =>
    name.toLowerCase().includes(query) || value.toLowerCase().includes(query)
      ? [{ name, position, value }]
      : []
  );
  const available = formats.filter(({ value }) =>
    value === "payload"
      ? inspector?.payload !== undefined
      : Boolean(inspector?.[value]?.trim())
  );
  const selected =
    available.find(({ value }) => value === format) ?? available.at(0);
  return (
    <ReaderPanel
      title="Message details"
      close={close}
      value={tab}
      onChange={setTab}
      tabs={[
        { label: "Overview", value: "overview" },
        { disabled: !rows.length, label: "Headers", value: "headers" },
        { disabled: !selected, label: "Source", value: "source" },
      ]}
    >
      {tab === "headers" && (
        <View style={styles.search}>
          <SettingsSearchField
            label="Filter headers"
            value={filter}
            onChange={setFilter}
          />
        </View>
      )}
      <ScrollView
        key={tab}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
      >
        {tab === "overview" && (
          <>
            <View
              style={[
                styles.group,
                styles.summary,
                { backgroundColor: colors.section },
              ]}
            >
              <Text selectable style={[styles.heading, { color: colors.text }]}>
                {inspector?.subject || message.subject || "No subject"}
              </Text>
              {details.snippet?.trim() ? (
                <Text style={[styles.small, { color: colors.muted }]}>
                  {details.snippet}
                </Text>
              ) : null}
            </View>
            {[
              ["From", details.from],
              ["To", details.to],
              ["Cc", details.cc],
              ["Bcc", details.bcc],
              ["Reply-to", details.replyTo],
              ["Sent", formatMessageDate(details, "full") || details.date],
            ].map(([label, value]) =>
              value?.trim() ? (
                <View key={label} style={styles.field}>
                  <Text style={[styles.small, { color: colors.muted }]}>
                    {label}
                  </Text>
                  <Text
                    selectable
                    style={[styles.text, { color: colors.text }]}
                  >
                    {value}
                  </Text>
                </View>
              ) : null
            )}
            {!inspector &&
              (request.isError || request.isPaused ? (
                <>
                  <Text
                    accessibilityRole="alert"
                    style={{ color: colors.danger }}
                  >
                    {mailErrorMessage(
                      request.error,
                      "Could not load message details."
                    )}
                  </Text>
                  <Action
                    label="Try again"
                    secondary
                    onPress={() => void request.refetch()}
                  />
                </>
              ) : (
                <ActivityIndicator
                  accessibilityLabel="Loading message details"
                  color={colors.muted}
                />
              ))}
            {(provider === "api" ||
              message.labelIds?.includes(MAILBOX_LABELS.sent) === true) && (
              <Delivery
                client={client}
                mailboxId={mailboxId}
                messageId={message.id}
              />
            )}
          </>
        )}
        {tab === "headers" &&
          (matches.length ? (
            matches.map(({ name, value, position }) => (
              <View key={position} style={styles.field}>
                <Text style={[styles.small, { color: colors.muted }]}>
                  {name}
                </Text>
                <Text selectable style={[styles.text, { color: colors.text }]}>
                  {value}
                </Text>
              </View>
            ))
          ) : (
            <Text style={{ color: colors.muted }}>No matching headers.</Text>
          ))}
        {tab === "source" && inspector && selected && (
          <>
            {available.length > 1 && (
              <View accessibilityRole="radiogroup">
                {available.map(({ label, value }) => (
                  <Pressable
                    key={value}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected.value === value }}
                    style={styles.option}
                    onPress={() => {
                      setFormat(value);
                    }}
                  >
                    <Icon
                      name={selected.value === value ? "CircleCheck" : "Circle"}
                      color={
                        selected.value === value ? colors.accent : colors.muted
                      }
                    />
                    <Text style={[styles.text, { color: colors.text }]}>
                      {label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
            <SourceText
              key={selected.value}
              format={selected.value}
              inspector={inspector}
            />
          </>
        )}
      </ScrollView>
    </ReaderPanel>
  );
};

const styles = StyleSheet.create({
  content: { gap: 16, paddingHorizontal: 20, paddingVertical: 8 },
  field: { gap: 4 },
  group: { gap: 8 },
  heading: { fontSize: 16, fontWeight: "500", lineHeight: 22 },
  option: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    minHeight: 48,
  },
  search: { marginBottom: 12, marginHorizontal: 20 },
  small: { fontSize: 13, lineHeight: 18 },
  summary: { borderRadius: 12, padding: 16 },
  text: { fontSize: 15, lineHeight: 22 },
});
