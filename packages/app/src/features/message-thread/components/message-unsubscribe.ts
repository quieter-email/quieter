export {
  getMessageUnsubscribeTarget,
  messageUnsubscribeLabels,
} from "@quieter/mail/unsubscribe";
export type { MessageUnsubscribeTarget } from "@quieter/mail/unsubscribe";

export const openUnsubscribeUrl = (url: string) => {
  const openedWindow = window.open(url, "_blank", "noopener,noreferrer");
  if (openedWindow) {
    openedWindow.opener = null;
  }
};
