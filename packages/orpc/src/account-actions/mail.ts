import { call, ORPCError, unlazy } from "@orpc/server";
import { managedMailboxRuleDefinitionSchema } from "@quieter/mail/mailbox-organization";
import { buildReplyContext } from "@quieter/mail/message-id";
import { getMessageWebUrl, MAILBOX_LABELS } from "@quieter/mail/messages";
import { MAX_SEND_PAYLOAD_BYTES } from "@quieter/mail/send";
import { z } from "zod";

import type { OrpcContext } from "../context";
import { mailAgentInputs, quickActionInputs } from "../mail-agent/contracts";
import { mailInputSchemas } from "../mail/inputs";
import {
  orderManagedRules,
  getManagedRuleSetRevision,
} from "../managed-mail/rules/snapshot";
import { parseActionInput } from "./catalog";

export const listThreadsInputSchema = mailInputSchemas.listThreads.extend({
  category: mailInputSchemas.listThreads.shape.category.default("inbox"),
});

export const composeFields = new Map([
  ["mail.saveDraft", "draft"],
  ["mail.sendDraft", "draft"],
  ["mail.sendMessage", "message"],
  ["scheduledSends.create", "message"],
]);

const attachmentFileSchema = z.object({
  base64: z.base64().max(MAX_SEND_PAYLOAD_BYTES),
});

const attachmentSchema = z.looseObject({
  file: attachmentFileSchema.optional(),
  id: z.string().optional(),
  isInline: z.boolean().optional(),
  mimeType: z.string(),
  name: z.string(),
});

const recipientListSchema = z.union(
  [
    z.string(),
    z.array(z.string()).transform((addresses) => addresses.join(", ")),
  ],
  { error: "Provide an address string or an array of address strings." }
);

export const composeRecipientsSchema = z.object({
  bcc: recipientListSchema.default(""),
  cc: recipientListSchema.default(""),
  to: recipientListSchema,
});

const composeFilesSchema = z.looseObject({
  attachments: z.array(attachmentSchema).default([]),
  bodyHtml: z.string().optional(),
  bodyText: z.string().optional(),
  draftId: z.string().nullish(),
  inlineImages: z.array(attachmentSchema).default([]),
  localId: z.string().min(1).optional(),
  recipients: composeRecipientsSchema,
  saveStatus: z.string().default("idle"),
  sendOperationId: z.uuid().optional(),
  subject: z.string(),
  updatedAt: z.number().optional(),
});

const draftFilesSchema = composeFilesSchema.extend({
  recipients: composeRecipientsSchema.partial({ to: true }).optional(),
  subject: z.string().optional(),
});

const decodeAttachment = (
  { file, isInline, ...attachment }: z.infer<typeof attachmentSchema>,
  kind: "attachment" | "inline",
  index: number
) => {
  const inline = isInline ?? (kind === "attachment" ? false : undefined);
  const metadata = {
    ...attachment,
    id: attachment.id ?? `${kind}-${index + 1}`,
    ...(inline === undefined ? {} : { isInline: inline }),
  };
  if (file === undefined) {
    return { ...metadata, file };
  }
  const bytes = Uint8Array.fromBase64(file.base64);
  return {
    ...metadata,
    file: new File([bytes], attachment.name, { type: attachment.mimeType }),
    size: bytes.byteLength,
  };
};

const preparedDraftPreviewSchema = z.looseObject({
  attachments: z
    .array(z.looseObject({ file: z.unknown().optional() }))
    .optional(),
  inlineImages: z
    .array(z.looseObject({ file: z.unknown().optional() }))
    .optional(),
  updatedAt: z.number().optional(),
});

export const previewPreparedMailInput = (action: string, input: unknown) => {
  const field = composeFields.get(action);
  if (field === undefined) {
    return input;
  }
  const fields = z.record(z.string(), z.unknown()).parse(input);
  const {
    attachments,
    inlineImages,
    updatedAt: _updatedAt,
    ...message
  } = preparedDraftPreviewSchema.parse(fields[field]);
  return {
    ...fields,
    [field]: {
      ...message,
      attachments: attachments?.map(({ file: _file, ...rest }) => rest) ?? [],
      inlineImages: inlineImages?.map(({ file: _file, ...rest }) => rest) ?? [],
    },
  };
};

