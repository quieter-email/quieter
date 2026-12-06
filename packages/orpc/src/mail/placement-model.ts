import {
  isInboxPlacementMessage,
  MAILBOX_LABELS,
} from "@quieter/mail/messages";

export type PlacementMessage = {
  id: string;
  threadId: string;
  receivedAt: number;
  placement: "inbox" | "done" | "protected";
};

export const getGmailMessagePlacement = (
  message: { labelIds?: readonly string[] },
  includeSentInbox: boolean
): PlacementMessage["placement"] => {
  const isSent = message.labelIds?.includes(MAILBOX_LABELS.sent) === true;
  if ((!isSent || includeSentInbox) && isInboxPlacementMessage(message)) {
    return "inbox";
  }
  if (
    isSent ||
    message.labelIds?.some((label) =>
      ["DRAFT", "SPAM", "TRASH"].includes(label)
    ) === true
  ) {
    return "protected";
  }
  return "done";
};

export const resolvePlacementMessageIds = (input: {
  messages: PlacementMessage[];
  placement: "done" | "inbox";
  threadId: string;
  requestedMessageIds: string[];
}): string[] | null => {
  const messages = input.messages.toSorted(
    (left, right) =>
      left.receivedAt - right.receivedAt || left.id.localeCompare(right.id)
  );
  const requestedIds = new Set(input.requestedMessageIds);
  if (
    requestedIds.size === 0 ||
    ![...requestedIds].every((id) =>
      messages.some(
        (message) => message.id === id && message.threadId === input.threadId
      )
    )
  ) {
    return null;
  }
  const lastAnchorIndex = messages.findLastIndex((message) =>
    requestedIds.has(message.id)
  );
  const sourcePlacement = input.placement === "done" ? "inbox" : "done";
  return messages
    .slice(0, lastAnchorIndex + 1)
    .flatMap((message) =>
      message.threadId === input.threadId &&
      message.placement === sourcePlacement
        ? [message.id]
        : []
    );
};
