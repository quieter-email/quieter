import type { ComposeDraft } from "./compose-model";
import type { MobileClient } from "./data";
import { mailErrorMessage } from "./reader-error";

type ComposeAsset =
  | ComposeDraft["attachments"][number]
  | ComposeDraft["inlineImages"][number];

export class ComposeAssetError extends Error {
  override name = "ComposeAssetError";

  // Keep the session's unauthorized handler active for failed downloads.
  get code() {
    return this.cause instanceof Error && "code" in this.cause
      ? this.cause.code
      : undefined;
  }
}

export const checkAttachmentSize = (draft: ComposeDraft, addedBytes = 0) => {
  const total = [...draft.attachments, ...draft.inlineImages].reduce(
    (sum, asset) => sum + asset.size,
    addedBytes
  );
  if (total > 24 * 1024 * 1024) {
    throw new ComposeAssetError("Attachments can total up to 24 MB.");
  }
};

export const createComposeFile = (
  blob: Blob,
  name: string,
  mimeType: string
) => {
  const file = new File([blob], name, { type: mimeType });
  // Expo's FormData patch otherwise writes to RN File's getter-only name.
  Object.defineProperty(file, "name", { value: name });
  return file;
};

export const loadComposeAssets = async (
  client: MobileClient,
  mailboxId: string,
  draft: ComposeDraft
) => {
  checkAttachmentSize(draft);
  const load = async <T extends ComposeAsset>(asset: T) => {
    if (asset.file) {
      return asset;
    }
    const messageId = asset.sourceMessageId ?? draft.messageId;
    if (!asset.gmailAttachmentId || !messageId) {
      throw new ComposeAssetError(
        "An attachment is missing. Reopen the message and try again."
      );
    }
    try {
      const { file } = await client.rpc.mail.getAttachment({
        attachmentId: asset.gmailAttachmentId,
        fileName: asset.name,
        mailboxId,
        messageId,
        mimeType: asset.mimeType,
      });
      return {
        ...asset,
        file: createComposeFile(file, asset.name, asset.mimeType),
      };
    } catch (error) {
      throw new ComposeAssetError(
        mailErrorMessage(
          error,
          "Could not load an attachment. Please try again."
        ),
        { cause: error }
      );
    }
  };
  const [attachments, inlineImages] = await Promise.all([
    Promise.all(draft.attachments.map(load)),
    Promise.all(draft.inlineImages.map(load)),
  ]);
  return { ...draft, attachments, inlineImages };
};

export const mergeSavedAssets = <T extends ComposeAsset>(
  current: T[],
  uploaded: T[],
  saved: ComposeAsset[]
) => {
  const files = new Map(uploaded.map((asset) => [asset.id, asset.file]));
  const metadata = new Map(saved.map((asset) => [asset.id, asset]));
  return current.map((asset) => {
    const file = files.get(asset.id);
    if (!file) {
      return asset;
    }
    const remote = metadata.get(asset.id);
    return remote?.gmailAttachmentId
      ? {
          ...asset,
          file,
          gmailAttachmentId: remote.gmailAttachmentId,
          sourceMessageId: remote.sourceMessageId,
        }
      : { ...asset, file };
  });
};
