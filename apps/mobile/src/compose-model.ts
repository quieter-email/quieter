import {
  composeHtmlHasVisibleContent,
  resolveComposeSnippetHtml,
  splitComposeQuote,
  textToComposeBodyHtml,
} from "@quieter/mail/compose/body-html";
import { buildComposeMessageQuotes } from "@quieter/mail/compose/message-quote";
import {
  dedupeAddresses,
  extractMailAddress,
  findInvalidMailAddresses,
  getMailAddressKey,
  getSnippetFieldLabel,
  getSnippetMarkers,
  resolveSnippetVariables,
  splitMailAddressList,
} from "@quieter/mail/compose/schema";
import type { SnippetContextValues } from "@quieter/mail/compose/schema";
import {
  pickReplySenderAddress,
  resolveMailSender,
} from "@quieter/mail/compose/sender";
import { extractMessageIds } from "@quieter/mail/message-id";
import type { MessageListItem } from "@quieter/mail/messages";
import { parseSender } from "@quieter/mail/thread-list";
import type { RouterInputs, RouterOutputs } from "@quieter/orpc-client";
import { randomUUID } from "expo-crypto";

import { readBodyText } from "./reader-content";
import type { Mailbox } from "./sidebar";

export type ComposeDraft = RouterInputs["mail"]["saveDraft"]["draft"];
export type ComposeDelivery = RouterOutputs["mail"]["sendMessage"];
export type ComposeAction = "reply" | "reply-all" | "forward";
export type ComposeTarget =
  | { kind: "new" }
  | { kind: "draft"; draftId: string }
  | { kind: ComposeAction; message: MessageListItem };

type ComposeModel = {
  richText?: boolean;
  recipientsUnavailable?: boolean;
  draft: ComposeDraft;
  quote?: { html: string; text: string };
};

export const getSnippetContext = (mailbox: Mailbox, draft: ComposeDraft) => {
  const sender = resolveMailSender(
    mailbox,
    mailbox.capabilities.canSetSenderName ? draft.senderName : undefined,
    draft.senderAddress?.trim() || mailbox.emailAddress
  );
  const context: SnippetContextValues = { "sender.name": sender.name };
  if (!sender.address.startsWith("*@")) {
    context["sender.email"] = sender.address;
  }
  const { to } = draft.recipients;
  const recipients = splitMailAddressList(to);
  if (recipients.length === 1 && findInvalidMailAddresses(to).length === 0) {
    const recipient = parseSender(recipients[0]);
    context["recipient.email"] = recipient.email;
    if (recipient.name && recipients[0] !== extractMailAddress(recipients[0])) {
      context["recipient.name"] = recipient.name;
    }
  }
  return context;
};

export const getReplyEnvelope = (
  message: MessageListItem,
  mailboxAddress: string,
  senderDomain?: string | null
) => {
  const from = splitMailAddressList(message.from);
  const to = splitMailAddressList(message.to);
  const cc = splitMailAddressList(message.cc);
  const senderAddress = senderDomain
    ? pickReplySenderAddress({
        cc,
        deliveredTo: message.deliveredTo ?? [],
        from: message.from ?? "",
        isOutbound: message.direction === "outbound",
        mailboxAddress,
        senderDomain,
        to,
      }) || undefined
    : undefined;
  const owned = [
    mailboxAddress,
    senderAddress ?? "",
    ...(senderDomain ? (message.deliveredTo ?? []) : []),
  ];
  const ownedKeys = new Set(owned.map(getMailAddressKey));
  const followsOwnMessage = from.some((entry) =>
    ownedKeys.has(getMailAddressKey(entry))
  );
  const replyTo = dedupeAddresses(splitMailAddressList(message.replyTo), owned);
  const ordinaryRecipients = dedupeAddresses(
    followsOwnMessage ? to : from,
    owned
  );
  const primary = replyTo.length > 0 ? replyTo : ordinaryRecipients;
  const toRecipients =
    primary.length > 0 ? primary : dedupeAddresses(to, owned);
  return {
    cc: dedupeAddresses(followsOwnMessage ? cc : [...from, ...to, ...cc], [
      ...owned,
      ...toRecipients,
    ]),
    senderAddress,
    to: toRecipients,
  };
};

