import { z } from "zod";

import { extractMailAddress, splitMailAddressList } from "./compose/schema";
import type { MessageHeader, MessageListItem } from "./messages";

export const ONE_CLICK_UNSUBSCRIBE = "List-Unsubscribe=One-Click";
export const ONE_CLICK_UNSUBSCRIBE_PATTERN =
  /^\s*List-Unsubscribe\s*=\s*One-Click\s*$/iu;

export const getUnsubscribeKey = (
  headers: readonly MessageHeader[]
): string | undefined => {
  const listIds = headers.filter(
    (header) => header.name.toLowerCase() === "list-id"
  );
  if (listIds.length === 1) {
    const match =
      /^[^<>\r\n]*<(?<id>[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)+)>\s*$/iu.exec(
        listIds[0].value.replaceAll(/\r?\n[ \t]+/gu, " ").trim()
      );
    if (match?.groups?.id) {
      return `list:${match.groups.id.toLowerCase()}`;
    }
  }
  const senders = headers.filter(
    (header) => header.name.toLowerCase() === "from"
  );
  if (senders.length !== 1) {
    return undefined;
  }
  const addresses = splitMailAddressList(senders[0].value);
  if (addresses.length !== 1) {
    return undefined;
  }
  const address = extractMailAddress(addresses[0]).toLowerCase();
  return z.email().safeParse(address).success ? `sender:${address}` : undefined;
};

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
