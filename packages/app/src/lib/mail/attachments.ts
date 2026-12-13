import type { MessageAttachment } from "@quieter/app/lib/mail";
import { rpc } from "@quieter/app/lib/orpc";
import { isSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import { queryOptions, skipToken } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

export const MESSAGE_ATTACHMENT_DRAG_TYPE = "application/x-quieter-attachment";

export const describeMailAttachments = <T extends MessageAttachment | string>(
  attachments: readonly T[]
) => {
  const items = attachments.map((attachment) => {
    const { fileName, mimeType } =
      typeof attachment === "string"
        ? { fileName: attachment, mimeType: "" }
        : attachment;
    const mime = mimeType.split(";")[0]?.trim().toLowerCase();
    const invitation =
      mime === "text/calendar" ||
      fileName.trim().toLowerCase().endsWith(".ics");
    return {
      attachment,
      invitation,
      title: invitation ? "Calendar invitation" : fileName,
    };
  });
  const invitations = items.filter((item) => item.invitation);
  if (invitations.length > 1) {
    for (const [index, item] of invitations.entries()) {
      item.title = `Calendar invitation ${index + 1}`;
    }
  }
  return items;
};

export const formatAttachmentSize = (size: number) => {
  if (size < 1024) {
    return `${size} B`;
  }
  if (size < 1024 * 1024) {
    return `${Math.max(1, Math.round(size / 1024))} KB`;
  }

  const megabytes = size / (1024 * 1024);
  return `${megabytes >= 10 ? Math.round(megabytes) : megabytes.toFixed(1)} MB`;
};

type DraggedMessageAttachment = {
  attachment: MessageAttachment;
  mailboxId: string;
  messageId: string;
  token: string;
};

let draggedAttachment: DraggedMessageAttachment | null = null;

export const startMessageAttachmentDrag = (
  dataTransfer: DataTransfer,
  source: Omit<DraggedMessageAttachment, "token">
) => {
  const token = crypto.randomUUID();
  draggedAttachment = { ...source, token };
  dataTransfer.effectAllowed = "copy";
  dataTransfer.setData(MESSAGE_ATTACHMENT_DRAG_TYPE, token);
};

export const clearMessageAttachmentDrag = () => {
  draggedAttachment = null;
};

export const readMessageAttachmentDrop = (
  dataTransfer: DataTransfer,
  mailboxId: string | null
) => {
  const source = draggedAttachment;
  draggedAttachment = null;
  return source?.mailboxId === mailboxId &&
    source?.token === dataTransfer.getData(MESSAGE_ATTACHMENT_DRAG_TYPE)
    ? source
    : null;
};

type AttachmentReference = Pick<
  MessageAttachment,
  "attachmentId" | "fileName" | "mimeType"
>;
const MAX_INLINE_ATTACHMENT_BATCH_SIZE = 128;

const getMessageAttachmentKey = (
  mailboxId: string,
  messageId: string,
  attachmentId: string
) => ["message-attachment", mailboxId, messageId, attachmentId] as const;

export const attachmentThumbnailOptions = (
  {
    mailboxId,
    messageId,
    attachmentId,
  }: {
    mailboxId: string;
    messageId: string;
    attachmentId: string;
  },
  page = 1
) => {
  const key = getMessageAttachmentKey(mailboxId, messageId, attachmentId);
  return queryOptions<ImageData>({
    queryFn: skipToken,
    queryKey: [...key, "thumbnail", page],
  });
};

export const loadInlineMessageAttachments = async ({
  attachments,
  mailboxId,
  messageId,
  queryClient,
  signal,
}: {
  attachments: AttachmentReference[];
  mailboxId: string;
  messageId: string;
  queryClient: QueryClient;
  signal: AbortSignal;
}) => {
  const files = new Map<string, File>();
  const missing = attachments.filter(({ attachmentId }) => {
    const file = queryClient.getQueryData<File>(
      getMessageAttachmentKey(mailboxId, messageId, attachmentId)
    );
    if (file === undefined) {
      return true;
    }
    files.set(attachmentId, file);
    return false;
  });
  for (
    let offset = 0;
    offset < missing.length;
    offset += MAX_INLINE_ATTACHMENT_BATCH_SIZE
  ) {
    const batch = await rpc.mail.getInlineAttachments(
      {
        attachments: missing.slice(
          offset,
          offset + MAX_INLINE_ATTACHMENT_BATCH_SIZE
        ),
        mailboxId,
        messageId,
      },
      { signal }
    );
    signal.throwIfAborted();
    for (const { attachmentId, file } of batch) {
      files.set(attachmentId, file);
      queryClient.setQueryData(
        getMessageAttachmentKey(mailboxId, messageId, attachmentId),
        file
      );
    }
  }
  return files;
};

export const loadMessageAttachment = async ({
  attachment,
  mailboxId,
  messageId,
  queryClient,
  signal,
}: {
  attachment: AttachmentReference;
  mailboxId: string;
  messageId: string;
  queryClient?: QueryClient;
  signal?: AbortSignal;
}): Promise<File> => {
  if (isSandboxMailboxId(mailboxId)) {
    throw new Error("This attachment can't be downloaded here.");
  }

  signal?.throwIfAborted();
  const key = getMessageAttachmentKey(
    mailboxId,
    messageId,
    attachment.attachmentId
  );
  const cached = queryClient?.getQueryData<File>(key);
  if (cached !== undefined) {
    return cached;
  }
  const result = await rpc.mail.getAttachment(
    {
      attachmentId: attachment.attachmentId,
      fileName: attachment.fileName,
      mailboxId,
      messageId,
      mimeType: attachment.mimeType,
    },
    { signal }
  );
  signal?.throwIfAborted();
  queryClient?.setQueryData(key, result.file);
  return result.file;
};

export const downloadAttachmentFromServer = async (
  mailboxId: string,
  messageId: string,
  attachmentId: string,
  fileName: string,
  mimeType: string,
  signal?: AbortSignal,
  queryClient?: QueryClient
) => {
  const file = await loadMessageAttachment({
    attachment: { attachmentId, fileName, mimeType },
    mailboxId,
    messageId,
    queryClient,
    signal,
  });
  signal?.throwIfAborted();
  const objectUrl = URL.createObjectURL(file);
  const anchor = document.createElement("a");

  try {
    anchor.href = objectUrl;
    anchor.download = file.name;
    anchor.rel = "noopener";
    document.body.append(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    URL.revokeObjectURL(objectUrl);
  }

  return file;
};