export const prepareMailInput = (
  action: string,
  input: Record<string, unknown>
): { input: Record<string, unknown>; preview?: Record<string, unknown> } => {
  const field = composeFields.get(action);
  if (field === undefined) {
    return { input };
  }

  const saving = action === "mail.saveDraft";
  const schema = saving ? draftFilesSchema : composeFilesSchema;
  const message = parseActionInput(schema, input[field], field);
  if (input.replyContext !== undefined) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Move input.replyContext into input.${field}.replyContext.`,
    });
  }
  if (input.sendOperationId !== undefined) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Move input.sendOperationId into input.${field}.sendOperationId. Reuse the same UUID for retries.`,
    });
  }
  if (
    input.replyToMessageId !== undefined ||
    message.replyToMessageId !== undefined
  ) {
    const path =
      input.replyToMessageId === undefined
        ? `${field}.replyToMessageId`
        : "replyToMessageId";
    throw new ORPCError("BAD_REQUEST", {
      message: `input.${path} is unsupported. Copy the parent message's replyContext from mail.getThread into input.${field}.replyContext.`,
    });
  }
  const { bodyHtml, bodyText, draftId, recipients, subject, sendOperationId } =
    message;
  const updating = saving && Boolean(draftId);
  if (updating && (recipients?.to === undefined || subject === undefined)) {
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Provide input.draft.recipients.to and input.draft.subject when updating a draft.",
    });
  }
  if (
    (!saving || updating) &&
    bodyText === undefined &&
    bodyHtml === undefined
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Provide input.${field}.bodyText, input.${field}.bodyHtml, or both.`,
    });
  }
  if (!saving && sendOperationId === undefined) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Set input.${field}.sendOperationId to a UUID. Reuse the same UUID for retries.`,
    });
  }
  const localId = message.localId ?? sendOperationId;
  if (localId === undefined) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Set input.draft.localId. Reuse it when retrying a save.",
    });
  }

  const attachments = message.attachments.map((attachment, index) =>
    decodeAttachment(attachment, "attachment", index)
  );
  const inlineImages = message.inlineImages.map((attachment, index) =>
    decodeAttachment(attachment, "inline", index)
  );
  const compose = {
    ...message,
    bodyHtml: bodyHtml ?? "",
    bodyText: bodyText ?? "",
    recipients: { bcc: "", cc: "", ...recipients, to: recipients?.to ?? "" },
    subject: subject ?? "",
  };
  const preview = {
    ...input,
    [field]: {
      ...compose,
      attachments: attachments.map(
        ({ file: _file, ...reference }) => reference
      ),
      inlineImages: inlineImages.map(
        ({ file: _file, ...reference }) => reference
      ),
    },
  };
  return {
    input: {
      ...input,
      [field]: {
        ...compose,
        attachments,
        inlineImages,
        localId,
        updatedAt: message.updatedAt ?? Date.now(),
      },
    },
    preview,
  };
};

const mailChangeInput = z.object({
  command: z.object({
    addIds: z.array(z.string()).optional(),
    destination: z.string().optional(),
    kind: z.string(),
  }),
  targets: z.array(z.object({ messageIds: z.array(z.string()) })),
});
const destructiveLabelInput = z.object({
  addLabelIds: z.array(z.string()).optional(),
});

export const movesMailToSpam = (action: string, input: unknown): boolean => {
  if (action === "mail.applyChanges") {
    const { command } = mailChangeInput.parse(input);
    return (
      (command.kind === "move" && command.destination === "spam") ||
      (command.kind === "set-labels" &&
        command.addIds?.includes("SPAM") === true)
    );
  }
  return (
    destructiveLabelInput.parse(input).addLabelIds?.includes("SPAM") === true
  );
};

export const getMailDeleteEffect = (action: string, input: unknown) => {
  if (action === "mail.applyChanges") {
    const { command, targets } = mailChangeInput.parse(input);
    if (command.kind === "delete-permanently") {
      // Nothing can bring it back, so even one message needs a confirmation.
      return "bulk_delete";
    }
    const trashesMail =
      (command.kind === "move" && command.destination === "trash") ||
      (command.kind === "set-labels" &&
        command.addIds?.includes("TRASH") === true);
    if (trashesMail) {
      const count = targets.reduce(
        (sum, target) => sum + target.messageIds.length,
        0
      );
      return count >= 10 ? "bulk_delete" : "delete";
    }
  } else {
    const { addLabelIds } = destructiveLabelInput.parse(input);
    if (addLabelIds?.includes("TRASH") === true) {
      return action === "mail.updateThreadLabels" ? "bulk_delete" : "delete";
    }
  }
  return null;
};

export const backfillScopeSchema = z.object({
  mailboxId: z.string(),
  retryBackfillId: z.string().optional(),
  ruleId: z.string(),
});
export const managedRuleBackfillPreviewSchema = z.object({
  count: z.number().int().nonnegative(),
  definition: managedMailboxRuleDefinitionSchema,
  estimatedEffectCount: z.number(),
  estimatedForwardCount: z.number(),
  revision: z.string(),
  syncedOnly: z.boolean().optional(),
  threadCount: z.number(),
});
const ruleInputSchema = z.object({
  definition: managedMailboxRuleDefinitionSchema,
});

