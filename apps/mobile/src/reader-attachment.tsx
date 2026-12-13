import type {
  MessageAttachment,
  MessageListItem,
} from "@quieter/mail/messages";
import { Text, Icon, useColors } from "@quieter/ui-native";
import { useMutation } from "@tanstack/react-query";
import { randomUUID } from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";

import type { MobileClient } from "./data";
import { mailErrorMessage } from "./reader-error";
import { readBlobBytes } from "./reader-response";

// On Android the chooser can finish before the receiving app opens the URI.
export const clearExpiredAttachments = () => {
  if (Platform.OS !== "android") {
    return;
  }
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  try {
    for (const entry of Paths.cache.list()) {
      if (
        entry instanceof Directory &&
        /^quieter-attachment-[a-f0-9-]{36}$/iu.test(entry.name) &&
        (entry.info().modificationTime ?? Infinity) < cutoff
      ) {
        entry.delete();
      }
    }
  } catch {
    // The OS may evict cache entries during cleanup.
  }
};

export const AttachmentRow = ({
  attachment,
  client,
  mailboxId,
  message,
}: {
  attachment: MessageAttachment;
  client: MobileClient;
  mailboxId: string;
  message: MessageListItem;
}) => {
  const colors = useColors();
  const download = useMutation({
    mutationFn: async () => {
      if (!(await Sharing.isAvailableAsync())) {
        throw new Error("Sharing is unavailable.");
      }
      const result = await client.rpc.mail.getAttachment({
        attachmentId: attachment.attachmentId,
        fileName: attachment.fileName,
        mailboxId,
        messageId: message.id,
        mimeType: attachment.mimeType,
        threadId: message.threadId,
      });
      const safeName = attachment.fileName
        .replaceAll(/[^\p{L}\p{N}\s._-]/gu, "_")
        .trim();
      const directory = new Directory(
        Paths.cache,
        `quieter-attachment-${randomUUID()}`
      );
      clearExpiredAttachments();
      directory.create();
      let shared = false;
      try {
        const file = new File(
          directory,
          safeName === "." || safeName === ".."
            ? "attachment"
            : safeName || "attachment"
        );
        await file.write(await readBlobBytes(result.file));
        await Sharing.shareAsync(file.uri, { mimeType: attachment.mimeType });
        shared = true;
      } finally {
        if ((!shared || Platform.OS !== "android") && directory.exists) {
          directory.delete();
        }
      }
    },
  });
  const extension =
    attachment.mimeType.split(";")[0]?.trim().toLowerCase() ===
    "application/pdf"
      ? "PDF"
      : /\.(?<ext>[a-z0-9]{1,10})$/iu
          .exec(attachment.fileName.trim())
          ?.groups?.ext?.toUpperCase();
  const size =
    attachment.size >= 1_000_000
      ? `${(attachment.size / 1_000_000).toFixed(1)} MB`
      : `${Math.max(1, Math.round(attachment.size / 1000))} KB`;

  return (
    <View style={styles.group}>
      <Pressable
        accessibilityLabel={`Download ${attachment.fileName}, ${size}`}
        accessibilityRole="button"
        accessibilityState={{
          busy: download.isPending,
          disabled: download.isPending,
        }}
        disabled={download.isPending}
        onPress={() => {
          download.mutate();
        }}
        style={({ pressed }) => [
          styles.row,
          pressed && { backgroundColor: colors.section },
        ]}
      >
        <View style={[styles.tile, { backgroundColor: colors.section }]}>
          <Icon
            name="FileText"
            size={21}
            color={extension === "PDF" ? colors.star : colors.muted}
          />
        </View>
        <View style={styles.file}>
          <Text numberOfLines={1} style={[styles.name, { color: colors.text }]}>
            {attachment.fileName}
          </Text>
          <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}>
            {extension ? `${extension}, ${size}` : size}
          </Text>
        </View>
        {download.isPending ? (
          <ActivityIndicator color={colors.muted} />
        ) : (
          <Icon name="Download" size={17} color={colors.muted} />
        )}
      </Pressable>
      {download.isError ? (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>
          {mailErrorMessage(
            download.error,
            "Could not open this attachment. Please try again."
          )}
        </Text>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  file: { flex: 1, minWidth: 0 },
  group: { gap: 6 },
  name: { fontSize: 14, fontWeight: "500", lineHeight: 20 },
  row: {
    alignItems: "center",
    borderRadius: 8,
    flexDirection: "row",
    gap: 12,
    minHeight: 48,
  },
  tile: {
    alignItems: "center",
    borderRadius: 8,
    height: 48,
    justifyContent: "center",
    width: 40,
  },
});
