"use client";

import {
  Attachment01Icon,
  CalendarAdd01Icon,
  Download01Icon,
  FileEditIcon,
  FileZipIcon,
  Image01Icon,
  MusicNote01Icon,
  Pdf01Icon,
  Video01Icon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { authClient } from "@quieter/app/lib/auth";
import { toastError } from "@quieter/app/lib/error-toast";
import type { MessageAttachment } from "@quieter/app/lib/mail";
import {
  clearMessageAttachmentDrag,
  downloadAttachmentFromServer,
  startMessageAttachmentDrag,
} from "@quieter/app/lib/mail/attachments";
import { subscribeQuerySessionInvalidation } from "@quieter/app/lib/query-persister";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { useQueryClient } from "@tanstack/react-query";
import { Fragment, useId, useState } from "react";

import { CalendarInvitationDialog } from "./calendar-invitation-dialog";

type ThreadAttachment = MessageAttachment & {
  messageId: string;
};

type MessageAttachmentsProps = {
  attachments: ThreadAttachment[];
  mailboxId: string;
  className?: string;
};

const formatAttachmentSize = (size: number) => {
  if (size < 1024) {
    return `${size} B`;
  }
  if (size < 1024 * 1024) {
    return `${Math.max(1, Math.round(size / 1024))} KB`;
  }

  const megabytes = size / (1024 * 1024);
  return `${megabytes >= 10 ? Math.round(megabytes) : megabytes.toFixed(1)} MB`;
};

const isCalendarAttachment = (attachment: MessageAttachment) => {
  const mime = attachment.mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  const baseName = attachment.fileName.trim().split(/[/\\]/u).pop() ?? "";
  return mime === "text/calendar" || baseName.toLowerCase().endsWith(".ics");
};

const imageExtensions = new Set([
  "avif",
  "bmp",
  "gif",
  "heic",
  "ico",
  "jpeg",
  "jpg",
  "png",
  "svg",
  "webp",
]);

const videoExtensions = new Set([
  "avi",
  "m4v",
  "mkv",
  "mov",
  "mp4",
  "mpeg",
  "mpg",
  "webm",
  "wmv",
]);

const audioExtensions = new Set([
  "aac",
  "aif",
  "aiff",
  "flac",
  "m4a",
  "mp3",
  "ogg",
  "opus",
  "wav",
  "wma",
]);

const archiveExtensions = new Set([
  "7z",
  "bz2",
  "gz",
  "rar",
  "tar",
  "tgz",
  "xz",
  "zip",
]);

const documentExtensions = new Set([
  "csv",
  "doc",
  "docx",
  "json",
  "log",
  "md",
  "odp",
  "ods",
  "odt",
  "ppt",
  "pptx",
  "rtf",
  "txt",
  "xls",
  "xlsx",
  "xml",
]);

const hasMimePrefix = (mime: string, prefixes: readonly string[]) =>
  prefixes.some((prefix) => mime.startsWith(prefix));

const hasMimePrefixOrExtension = (
  mime: string,
  extension: string,
  prefixes: readonly string[],
  extensions: ReadonlySet<string>
) => hasMimePrefix(mime, prefixes) || extensions.has(extension);

const isArchiveMime = (mime: string) =>
  new Set([
    "application/gzip",
    "application/vnd.rar",
    "application/x-7z-compressed",
    "application/x-gzip",
    "application/x-rar-compressed",
    "application/x-tar",
    "application/x-zip-compressed",
    "application/zip",
  ]).has(mime) ||
  mime.includes("rar") ||
  mime.includes("7z");

const isDocumentMime = (mime: string) =>
  new Set(["application/json", "application/msword", "application/rtf"]).has(
    mime
  ) ||
  mime.startsWith("application/vnd.ms-") ||
  mime.startsWith("application/vnd.openxmlformats-officedocument") ||
  mime.startsWith("text/");

const getAttachmentTypeIcon = (
  mimeType: string,
  fileName: string
): IconSvgElement => {
  const mime = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  const baseName = fileName.trim().split(/[/\\]/u).pop() ?? "";
  const dotIndex = baseName.lastIndexOf(".");
  const ext = dotIndex === -1 ? "" : baseName.slice(dotIndex + 1).toLowerCase();

  if (mime === "application/pdf" || ext === "pdf") {
    return Pdf01Icon;
  }

  if (hasMimePrefixOrExtension(mime, ext, ["image/"], imageExtensions)) {
    return Image01Icon;
  }

  if (hasMimePrefixOrExtension(mime, ext, ["video/"], videoExtensions)) {
    return Video01Icon;
  }

  if (hasMimePrefixOrExtension(mime, ext, ["audio/"], audioExtensions)) {
    return MusicNote01Icon;
  }

  if (isArchiveMime(mime) || archiveExtensions.has(ext)) {
    return FileZipIcon;
  }

  if (isDocumentMime(mime) || documentExtensions.has(ext)) {
    return FileEditIcon;
  }

  return Attachment01Icon;
};

export const MessageAttachments = ({
  attachments,
  className,
  mailboxId,
}: MessageAttachmentsProps) => {
  const userId = authClient.useSession().data?.user.id;
  const queryClient = useQueryClient();
  const errorIdPrefix = useId();
  const [calendarAttachment, setCalendarAttachment] =
    useState<ThreadAttachment | null>(null);
  const [downloads, setDownloads] = useState<Map<string, "pending" | "failed">>(
    () => new Map()
  );

  if (attachments.length === 0) {
    return null;
  }

  const handleDownload = async (
    attachment: ThreadAttachment,
    attachmentKey: string
  ) => {
    setDownloads((current) => new Map(current).set(attachmentKey, "pending"));
    const controller = new AbortController();
    const unsubscribe = subscribeQuerySessionInvalidation(queryClient, () => {
      controller.abort();
    });

    let failed = false;
    try {
      await downloadAttachmentFromServer(
        mailboxId,
        attachment.messageId,
        attachment.attachmentId,
        attachment.fileName,
        attachment.mimeType,
        controller.signal,
        queryClient
      );
    } catch (error) {
      if (!controller.signal.aborted) {
        failed = true;
        toastError(error, {
          boundary: "attachment-download",
          fallback: `Could not download ${attachment.fileName}. Try again.`,
        });
      }
    } finally {
      unsubscribe();
      setDownloads((current) => {
        const next = new Map(current);
        if (failed) {
          next.set(attachmentKey, "failed");
        } else {
          next.delete(attachmentKey);
        }
        return next;
      });
    }
  };

  return (
    <section
      aria-label="Attachments"
      className={cn("w-full min-w-0", className)}
    >
      {calendarAttachment && userId ? (
        <CalendarInvitationDialog
          attachment={calendarAttachment}
          mailboxId={mailboxId}
          onClose={() => {
            setCalendarAttachment(null);
          }}
          userId={userId}
        />
      ) : null}
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        {attachments.map((attachment, index) => {
          const attachmentKey = JSON.stringify([
            mailboxId,
            attachment.messageId,
            attachment.attachmentId,
          ]);
          const status = downloads.get(attachmentKey);
          const isDownloadPending = status === "pending";
          const errorId = `${errorIdPrefix}-${index}`;
          const isCalendarInvite = isCalendarAttachment(attachment);
          const sizeLabel =
            attachment.size > 0 ? formatAttachmentSize(attachment.size) : null;
          const typeIcon = getAttachmentTypeIcon(
            attachment.mimeType,
            attachment.fileName
          );

          return (
            <Fragment key={attachmentKey}>
              {isCalendarInvite ? (
                <Button
                  className="max-w-full min-w-0"
                  disabled={!userId}
                  onClick={() => {
                    setCalendarAttachment(attachment);
                  }}
                  title={attachment.fileName}
                  size="compact"
                  type="button"
                  variant="secondary"
                >
                  <span className="flex size-5 shrink-0 items-center justify-center text-muted-fg">
                    <Icon
                      aria-hidden="true"
                      size={14}
                      icon={CalendarAdd01Icon}
                    />
                  </span>
                  <span className="min-w-0 truncate font-medium">
                    Add to calendar
                  </span>
                </Button>
              ) : null}

              <div className="max-w-full min-w-0">
                <Button
                  aria-busy={isDownloadPending}
                  aria-describedby={status === "failed" ? errorId : undefined}
                  className="max-w-full min-w-0"
                  disabled={isDownloadPending}
                  draggable={!isDownloadPending}
                  onDragEnd={clearMessageAttachmentDrag}
                  onDragStart={(event) => {
                    startMessageAttachmentDrag(event.dataTransfer, {
                      attachment,
                      mailboxId,
                      messageId: attachment.messageId,
                    });
                  }}
                  onClick={() => {
                    void handleDownload(attachment, attachmentKey);
                  }}
                  title={
                    isDownloadPending
                      ? `Downloading ${attachment.fileName}`
                      : attachment.fileName
                  }
                  size="compact"
                  type="button"
                  variant="secondary"
                >
                  <span className="flex size-5 shrink-0 items-center justify-center text-muted-fg">
                    <Icon
                      aria-hidden="true"
                      animation={isDownloadPending ? "pulse" : undefined}
                      size={14}
                      tone={isDownloadPending ? "default" : undefined}
                      icon={isDownloadPending ? Download01Icon : typeIcon}
                    />
                  </span>

                  {sizeLabel !== null &&
                  sizeLabel !== undefined &&
                  sizeLabel !== "" ? (
                    <span className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-1">
                      <span className="truncate font-medium">
                        {attachment.fileName}
                      </span>
                      <span className="shrink-0 whitespace-nowrap text-muted-fg tabular-nums">
                        {sizeLabel}
                      </span>
                    </span>
                  ) : (
                    <span className="min-w-0 truncate font-medium">
                      {attachment.fileName}
                    </span>
                  )}
                </Button>
                {status === "failed" && (
                  <p
                    className="mt-1 text-caption text-destructive"
                    id={errorId}
                  >
                    Download failed. Select the file to try again.
                  </p>
                )}
              </div>
            </Fragment>
          );
        })}
      </div>
    </section>
  );
};
