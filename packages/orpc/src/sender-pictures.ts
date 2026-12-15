import { db } from "@quieter/database/client";
import { mailbox, profilePicture, user } from "@quieter/database/schema";
import { getMailAddressKey } from "@quieter/mail/compose/schema";
import { MAILBOX_LABELS } from "@quieter/mail/messages";
import type { MessageListItem } from "@quieter/mail/messages";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { MailboxListItem } from "./mailbox/types";

const accountPicture = alias(profilePicture, "accountPicture");

const mailboxPictures = (addresses: string[]) =>
  db
    .select({
      address: mailbox.emailAddress,
      pictureId: sql<
        string | null
      >`coalesce(${profilePicture.id}, ${accountPicture.id})`,
    })
    .from(mailbox)
    .leftJoin(profilePicture, eq(profilePicture.mailboxId, mailbox.id))
    .leftJoin(
      accountPicture,
      eq(
        accountPicture.userId,
        sql`coalesce(${mailbox.ownerUserId}, ${mailbox.managedOwnerUserId})`
      )
    )
    .where(inArray(mailbox.emailAddress, addresses));

export const attachMailboxPictures = async (mailboxes: MailboxListItem[]) => {
  const addresses = mailboxes.flatMap((item) =>
    item.provider === "api" ? [] : [item.emailAddress]
  );
  if (!addresses.length) {
    return;
  }
  const pictures = await mailboxPictures(addresses);
  const byAddress = new Map(
    pictures.map(({ address, pictureId }) => [address, pictureId])
  );
  for (const item of mailboxes) {
    const pictureId = byAddress.get(item.emailAddress);
    if (pictureId) {
      item.pictureId = pictureId;
    }
  }
};

export const attachSenderPictures = async (
  messages: readonly MessageListItem[]
) => {
  const senders = new Map<MessageListItem, string>();
  for (const message of messages) {
    if (
      message.from &&
      !message.draftId &&
      message.labelIds?.includes(MAILBOX_LABELS.drafts) !== true &&
      (message.senderDomainAuthenticated === true ||
        message.direction === "outbound" ||
        message.labelIds?.includes(MAILBOX_LABELS.sent) === true)
    ) {
      senders.set(message, getMailAddressKey(message.from));
    }
  }
  if (!senders.size) {
    return;
  }
  const addresses = [...new Set(senders.values())];
  const pictures = await mailboxPictures(addresses).unionAll(
    db
      .select({ address: user.email, pictureId: profilePicture.id })
      .from(user)
      .innerJoin(profilePicture, eq(profilePicture.userId, user.id))
      .leftJoin(mailbox, eq(mailbox.emailAddress, user.email))
      .where(
        and(
          inArray(user.email, addresses),
          eq(user.emailVerified, true),
          isNull(mailbox.id)
        )
      )
  );
  const byAddress = new Map(
    pictures.map(({ address, pictureId }) => [address, pictureId])
  );
  for (const [message, address] of senders) {
    const pictureId = byAddress.get(address);
    if (pictureId) {
      message.senderAvatarUrls = {
        dark: message.senderAvatarUrls?.dark ?? "",
        light: message.senderAvatarUrls?.light ?? "",
        pictureId,
      };
    }
  }
};
