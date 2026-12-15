import { getThreadLabelIds } from "@quieter/app/lib/gmail/thread-list";
import { isMessageInMailbox } from "@quieter/app/lib/mail";
import type { MailboxCategory, MessageListItem } from "@quieter/app/lib/mail";
import {
  getMailConversationFolder,
  MAILBOX_LABELS,
} from "@quieter/mail/messages";

export const resolveMessageMailbox = (
  messages: MessageListItem[],
  messageId: string
): MailboxCategory => {
  const target = messages.find((message) => message.id === messageId);
  if (!target) {
    return "inbox";
  }
  const folder = getMailConversationFolder(target);
  if (folder === "trash" || folder === "spam") {
    return folder;
  }
  if (isMessageInMailbox(target, "sent")) {
    return "sent";
  }
  if (messages.some((message) => isMessageInMailbox(message, "later"))) {
    return "later";
  }
  if (getThreadLabelIds(messages).includes(MAILBOX_LABELS.inbox)) {
    return "inbox";
  }
  return isMessageInMailbox(target, "done") ? "done" : "inbox";
};
