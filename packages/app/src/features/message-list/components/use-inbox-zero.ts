"use client";

import { pendingMailMutations } from "@quieter/app/lib/mail-mutation-state";
import { useQueryClient } from "@tanstack/react-query";
import { useEffectEvent, useLayoutEffect, useState } from "react";

import {
  getCachedInboxContents,
  subscribeToInboxCleared,
} from "../../../lib/mail/inbox-query/inbox-cleared";
import type { InboxZeroVariant } from "./inbox-zero-state";
import type { MessageListProps } from "./message-list-types";

type InboxVisit = {
  hasMessages: boolean;
  variant?: InboxZeroVariant;
};

export const useInboxZero = (list: MessageListProps, hasMessages: boolean) => {
  const queryClient = useQueryClient();
  const mailboxIds = list.inboxZeroMailboxIds ?? [list.mailboxId];
  const isInbox =
    list.activeMailbox === "inbox" &&
    list.searchQuery.trim() === "" &&
    mailboxIds.length > 0 &&
    list.suppressEmptyState !== true;
  const [visit, setVisit] = useState<InboxVisit>({ hasMessages });
  if (visit.hasMessages !== hasMessages) {
    setVisit(hasMessages ? { hasMessages } : { ...visit, hasMessages });
  }

  const handleClear = useEffectEvent((mailboxId: string) => {
    if (
      !mailboxIds.includes(mailboxId) ||
      !mailboxIds.every(
        (id) =>
          getCachedInboxContents(queryClient, id) === "empty" &&
          pendingMailMutations.get(queryClient)?.has(id) !== true
      )
    ) {
      return;
    }
    const variant: InboxZeroVariant = Math.random() < 0.5 ? "tray" : "filed";
    setVisit((current) =>
      current.variant === undefined ? { ...current, variant } : current
    );
  });
  useLayoutEffect(
    () =>
      isInbox
        ? subscribeToInboxCleared(queryClient, (mailboxId) => {
            handleClear(mailboxId);
          })
        : undefined,
    [isInbox, queryClient]
  );

  if (!isInbox || list.hasPendingSources === true) {
    return null;
  }
  const variant: InboxZeroVariant = visit.variant ?? "tray";
  return {
    animate: visit.variant !== undefined,
    pending: mailboxIds.some(
      (id) => pendingMailMutations.get(queryClient)?.has(id) === true
    ),
    variant,
  };
};
