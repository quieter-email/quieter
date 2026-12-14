import type { MessageListItem } from "@quieter/app/lib/mail";

export type MessageUnsubscribeTarget =
  | { kind: "request" }
  | { kind: "confirming" }
  | {
      kind: "url";
      url: string;
    };

export const messageUnsubscribeLabels = {
  confirming: "Check unsubscribe request",
  request: "Unsubscribe",
  url: "Open unsubscribe page",
} as const;

export const getMessageUnsubscribeTarget = (
  message: MessageListItem
): MessageUnsubscribeTarget | null => {
  if (message.unsubscribeStatus === "requested") {
    return null;
  }
  if (message.unsubscribeStatus === "confirming") {
    return { kind: "confirming" };
  }
  if (message.unsubscribeOneClick === true || message.unsubscribeMailto) {
    return { kind: "request" };
  }

  if (
    message.unsubscribeUrl !== null &&
    message.unsubscribeUrl !== undefined &&
    message.unsubscribeUrl !== ""
  ) {
    return {
      kind: "url",
      url: message.unsubscribeUrl,
    };
  }

  return null;
};

export const openUnsubscribeUrl = (url: string) => {
  const openedWindow = window.open(url, "_blank", "noopener,noreferrer");
  if (openedWindow) {
    openedWindow.opener = null;
  }
};