export const createComposeModel = (
  target: Exclude<ComposeTarget, { kind: "draft" }>,
  mailboxAddress: string,
  senderDomain?: string | null
): ComposeModel => {
  const draft: ComposeDraft = {
    attachments: [],
    bodyHtml: "",
    bodyText: "",
    inlineImages: [],
    localId: randomUUID(),
    recipients: { bcc: "", cc: "", to: "" },
    saveStatus: "idle",
    subject: "",
    updatedAt: Date.now(),
  };
  if (target.kind === "new") {
    return { draft };
  }

  const { kind, message } = target;
  const forward = kind === "forward";
  const { to, cc, senderAddress } = getReplyEnvelope(
    message,
    mailboxAddress,
    senderDomain
  );
  const messageHeaderId = message.messageHeaderId?.trim() || undefined;
  const references = [
    ...new Set([
      ...extractMessageIds(message.references),
      ...(messageHeaderId === undefined ? [] : [messageHeaderId]),
    ]),
  ];
  const sourceSubject = message.subject?.trim() ?? "";
  const prefix = forward ? "Fwd:" : "Re:";
  const subject = (forward ? /^fwd?:/iu : /^re:/iu).test(sourceSubject)
    ? sourceSubject
    : `${prefix} ${sourceSubject}`.trim();
  const quotes = buildComposeMessageQuotes({
    ...message,
    bodyText: readBodyText(message),
  });
  return {
    draft: {
      ...draft,
      attachments: forward
        ? (message.attachments ?? []).map((attachment) => ({
            gmailAttachmentId: attachment.attachmentId,
            id: randomUUID(),
            isInline: false,
            mimeType: attachment.mimeType,
            name: attachment.fileName,
            size: attachment.size,
            sourceMessageId: message.id,
          }))
        : [],
      draftAnchor: {
        seededBy: kind,
        sourceMessageHeaderId: messageHeaderId,
        sourceMessageId: message.id,
        sourceThreadId: message.threadId,
      },
      inlineImages: (message.inlineImages ?? []).map((image) => ({
        contentId: image.contentId,
        gmailAttachmentId: image.attachmentId,
        id: randomUUID(),
        isInline: true,
        mimeType: image.mimeType,
        name: image.fileName,
        size: image.size,
        sourceMessageId: message.id,
      })),
      recipients: {
        bcc: "",
        cc: kind === "reply-all" ? cc.join(", ") : "",
        to: forward ? "" : to.join(", "),
      },
      replyContext: forward
        ? null
        : { messageHeaderId, references, threadId: message.threadId },
      senderAddress,
      subject,
    },
    quote: forward
      ? { html: quotes.forwardHtml, text: quotes.forwardText }
      : { html: quotes.replyHtml, text: quotes.replyText },
  };
};

export const restoreComposeModel = (
  saved: RouterOutputs["mail"]["getDraft"]
): ComposeModel => {
  const savedText = saved.bodyText || readBodyText(saved);
  const split =
    saved.draftAnchor && saved.bodyHtml
      ? splitComposeQuote(saved.bodyHtml, savedText)
      : undefined;
  const bodyHtml = split?.bodyHtml ?? saved.bodyHtml;
  const bodyText = split?.bodyText ?? savedText;
  return {
    draft: {
      ...saved,
      bodyHtml,
      bodyText,
      localId: randomUUID(),
      saveStatus: "saved",
      updatedAt: Date.now(),
    },
    quote: split?.quote,
    recipientsUnavailable:
      "recipientsUnavailable" in saved && saved.recipientsUnavailable,
    richText:
      !!bodyHtml &&
      bodyHtml !== textToComposeBodyHtml(bodyText) &&
      composeHtmlHasVisibleContent(bodyHtml),
  };
};

export const copyComposeDraft = (draft: ComposeDraft): ComposeDraft => {
  const preserveSource = <T extends { sourceMessageId?: string }>(
    asset: T
  ) => ({
    ...asset,
    sourceMessageId: asset.sourceMessageId ?? draft.messageId ?? undefined,
  });
  return {
    ...draft,
    attachments: draft.attachments.map(preserveSource),
    baseRevision: undefined,
    draftId: undefined,
    followUpReminder: draft.followUpReminder && {
      ...draft.followUpReminder,
      requestId: randomUUID(),
    },
    inlineImages: draft.inlineImages.map(preserveSource),
    lastSavedAt: undefined,
    localId: randomUUID(),
    messageId: undefined,
    saveStatus: "dirty",
    sendOperationId: undefined,
    updatedAt: Date.now(),
  };
};

export const composePayload = (
  draft: ComposeDraft,
  original: ComposeModel,
  mailbox: Mailbox,
  mode: "draft" | "send"
): ComposeDraft => {
  const { quote } = original;
  const keepHtml =
    !!draft.bodyHtml && draft.bodyText === original.draft.bodyText;
  const bodyHtml = keepHtml
    ? draft.bodyHtml
    : textToComposeBodyHtml(draft.bodyText);
  const source = {
    bodyHtml: quote ? (bodyHtml || "<p><br></p>") + quote.html : bodyHtml,
    bodyText: draft.bodyText + (quote?.text ?? ""),
  };
  // A legacy reply without a separable quote can contain markers from the sender.
  if (draft.draftAnchor && !quote) {
    return { ...draft, ...source };
  }
  const markers = getSnippetMarkers(draft.bodyText);
  if (!markers.length) {
    return { ...draft, ...source };
  }
  const context = getSnippetContext(mailbox, draft);
  const values =
    mode === "draft"
      ? Object.fromEntries(
          markers.map(({ key }) => [key, `[${getSnippetFieldLabel(key)}]`])
        )
      : {};
  const { text } = resolveSnippetVariables(draft.bodyText, context, values);
  const html = keepHtml
    ? resolveComposeSnippetHtml(bodyHtml, context, values)
    : textToComposeBodyHtml(text);
  return {
    ...draft,
    bodyHtml: html + (quote?.html ?? ""),
    bodyText: text + (quote?.text ?? ""),
    snippetSource: source,
  };
};
