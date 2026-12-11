import { textToComposeBodyHtml } from "@quieter/mail/compose/body-html";
import { buildComposeMessageQuotes } from "@quieter/mail/compose/message-quote";
import {
  getMailAddressKey,
  splitMailAddressList,
} from "@quieter/mail/compose/schema";
import { pickReplySenderAddress } from "@quieter/mail/compose/sender";
import { extractMessageIds } from "@quieter/mail/message-id";
import type { MessageListItem } from "@quieter/mail/messages";
import type { RouterInputs, RouterOutputs } from "@quieter/orpc-client";
import { randomUUID } from "expo-crypto";

import { readBodyText } from "./reader-content";

export type ComposeDraft = RouterInputs["mail"]["saveDraft"]["draft"];
export type ComposeDelivery = RouterOutputs["mail"]["sendMessage"];
export type ComposeAction = "reply" | "reply-all" | "forward";
export type ComposeTarget =
  | { kind: "new" }
  | { kind: "draft"; draftId: string }
  | { kind: ComposeAction; message: MessageListItem };

type ComposeModel = {
  draft: ComposeDraft;
  quote?: { html: string; text: string };
};

const uniqueExternalAddresses = (
  addresses: string[],
  excluded: ReadonlySet<string>
) => [
  ...new Map(
    addresses
      .filter((entry) => !excluded.has(getMailAddressKey(entry)))
      .map((entry) => [getMailAddressKey(entry), entry])
  ).values(),
];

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
  const owned = new Set(
    [
      mailboxAddress,
      senderAddress ?? "",
      ...(senderDomain ? (message.deliveredTo ?? []) : []),
    ].map(getMailAddressKey)
  );
  const followsOwnMessage = from.some((entry) =>
    owned.has(getMailAddressKey(entry))
  );
  const replyTo = uniqueExternalAddresses(
    splitMailAddressList(message.replyTo),
    owned
  );
  const ordinaryRecipients = uniqueExternalAddresses(
    followsOwnMessage ? to : from,
    owned
  );
  const primary = replyTo.length > 0 ? replyTo : ordinaryRecipients;
  const toRecipients =
    primary.length > 0 ? primary : uniqueExternalAddresses(to, owned);
  const excludeFromCc = new Set([
    ...owned,
    ...toRecipients.map(getMailAddressKey),
  ]);
  return {
    cc: uniqueExternalAddresses(
      followsOwnMessage ? cc : [...from, ...to, ...cc],
      excludeFromCc
    ),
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
): ComposeModel => ({
  draft: {
    ...saved,
    bodyText: readBodyText(saved),
    localId: randomUUID(),
    saveStatus: "saved",
    updatedAt: Date.now(),
  },
});

export const composePayload = (
  draft: ComposeDraft,
  original: ComposeModel
): ComposeDraft => {
  const { quote } = original;
  if (quote) {
    return {
      ...draft,
      bodyHtml:
        (textToComposeBodyHtml(draft.bodyText) || "<p><br></p>") + quote.html,
      bodyText: draft.bodyText + quote.text,
    };
  }
  if (draft.bodyText === original.draft.bodyText) {
    return draft;
  }
  return { ...draft, bodyHtml: textToComposeBodyHtml(draft.bodyText) };
};
