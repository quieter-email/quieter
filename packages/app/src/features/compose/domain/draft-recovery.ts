import type { ComposeDraftState } from "@quieter/app/features/compose/domain/draft";
import {
  hasComposeDraftContent,
  restoreComposeRecoveryFiles,
  saveComposeDraft,
} from "@quieter/app/features/compose/domain/draft";
import type {
  DraftRecoveryScope,
  LocalDraftRecord,
  draftRecoveryJournal,
} from "@quieter/app/lib/draft-recovery-journal";
import {
  composeDraftAnchorSchema,
  composeSenderNameSchema,
  getUnresolvedSnippetFields,
} from "@quieter/mail/compose/schema";
import { followUpReminderIntentSchema } from "@quieter/mail/reminders";
import { scheduledSendTimeSchema } from "@quieter/mail/scheduled-send";
import { z } from "zod";

const assetSchema = z.object({
  gmailAttachmentId: z.string().optional(),
  id: z.string(),
  mimeType: z.string(),
  name: z.string(),
  size: z.number(),
  sourceMessageId: z.string().optional(),
});

export const recoverableDraftSchema = z.object({
  assistantUnsaved: z.boolean().optional(),
  attachments: z.array(assetSchema.extend({ isInline: z.literal(false) })),
  baseRevision: z.string().optional(),
  bodyHtml: z.string(),
  bodyText: z.string(),
  draftAnchor: composeDraftAnchorSchema.nullable().optional(),
  draftId: z.string().optional(),
  errorMessage: z.string().nullable(),
  followUpReminder: followUpReminderIntentSchema.nullable().optional(),
  heldDraftHasNewerEdits: z.boolean().optional(),
  holdAttempt: z.boolean().optional(),
  inlineImages: z.array(
    assetSchema.extend({ contentId: z.string(), isInline: z.literal(true) })
  ),
  lastSavedAt: z.number().optional(),
  localId: z.string(),
  messageId: z.string().optional(),
  recipients: z.object({ bcc: z.string(), cc: z.string(), to: z.string() }),
  recoveryLocalId: z.string().optional(),
  recoveryMissingFiles: z.array(z.string()).optional(),
  replyContext: z
    .object({
      messageHeaderId: z.string().optional(),
      references: z.array(z.string()),
      threadId: z.string(),
    })
    .nullable()
    .optional(),
  saveStatus: z.enum(["idle", "saving", "saved", "error", "sending"]),
  scheduleAttempt: scheduledSendTimeSchema.optional(),
  sendOperationId: z.uuid().optional(),
  sendUncertain: z.boolean().optional(),
  senderAddress: z.string().optional(),
  senderName: composeSenderNameSchema.optional(),
  subject: z.string(),
  updatedAt: z.number(),
});

export const restoreComposeDraft = (
  payload: string,
  editorId: string,
  updatedAt = 0,
  savedDraft?: ComposeDraftState,
  revision?: string,
  files: Record<string, File> = {}
): ComposeDraftState => {
  const draft = recoverableDraftSchema.parse(JSON.parse(payload));
  if (
    savedDraft?.draftId &&
    savedDraft.draftId === draft.draftId &&
    savedDraft.baseRevision === draft.baseRevision
  ) {
    draft.attachments = draft.attachments.map((asset) => {
      if (
        asset.gmailAttachmentId !== undefined ||
        asset.sourceMessageId === undefined ||
        asset.sourceMessageId !== savedDraft.messageId
      ) {
        return asset;
      }
      const matches = savedDraft.attachments.filter(
        (saved) =>
          saved.name === asset.name &&
          saved.mimeType === asset.mimeType &&
          saved.size === asset.size
      );
      return matches.length === 1 && matches[0] !== undefined
        ? { ...matches[0], id: asset.id }
        : asset;
    });
    draft.inlineImages = draft.inlineImages.map((asset) => {
      if (
        asset.gmailAttachmentId !== undefined ||
        asset.sourceMessageId === undefined ||
        asset.sourceMessageId !== savedDraft.messageId
      ) {
        return asset;
      }
      const saved = savedDraft.inlineImages.find(
        (image) => image.contentId === asset.contentId
      );
      return saved === undefined ? asset : { ...saved, id: asset.id };
    });
  }
  const canRestore = (
    asset:
      | ComposeDraftState["attachments"][number]
      | ComposeDraftState["inlineImages"][number]
  ) => asset.gmailAttachmentId !== undefined || files[asset.id] instanceof File;
  const missing = [...draft.attachments, ...draft.inlineImages].filter(
    (asset) => !canRestore(asset)
  );
  const recoveryMissingFiles = [
    ...(draft.recoveryMissingFiles ?? []),
    ...missing.map((asset) => asset.name),
  ];
  let errorMessage =
    draft.sendUncertain === true || draft.scheduleAttempt !== undefined
      ? draft.errorMessage
      : null;
  if (draft.saveStatus === "sending") {
    errorMessage = draft.scheduleAttempt
      ? "Scheduling was interrupted. Check the schedule before sending this message again."
      : "Delivery was interrupted. Check Sent before sending this message again.";
  }
  if (recoveryMissingFiles.length > 0) {
    const fileWarning = `Your text was recovered. Reattach these files before sending: ${recoveryMissingFiles.join(", ")}.`;
    errorMessage =
      draft.sendUncertain === true || draft.saveStatus === "sending"
        ? `${draft.scheduleAttempt ? "Scheduling could not be confirmed. Check the schedule before sending again." : "Delivery could not be confirmed. Check Sent before sending again."} ${fileWarning}`
        : fileWarning;
  }
  const bodyHtml = draft.bodyHtml.replaceAll(
    /<img\b[^>]*\bsrc=["']blob:[^"']*["'][^>]*>/giu,
    (element) => {
      const image = draft.inlineImages.find(
        (asset) =>
          element.includes(`data-compose-inline-id="${asset.id}"`) ||
          element.includes(`data-compose-inline-id='${asset.id}'`)
      );
      return image && canRestore(image)
        ? element.replace(
            /\bsrc=["'][^"']*["']/iu,
            `src="cid:${image.contentId}"`
          )
        : "";
    }
  );
  restoreComposeRecoveryFiles(draft, files);
  return {
    ...draft,
    attachments: draft.attachments.filter(canRestore),
    bodyHtml,
    errorMessage,
    inlineImages: draft.inlineImages.filter(canRestore),
    recoveryEditorId: editorId,
    recoveryMissingFiles,
    recoveryRevision: revision,
    recoveryUpdatedAt: updatedAt,
    saveStatus: errorMessage === null ? "idle" : "error",
    sendUncertain:
      draft.sendUncertain === true ||
      draft.saveStatus === "sending" ||
      draft.scheduleAttempt !== undefined,
  };
};

