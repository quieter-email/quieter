import { formatAttachmentSize, isPdfAttachment } from "@quieter/mail/messages";
import type {
  MessageAttachment,
  MessageListItem,
} from "@quieter/mail/messages";
import { parseSender } from "@quieter/mail/thread-list";
import { Text, Icon, IconButton, useColors } from "@quieter/ui-native";
import { useMutation } from "@tanstack/react-query";
import { randomUUID } from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import type { MobileClient } from "./data";
import { mailErrorMessage } from "./reader-error";
import { ReaderInvitation } from "./reader-invitation";
import { PdfPreview, pdfRenderer } from "./reader-pdf";
import { readBlobBytes } from "./reader-response";

// Shared files and Quick Look previews can outlive the presenting screen.
export const clearExpiredAttachments = () => {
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
  invitationTitle,
  mailboxId,
  message,
  openThread,
}: {
  attachment: MessageAttachment;
  client: MobileClient;
  invitationTitle?: string;
  mailboxId: string;
  message: Pick<MessageListItem, "id" | "threadId" | "from">;
  openThread?: () => void;
}) => {
  const colors = useColors();
  const [invitationOpen, setInvitationOpen] = useState(false);
  const [thumbnail, setThumbnail] = useState<string>();
  const mime = attachment.mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  const pdf = isPdfAttachment(mime, attachment.fileName);
  const canPreview =
    !invitationTitle &&
    (pdf
      ? Platform.OS === "ios" || Boolean(pdfRenderer)
      : /^image\/(?:png|jpeg|gif|webp)$/u.test(mime));
  const controller = useRef<AbortController | null>(null);
  const [preview, setPreview] = useState<{
    directory: Directory;
    uri: string;
  }>();
  const sharedDirectory = useRef<Directory | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  useEffect(
    () => () => {
      controller.current?.abort();
    },
    []
  );
  useEffect(
    () => () => {
      if (
        preview?.directory.exists === true &&
        preview.directory !== sharedDirectory.current
      ) {
        preview.directory.delete();
      }
    },
    [preview]
  );
  const download = useMutation({
    mutationFn: async ({
      signal,
      show,
    }: {
      signal: AbortSignal;
      show: boolean;
    }) => {
      if (!show && !(await Sharing.isAvailableAsync())) {
        throw new Error("Sharing is unavailable.");
      }
      if (!show && preview && new File(preview.uri).exists) {
        signal.throwIfAborted();
        // Android recipients can read the URI after the sheet has closed.
        if (Platform.OS === "android") {
          sharedDirectory.current = preview.directory;
        }
        await Sharing.shareAsync(preview.uri, {
          mimeType: attachment.mimeType,
        });
        return;
      }
      const result = await client.rpc.mail.getAttachment(
        {
          attachmentId: attachment.attachmentId,
          fileName: attachment.fileName,
          mailboxId,
          messageId: message.id,
          mimeType: attachment.mimeType,
          threadId: message.threadId,
        },
        { signal }
      );
      const data = await readBlobBytes(result.file);
      signal.throwIfAborted();
      const safeName = attachment.fileName
        .replaceAll(/[^\p{L}\p{N}\s._-]/gu, "_")
        .trim();
      const directory = new Directory(
        Paths.cache,
        `quieter-attachment-${randomUUID()}`
      );
      clearExpiredAttachments();
      directory.create();
      let keep = false;
      try {
        const name =
          !safeName || safeName === "." || safeName === ".."
            ? "attachment"
            : safeName;
        const file = new File(
          directory,
          show && pdf && !/\.pdf$/iu.test(name) ? `${name}.pdf` : name
        );
        await file.write(data);
        signal.throwIfAborted();
        if (show && pdf && Platform.OS === "ios") {
          await file.preview({ title: attachment.fileName });
          // Quick Look resolves on presentation and may read pages until dismissal.
          keep = true;
        } else if (show) {
          setUnreadable(false);
          setPreview({ directory, uri: file.uri });
          keep = true;
        } else {
          await Sharing.shareAsync(file.uri, { mimeType: attachment.mimeType });
          keep = Platform.OS === "android";
        }
      } finally {
        if (!keep && directory.exists) {
          directory.delete();
        }
      }
    },
    mutationKey: [
      "mail",
      mailboxId,
      "attachment",
      message.id,
      attachment.attachmentId,
    ],
    networkMode: "always",
  });
  const load = (show: boolean) => {
    if (download.isPending) {
      return;
    }
    const next = new AbortController();
    controller.current = next;
    download.mutate({ show, signal: next.signal });
  };
  const extension =
    mime === "application/pdf"
      ? "PDF"
      : /\.(?<ext>[a-z0-9]{1,10})$/iu
          .exec(attachment.fileName.trim())
          ?.groups?.ext?.toUpperCase();
  const sender = parseSender(message.from);
  const fileKind = invitationTitle ? "Add to calendar" : extension;
  const source = openThread
    ? sender.name || sender.email || sender.display
    : fileKind;
  const size = formatAttachmentSize(attachment.size);
  const detail = source ? `${source}, ${size}` : size;
  let action = "Download";
  if (openThread) {
    action = "Open conversation for";
  } else if (invitationTitle) {
    action = "Open";
  } else if (canPreview) {
    action = "Preview";
  }
  const fileIcon = canPreview && !pdf ? "ImageIcon" : "FileText";
  const glyph = thumbnail ? (
    <Image
      source={{ uri: thumbnail }}
      style={styles.thumbnail}
      resizeMode="contain"
    />
  ) : (
    <Icon
      name={invitationTitle ? "CalendarDays" : fileIcon}
      size={21}
      color={extension === "PDF" ? colors.star : colors.accent}
    />
  );
  return (
    <View style={styles.group}>
      <View style={styles.row}>
        {canPreview && openThread && (
          <Pressable
            accessibilityLabel={`Preview ${attachment.fileName}`}
            accessibilityRole="button"
            disabled={download.isPending}
            onPress={() => {
              load(true);
            }}
            style={styles.imageButton}
          >
            {glyph}
          </Pressable>
        )}
        <Pressable
          accessibilityLabel={`${action} ${invitationTitle ?? attachment.fileName}, ${detail}`}
          accessibilityRole="button"
          disabled={!openThread && download.isPending}
          onPress={
            openThread ??
            (() => {
              if (invitationTitle) {
                setInvitationOpen(true);
              } else {
                load(canPreview);
              }
            })
          }
          style={({ pressed }) => [
            styles.body,
            openThread && styles.list,
            pressed && { backgroundColor: colors.section },
          ]}
        >
          {!openThread && (
            <View style={[styles.tile, { backgroundColor: colors.section }]}>
              {glyph}
            </View>
          )}
          {openThread && !canPreview && glyph}
          <View style={styles.file}>
            <Text
              numberOfLines={1}
              ellipsizeMode="middle"
              style={[styles.name, { color: colors.text }]}
            >
              {invitationTitle ?? attachment.fileName}
            </Text>
            <Text
              numberOfLines={1}
              style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}
            >
              {detail}
            </Text>
          </View>
        </Pressable>
        {download.isPending ? (
          <ActivityIndicator style={styles.progress} color={colors.muted} />
        ) : (
          <IconButton
            name="Download"
            label={`Save or share ${attachment.fileName}`}
            color={colors.muted}
            onPress={() => {
              load(false);
            }}
          />
        )}
      </View>
      {download.isError ? (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>
          {mailErrorMessage(
            download.error,
            "Could not open this attachment. Please try again."
          )}
        </Text>
      ) : null}
      {invitationOpen && (
        <ReaderInvitation
          client={client}
          mailboxId={mailboxId}
          messageId={message.id}
          attachment={attachment}
          close={() => {
            setInvitationOpen(false);
          }}
        />
      )}
      {preview && (
        <Modal
          animationType="fade"
          onRequestClose={() => {
            setPreview(undefined);
          }}
        >
          <SafeAreaView
            style={[styles.preview, { backgroundColor: colors.background }]}
          >
            <View style={styles.header}>
              <IconButton
                name="X"
                label="Close preview"
                onPress={() => {
                  setPreview(undefined);
                }}
              />
              <Text
                numberOfLines={1}
                style={[styles.file, styles.name, { color: colors.text }]}
              >
                {attachment.fileName}
              </Text>
              <IconButton
                name="Download"
                label="Save or share"
                disabled={download.isPending}
                onPress={() => {
                  load(false);
                }}
              />
            </View>
            {pdf && <PdfPreview uri={preview.uri} onThumbnail={setThumbnail} />}
            {!pdf && unreadable && (
              <Text style={{ color: colors.muted }}>
                Couldn’t preview this image. Save it to open it in another app.
              </Text>
            )}
            {!pdf && !unreadable && (
              <Image
                accessibilityLabel={attachment.fileName}
                resizeMode="contain"
                source={{ uri: preview.uri }}
                style={styles.preview}
                onError={() => {
                  setUnreadable(true);
                }}
              />
            )}
            {download.isError && (
              <Text accessibilityRole="alert" style={{ color: colors.danger }}>
                Couldn’t share this file. Please try again.
              </Text>
            )}
          </SafeAreaView>
        </Modal>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  body: {
    alignItems: "center",
    borderRadius: 8,
    flex: 1,
    flexDirection: "row",
    gap: 12,
    minHeight: 48,
  },
  file: { flex: 1, gap: 3, minWidth: 0 },
  group: { gap: 6 },
  header: { alignItems: "center", flexDirection: "row", minHeight: 56 },
  imageButton: {
    justifyContent: "center",
    marginLeft: -15,
    minHeight: 48,
    paddingLeft: 15,
    width: 48,
  },
  list: { minHeight: 74 },
  name: { fontSize: 15, fontWeight: "500", lineHeight: 20 },
  preview: { flex: 1 },
  progress: { width: 48 },
  row: { alignItems: "center", flexDirection: "row", marginRight: -14 },
  thumbnail: { height: 36, width: 28 },
  tile: {
    alignItems: "center",
    borderRadius: 8,
    height: 48,
    justifyContent: "center",
    width: 40,
  },
});