export const previewManagedRuleChange = async (
  action:
    | "mail.deleteManagedRule"
    | "mail.reorderManagedRules"
    | "mail.setManagedRuleEnabled"
    | "mail.updateManagedRule",
  input: unknown,
  context: OrpcContext
) => {
  const { appRouter } = await import("../routers");
  const { default: mail } = await unlazy(appRouter.mail);
  const procedure = {
    "mail.deleteManagedRule": mail.deleteManagedRule,
    "mail.reorderManagedRules": mail.reorderManagedRules,
    "mail.setManagedRuleEnabled": mail.setManagedRuleEnabled,
    "mail.updateManagedRule": mail.updateManagedRule,
  }[action];
  const schema = procedure["~orpc"].inputSchema;
  if (!schema) {
    throw new Error("Missing mailbox rule input schema.");
  }
  const scope = schema.parse(input);
  const current = await call(
    mail.listManagedRules,
    { mailboxId: scope.mailboxId },
    { context, signal: context.signal }
  );
  const ruleSetRevision = getManagedRuleSetRevision(current);
  const rules = current.map((rule, index) => ({
    ...managedMailboxRuleDefinitionSchema.parse(rule),
    id: rule.id,
    previousPosition: index + 1,
    revision: rule.revision,
  }));
  if ("ruleIds" in scope) {
    return {
      ...scope,
      ruleSetRevision,
      rules: orderManagedRules(rules, scope.ruleIds).map((rule, index) => ({
        ...rule,
        position: index + 1,
      })),
    };
  }
  const selected = current.find((rule) => rule.id === scope.ruleId);
  if (!selected || selected.revision !== scope.expectedRevision) {
    throw new ORPCError("CONFLICT", {
      message:
        "The rule changed. Check mail.listManagedRules before trying again.",
    });
  }
  if ("enabled" in scope && scope.enabled === true && selected.disabledReason) {
    throw new ORPCError("CONFLICT", { message: selected.disabledReason });
  }
  return {
    ...scope,
    currentRules: rules,
    ruleSetRevision,
    ...("enabled" in scope && {
      definition: managedMailboxRuleDefinitionSchema.parse({
        ...selected,
        enabled: scope.enabled,
      }),
    }),
  };
};

export const previewSavedAutomationChange = async (
  action: "mailAgent.activate" | "mailAgent.retry",
  input: unknown,
  context: OrpcContext
) => {
  const { appRouter } = await import("../routers");
  const options = { context, signal: context.signal };
  const { default: agent } = await unlazy(appRouter.mailAgent);
  if (action === "mailAgent.activate") {
    const scope = mailAgentInputs.activate.parse(input);
    const settings = await call(
      agent.get,
      { mailboxId: scope.mailboxId },
      options
    );
    const revision = [settings.active, settings.draft].find(
      (item) => item?.id === scope.revisionId
    );
    if (!revision || settings.setting.version !== scope.version) {
      throw new ORPCError("CONFLICT", {
        message: "The action changed. Check mailAgent.get before trying again.",
      });
    }
    return {
      ...scope,
      capabilities: revision.capabilities,
      specification: revision.specification,
    };
  }
  const scope = quickActionInputs.retry.parse(input);
  const { actions } = await call(
    agent.list,
    { mailboxId: scope.mailboxId },
    options
  );
  const saved = actions.find(({ id }) => id === scope.actionId);
  if (saved?.status?.canRetry !== true || saved.status.id !== scope.runId) {
    throw new ORPCError("CONFLICT", {
      message:
        "This run cannot be retried. Check mailAgent.list for its latest status.",
    });
  }
  return {
    ...scope,
    capabilities: saved.retryTools,
    instruction: saved.instruction,
    messageId: saved.status.messageId,
    restrictions: saved.restrictions,
    threadId: saved.status.threadId,
    trigger: saved.trigger,
    version: saved.version,
  };
};