export const findRecoverableComposeDraft = async (
  scope: DraftRecoveryScope,
  draft: ComposeDraftState,
  recovery: ReturnType<typeof draftRecoveryJournal.session>
): Promise<ComposeDraftState | null> => {
  const draftId = draft.draftId?.trim() ?? "";
  const anchor = draft.draftAnchor;
  let sourceRecovery: LocalDraftRecord | null = null;
  let identityRecovery: LocalDraftRecord | null = null;
  for (const record of await recovery.listRecoverable(scope)) {
    let recovered: z.infer<typeof recoverableDraftSchema>;
    try {
      recovered = recoverableDraftSchema.parse(JSON.parse(record.payload));
    } catch {
      continue;
    }
    if (
      record.updatedAt < (draft.lastSavedAt ?? 0) &&
      (recovered.recoveryMissingFiles?.length ?? 0) === 0 &&
      recovered.sendUncertain !== true &&
      recovered.saveStatus !== "sending"
    ) {
      continue;
    }
    const recoveredDraftId = recovered.draftId?.trim() ?? "";
    if (
      draftId !== "" &&
      recoveredDraftId !== "" &&
      recoveredDraftId !== draftId
    ) {
      continue;
    }
    const recoveredAnchor = recovered.draftAnchor;
    const matchesIdentity =
      record.localId === draft.localId ||
      (draftId !== "" && recoveredDraftId === draftId);
    const matchesSource =
      draft.assistantUnsaved !== true &&
      draftId === "" &&
      !!anchor &&
      recoveredAnchor?.sourceThreadId === anchor.sourceThreadId &&
      recoveredAnchor.sourceMessageId === anchor.sourceMessageId &&
      recoveredAnchor.seededBy === anchor.seededBy;
    if (matchesIdentity) {
      identityRecovery = record;
      break;
    }
    if (matchesSource && sourceRecovery === null) {
      sourceRecovery = record;
    }
  }
  const record = identityRecovery ?? sourceRecovery;
  if (!record) {
    return null;
  }
  const recovered = restoreComposeDraft(
    record.payload,
    record.editorId,
    record.updatedAt,
    draft,
    record.revision,
    record.files
  );
  return {
    ...recovered,
    draftId: recovered.draftId ?? draft.draftId,
    messageId: recovered.messageId ?? draft.messageId,
  };
};

export const syncUnlinkedBrowserDrafts = async (
  scope: DraftRecoveryScope,
  recovery: ReturnType<typeof draftRecoveryJournal.session>,
  signal: AbortSignal
) => {
  const pending: ComposeDraftState[] = [];
  let synced = false;
  if (!(await recovery.ready())) {
    return { pending, synced };
  }
  const records = await recovery.listRecoverable(scope);
  for (const record of records) {
    signal.throwIfAborted();
    let draft: ComposeDraftState;
    try {
      if (recoverableDraftSchema.parse(JSON.parse(record.payload)).draftId) {
        continue;
      }
      draft = restoreComposeDraft(
        record.payload,
        record.editorId,
        record.updatedAt,
        undefined,
        record.revision,
        record.files
      );
    } catch {
      continue;
    }
    const requiresReview =
      draft.assistantUnsaved === true ||
      draft.sendUncertain === true ||
      draft.holdAttempt === true ||
      draft.heldDraftHasNewerEdits === true ||
      (draft.recoveryMissingFiles?.length ?? 0) > 0;
    if (!requiresReview && !hasComposeDraftContent(draft)) {
      continue;
    }
    if (
      !requiresReview &&
      navigator.onLine &&
      !draft.draftAnchor &&
      !draft.replyContext &&
      getUnresolvedSnippetFields(draft).length === 0 &&
      draft.attachments.length === 0 &&
      draft.inlineImages.length === 0 &&
      !records.some(
        (other) => other.localId === record.localId && other !== record
      )
    ) {
      try {
        await saveComposeDraft(scope.mailboxId, draft, signal);
        await recovery.remove(record);
        synced = true;
        continue;
      } catch {
        signal.throwIfAborted();
      }
    }
    pending.push(draft);
  }
  return { pending, synced };
};
