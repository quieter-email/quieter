"use client";

import {
  Attachment01Icon,
  CalendarAdd01Icon,
  Download01Icon,
  FileEditIcon,
  FileZipIcon,
  Folder01Icon,
  Image01Icon,
  MusicNote01Icon,
  Pdf01Icon,
  Video01Icon,
  ViewIcon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { authClient } from "@quieter/app/lib/auth";
import type { MessageAttachment } from "@quieter/app/lib/mail";
import {
  clearMessageAttachmentDrag,
  formatAttachmentSize,
  loadMessageAttachment,
  startMessageAttachmentDrag,
} from "@quieter/app/lib/mail/attachments";
import { isSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { useQueryClient } from "@tanstack/react-query";
import { useInView } from "motion/react";
import { Fragment, useContext, useId, useRef, useState } from "react";

import { isPdfAttachment } from "../../../lib/mail/attachment-preview";
import { ComposeAttachmentPreview } from "../../compose/components/compose-attachment-preview";
import { MailSearchHighlight } from "../../message-list/components/mail-search-highlight";
import {
  AttachmentProofContext,
  AttachmentThumbnail,
  OpenInFilesContext,
  useAttachmentDownload,
} from "./attachment-proof";
import type { ProofAttachment } from "./attachment-proof";
import { CalendarInvitationDialog } from "./calendar-invitation-dialog";

type ThreadAttachment = MessageAttachment & {
  messageId: string;
};

type MessageAttachmentsProps = {
  attachments: ThreadAttachment[];
  mailboxId: string;
  className?: string;
  focused?: boolean;
  replyQueue?: boolean;
  senderName?: string;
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

const describeAttachment = (
  mimeType: string,
  fileName: string
): {
  icon: IconSvgElement;
  preview?: "proof" | "dialog";
  extension: string;
} => {
  const mime = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  const baseName = fileName.trim().split(/[/\\]/u).pop() ?? "";
  const dotIndex = baseName.lastIndexOf(".");
  const ext = dotIndex === -1 ? "" : baseName.slice(dotIndex + 1).toLowerCase();

  if (isPdfAttachment(mime, fileName)) {
    return { extension: "PDF", icon: Pdf01Icon, preview: "proof" };
  }

  const extension = ext.toUpperCase();
  if (hasMimePrefixOrExtension(mime, ext, ["image/"], imageExtensions)) {
    if (mime === "image/svg+xml" || ext === "svg") {
      return { extension, icon: Image01Icon, preview: "dialog" };
    }
    return { extension, icon: Image01Icon, preview: "proof" };
  }

  if (hasMimePrefixOrExtension(mime, ext, ["video/"], videoExtensions)) {
    return { extension, icon: Video01Icon };
  }

  if (hasMimePrefixOrExtension(mime, ext, ["audio/"], audioExtensions)) {
    return { extension, icon: MusicNote01Icon };
  }

  if (isArchiveMime(mime) || archiveExtensions.has(ext)) {
    return { extension, icon: FileZipIcon };
  }

  if (isDocumentMime(mime) || documentExtensions.has(ext)) {
    return { extension, icon: FileEditIcon };
  }

  return { extension, icon: Attachment01Icon };
};

const AttachmentCard = ({
  attachment,
  focused = false,
  replyQueue = false,
  senderName,
}: Pick<MessageAttachmentsProps, "focused" | "replyQueue" | "senderName"> & {
  attachment: ProofAttachment;
}) => {
  const { fileName, mailboxId, messageId, mimeType, size } = attachment;
  const openProof = useContext(AttachmentProofContext);
  const openInFiles = useContext(OpenInFilesContext);
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const { download, status } = useAttachmentDownload();
  const errorId = useId();
  const {
    icon: typeIcon,
    preview: mode,
    extension,
  } = describeAttachment(mimeType, fileName);
  const unavailable = isSandboxMailboxId(mailboxId);
  const thumbnail = useRef<HTMLSpanElement>(null);
  const visible = useInView(thumbnail, { once: true });
  const previewable = mode !== undefined;
  const actionLabel = `${previewable ? "Preview" : "Download"} ${fileName}`;
  const pending = status === "pending";
  const label = replyQueue && senderName ? `From ${senderName}` : extension;
  const preview = () => {
    if (openProof && mode === "proof") {
      openProof(attachment);
    } else {
      setDialogOpen(true);
    }
  };

  return (
    <div
      className={cn("flex max-w-full min-w-0 items-center gap-4", {
        "flex-col gap-2 text-center": replyQueue,
        "gap-5": focused && !replyQueue,
      })}
    >
      <IconButtonTooltip label={unavailable ? fileName : actionLabel}>
        <Button
          aria-label={actionLabel}
          disabled={unavailable || pending}
          draggable={!unavailable && !pending}
          onDragEnd={clearMessageAttachmentDrag}
          onDragStart={(event) => {
            startMessageAttachmentDrag(event.dataTransfer, {
              attachment,
              mailboxId,
              messageId,
            });
          }}
          onClick={() => {
            if (previewable) {
              preview();
            } else {
              void download(attachment);
            }
          }}
          size="graphic"
          variant="ghost"
        >
          <span
            ref={extension === "PDF" && !unavailable ? thumbnail : undefined}
            className={cn(
              "block overflow-hidden rounded-sm bg-section text-muted-fg shadow-surface",
              {
                "h-24 w-19": !focused && !replyQueue,
                "h-28 w-22": replyQueue,
                "h-32 w-25": focused && !replyQueue,
              }
            )}
          >
            <AttachmentThumbnail attachment={attachment} loadPdf={visible}>
              <span className="flex size-full flex-col items-center justify-center gap-2 p-2">
                <Icon aria-hidden icon={typeIcon} size={28} />
                <span className="max-w-full truncate text-micro">
                  {extension}
                </span>
              </span>
            </AttachmentThumbnail>
          </span>
        </Button>
      </IconButtonTooltip>
      <div className="max-w-full min-w-0 text-body-sm">
        <p className="truncate" title={fileName}>
          <MailSearchHighlight field="filename" text={fileName} />
        </p>
        <p className="mt-1 truncate text-caption text-muted-fg">
          {[label, size > 0 ? formatAttachmentSize(size) : null]
            .filter(Boolean)
            .join(", ")}
        </p>
        {unavailable && (
          <p className="mt-1 text-caption text-muted-fg">
            File unavailable in this demo.
          </p>
        )}
        {(!unavailable || openInFiles) && (
          <div
            className={cn("-mx-1.5 mt-2 flex flex-wrap items-center gap-1", {
              "justify-center": replyQueue,
            })}
          >
            {!unavailable && previewable && !replyQueue && (
              <Button onClick={preview} size="text" variant="ghost">
                <Icon aria-hidden icon={ViewIcon} size={14} /> Preview
              </Button>
            )}
            {!unavailable && (
              <Button
                aria-busy={pending}
                aria-describedby={status === "failed" ? errorId : undefined}
                disabled={pending}
                onClick={() => {
                  void download(attachment);
                }}
                size="text"
                variant="ghost"
              >
                <Icon
                  aria-hidden
                  animation={pending ? "pulse" : undefined}
                  size={14}
                  icon={Download01Icon}
                />
                {pending ? "Downloading…" : "Download"}
              </Button>
            )}
            {openInFiles && (
              <Button
                onClick={() => {
                  openInFiles(attachment);
                }}
                size="text"
                variant="ghost"
              >
                <Icon aria-hidden icon={Folder01Icon} size={14} /> Open in Files
              </Button>
            )}
          </div>
        )}
        {status === "failed" && (
          <p className="mt-1 text-caption text-destructive" id={errorId}>
            Download failed. Try again.
          </p>
        )}
      </div>
      {dialogOpen && (
        <ComposeAttachmentPreview
          fileName={fileName}
          loadFile={async (signal) =>
            await loadMessageAttachment({
              attachment,
              mailboxId,
              messageId,
              queryClient,
              signal,
            })
          }
          onClose={() => {
            setDialogOpen(false);
          }}
        />
      )}
    </div>
  );
};

export const MessageAttachments = ({
  attachments,
  className,
  focused,
  mailboxId,
  replyQueue,
  senderName,
}: MessageAttachmentsProps) => {
  const userId = authClient.useSession().data?.user.id;
  const [calendarAttachment, setCalendarAttachment] =
    useState<ThreadAttachment | null>(null);
  if (attachments.length === 0) {
    return null;
  }

  return (
    <section
      aria-label="Attachments"
      className={cn(
        "flex w-full min-w-0 flex-wrap items-center gap-5",
        className
      )}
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
      {attachments.map((attachment) => (
        <Fragment
          key={JSON.stringify([
            mailboxId,
            attachment.messageId,
            attachment.attachmentId,
          ])}
        >
          <AttachmentCard
            attachment={{ ...attachment, mailboxId }}
            focused={focused}
            replyQueue={replyQueue}
            senderName={senderName}
          />
          {isCalendarAttachment(attachment) && (
            <Button
              disabled={!userId}
              onClick={() => {
                setCalendarAttachment(attachment);
              }}
              title={attachment.fileName}
              size="sm"
              type="button"
              variant="secondary"
            >
              <Icon aria-hidden size={14} icon={CalendarAdd01Icon} />
              Add to calendar
            </Button>
          )}
        </Fragment>
      ))}
    </section>
  );
};
