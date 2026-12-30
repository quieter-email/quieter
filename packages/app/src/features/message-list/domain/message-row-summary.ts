import type { MailboxCategory, MessageListItem } from "@quieter/app/lib/mail";
import {
  dedupeAddresses,
  splitMailAddressList,
} from "@quieter/mail/compose/schema";
import { parseSender } from "@quieter/mail/thread-list";

const actionLabels = {
  forward: { drafts: "Forward", sent: "Forwarded" },
  reply: { drafts: "Reply", sent: "Replied" },
} as const;

const getMessageAction = (
  message: MessageListItem,
  subject: string
): keyof typeof actionLabels | undefined => {
  const seededBy = message.draftAnchor?.seededBy;
  if (seededBy) {
    return seededBy === "forward" ? "forward" : "reply";
  }
  if (/^fwd?:/iu.test(subject)) {
    return "forward";
  }
  if (message.inReplyTo?.trim() || /^re:/iu.test(subject)) {
    return "reply";
  }
  return undefined;
};

export const getMessageRowSummary = (
  message: MessageListItem,
  mailbox: MailboxCategory
) => {
  const subject = message.subject?.trim() || "(No subject)";
  if (mailbox !== "sent" && mailbox !== "drafts") {
    const sender = parseSender(message.from);
    const label = sender.name || sender.email || sender.display;
    return {
      avatar: message.senderAvatarUrls,
      avatarLabel: label,
      email: sender.name ? sender.email : "",
      label,
      subject,
    };
  }

  const addresses = dedupeAddresses([
    ...splitMailAddressList(message.to),
    ...splitMailAddressList(message.cc),
  ]);
  const recipients = (
    addresses.length ? addresses : splitMailAddressList(message.bcc)
  ).map(parseSender);
  const [first] = recipients;
  const avatarLabel = first?.name || first?.email || first?.display || "?";
  const label =
    recipients
      .map(
        ({ name, email, display }) =>
          (recipients.length > 1 ? name.split(/[,\s]+/u)[0] : name) ||
          email ||
          display
      )
      .join(", ") || "No recipients";
  const action = getMessageAction(message, subject);
  return {
    action,
    actionLabel: action && actionLabels[action][mailbox],
    avatarLabel,
    email: recipients
      .map(({ email }) => email)
      .filter(Boolean)
      .join(", "),
    label,
    subject: subject.replace(/^(?:re|fwd?):\s*/iu, "") || "(No subject)",
  };
};

export type MessageRowSummary = ReturnType<typeof getMessageRowSummary>;