export const getMailChangePolicy = (action: string, input: unknown) => {
  if (action === "mailAgent.run") {
    const { repeatRunId } = z
      .object({ repeatRunId: z.string().optional() })
      .parse(input);
    return repeatRunId ? "automation" : "write";
  }
  if (
    action === "mail.createManagedRule" ||
    action === "mail.startManagedRuleBackfill"
  ) {
    const { definition } = ruleInputSchema.parse(input);
    const changesDelivery =
      definition.enabled &&
      definition.actions?.some(
        (ruleAction) =>
          ruleAction.kind === "forward" ||
          (ruleAction.kind === "move" && ruleAction.destination !== "inbox") ||
          (ruleAction.kind === "set-labels" &&
            ruleAction.addIds.includes("TRASH"))
      );
    return changesDelivery === true ? "automation" : "write";
  }
  if (action === "connectors.disconnect") {
    const { connectionId } = z
      .object({ connectionId: z.string().optional() })
      .parse(input);
    return connectionId === undefined ? "bulk_delete" : "delete";
  }
  return getMailDeleteEffect(action, input) ?? "write";
};

const mailResultsSchema = z.looseObject({
  items: z.array(z.unknown()).optional(),
  messages: z.array(z.unknown()).optional(),
});
const messageReferenceSchema = z.looseObject({
  draftId: z.string().optional(),
  id: z.string().optional(),
  inReplyTo: z.string().optional(),
  labelIds: z.array(z.string()).optional(),
  messageHeaderId: z.string().optional(),
  messageId: z.string().optional(),
  references: z.string().optional(),
  threadId: z.string().optional(),
});

const replyInputSchema = z.object({
  replyContext: z.object({ threadId: z.string() }),
});
const sentMessageReferenceSchema = z.looseObject({
  id: z.string().min(1),
  threadId: z.string().min(1),
});

export const withMailLinks = (
  action: string,
  input: Record<string, unknown>,
  result: unknown,
  webOrigin: string
) => {
  const { mailboxId } = input;
  if (typeof mailboxId !== "string") {
    return result;
  }

  if (
    action === "mail.sendMessage" ||
    action === "mail.sendDraft" ||
    action === "mail.getComposeSendStatus"
  ) {
    const field = composeFields.get(action);
    const requestedThreadId =
      field &&
      replyInputSchema.safeParse(input[field]).data?.replyContext.threadId;
    const reference = sentMessageReferenceSchema.safeParse(result);
    if (!reference.success) {
      return result;
    }
    const { id, threadId } = reference.data;
    return {
      ...reference.data,
      ...(requestedThreadId
        ? {
            replyThread: {
              matchesRequestedThread: requestedThreadId === threadId,
              requestedThreadId,
            },
          }
        : {}),
      webUrl: getMessageWebUrl(webOrigin, {
        mailbox: "sent",
        mailboxId,
        messageId: id,
        threadId,
      }),
    };
  }

  if (
    action !== "mail.listThreads" &&
    action !== "mail.getThread" &&
    action !== "search.history"
  ) {
    return result;
  }
  const parsed = mailResultsSchema.safeParse(result);
  if (!parsed.success) {
    return result;
  }

  const resultField = action === "search.history" ? "items" : "messages";
  const messages = parsed.data[resultField];
  if (messages === undefined) {
    return result;
  }
  return {
    ...parsed.data,
    [resultField]: messages.map((message) => {
      const reference = messageReferenceSchema.safeParse(message);
      if (!reference.success) {
        return message;
      }
      const { id, messageId = id, threadId = input.threadId } = reference.data;
      if (typeof threadId !== "string" || messageId === undefined) {
        return message;
      }
      return {
        ...reference.data,
        ...(action === "mail.getThread"
          ? {
              replyContext: buildReplyContext(
                { ...reference.data, threadId },
                {
                  useInReplyTo:
                    Boolean(reference.data.draftId) ||
                    reference.data.labelIds?.includes(MAILBOX_LABELS.drafts) ===
                      true,
                }
              ),
            }
          : {}),
        webUrl: getMessageWebUrl(webOrigin, { mailboxId, messageId, threadId }),
      };
    }),
  };
};

export const serializeMailAttachment = async (
  result: unknown,
  input: Record<string, unknown>,
  webOrigin: string,
  maxInlineBytes = Math.floor(MAX_SEND_PAYLOAD_BYTES * 0.75)
) => {
  const attachment = z
    .object({
      attachmentId: z.string(),
      file: z.instanceof(File),
      size: z.number(),
    })
    .parse(result);
  const { attachmentId, file, size } = attachment;
  const metadata = { attachmentId, mimeType: file.type, name: file.name, size };
  if (file.size > maxInlineBytes) {
    const url = new URL("/", webOrigin);
    url.search = new URLSearchParams({
      mailboxId: String(input.mailboxId),
      messageId: String(input.messageId),
      ...(typeof input.threadId === "string"
        ? { threadId: input.threadId }
        : {}),
    }).toString();
    return { ...metadata, status: "download_in_quieter", webUrl: url.href };
  }
  return {
    ...metadata,
    base64: new Uint8Array(await file.arrayBuffer()).toBase64(),
  };
};
