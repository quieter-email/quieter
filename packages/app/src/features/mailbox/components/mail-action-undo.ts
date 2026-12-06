"use client";

import {
  APP_SHORTCUT_EVENT_OPTIONS,
  claimAppShortcut,
} from "@quieter/app/features/hotkeys/domain/hotkey-guards";
import { toastError } from "@quieter/app/lib/error-toast";
import { invalidateMailboxMessageQueries } from "@quieter/app/lib/mail/inbox-query/query-cache";
import {
  getGmailUnreadCountsQueryKey,
  getMailboxesQueryKey,
  mailboxesQueryOptions,
} from "@quieter/app/lib/mailboxes-query";
import { rpc } from "@quieter/app/lib/orpc";
import { toast } from "@quieter/ui/toast";
import { useHotkey } from "@tanstack/react-hotkeys";
import type { QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

/** One confirmed mail request the server can still reverse. */
export type MailUndoTicket = {
  expiresAt: string;
  mailboxId: string;
  requestId: string;
};

/**
 * The signed-in session that owns Undo offers. Offers made under one session
 * never run, or stay on screen, after it ends.
 */
type MailUndoScope = {
  queryClient: QueryClient;
  toastIds: Set<string>;
};

let activeScope: MailUndoScope | null = null;
// Ctrl/Cmd+Z reverses the most recent gesture that offered Undo.
let latestOffer: {
  id: string;
  scope: MailUndoScope;
  undo: () => Promise<void>;
} | null = null;

const runUndo = async (
  scope: MailUndoScope,
  tickets: readonly MailUndoTicket[]
) => {
  const accessible = new Set(
    scope.queryClient
      .getQueryData(mailboxesQueryOptions().queryKey)
      ?.groups.flatMap((group) => group.mailboxes)
      .map((mailbox) => mailbox.id)
  );
  const allowed = tickets.filter(({ mailboxId }) => accessible.has(mailboxId));
  if (allowed.length === 0) {
    toast.info("This action can no longer be undone.");
    return;
  }
  const pendingId = toast.loading("Undoing…", {
    id: `mail-undo:${crypto.randomUUID()}`,
  });
  scope.toastIds.add(pendingId);
  const results = await Promise.allSettled(
    allowed.map(
      async ({ mailboxId, requestId }) =>
        await rpc.mail.undoChanges({ mailboxId, requestId })
    )
  );
  if (activeScope !== scope) {
    return;
  }
  const mailboxIds = [...new Set(allowed.map(({ mailboxId }) => mailboxId))];
  await Promise.all([
    ...mailboxIds.flatMap((mailboxId) => [
      invalidateMailboxMessageQueries(scope.queryClient, mailboxId),
      scope.queryClient.invalidateQueries({
        queryKey: ["managed-label-counts", mailboxId],
      }),
    ]),
    scope.queryClient.invalidateQueries({ queryKey: getMailboxesQueryKey() }),
    scope.queryClient.invalidateQueries({
      queryKey: getGmailUnreadCountsQueryKey(),
    }),
  ]).catch((error: unknown) => {
    if (activeScope === scope) {
      toastError(error, { boundary: "mail-undo-refresh" });
    }
  });
  scope.toastIds.delete(pendingId);
  toast.dismiss(pendingId);
  if (activeScope !== scope) {
    return;
  }
  let restored = 0;
  let skipped = 0;
  let failure: unknown;
  let failed = tickets.length - allowed.length;
  for (const result of results) {
    if (result.status === "fulfilled") {
      restored += result.value.restored;
      skipped += result.value.skipped;
    } else {
      failure ??= result.reason;
      failed += 1;
    }
  }
  if (restored === 0 && failure !== undefined) {
    toastError(failure, {
      boundary: "mail-undo",
      fallback: "Could not undo this action. Refresh and try again.",
    });
    return;
  }
  if (restored === 0) {
    toast.info("Could not undo this action. Refresh to see the current state.");
    return;
  }
  if (failed > 0 || skipped > 0) {
    toast.info("Some changes could not be undone.");
    return;
  }
  toast.success("Action undone.");
};

/**
 * Confirms a mail action. When the server can still reverse it, the toast
 * offers Undo and Ctrl/Cmd+Z reverses it, both until the earliest request
 * expires on the server.
 */
export const toastMailActionResult = (
  message: string,
  tickets: readonly MailUndoTicket[]
) => {
  const scope = activeScope;
  const deadline = Math.min(
    ...tickets.map(({ expiresAt }) => Date.parse(expiresAt))
  );
  const remainingMs = deadline - Date.now();
  if (scope === null || tickets.length === 0 || !(remainingMs > 0)) {
    toast.success(message);
    return;
  }
  const id = `mail-undo:${crypto.randomUUID()}`;
  let offered = true;
  const retire = () => {
    offered = false;
    scope.toastIds.delete(id);
    toast.dismiss(id);
    if (latestOffer?.id === id) {
      latestOffer = null;
    }
  };
  const undo = async () => {
    if (!offered) {
      return;
    }
    retire();
    if (activeScope !== scope) {
      return;
    }
    // The toast timer pauses while hovered, so recheck the server deadline.
    if (Date.now() >= deadline) {
      toast.info("This action can no longer be undone.");
      return;
    }
    await runUndo(scope, tickets);
  };
  setTimeout(retire, remainingMs);
  latestOffer = { id, scope, undo };
  scope.toastIds.add(id);
  toast.success(message, {
    action: {
      label: "Undo",
      onClick: () => {
        void undo();
      },
    },
    duration: remainingMs,
    id,
  });
};

/**
 * Scopes Undo offers to the signed-in session and handles Ctrl/Cmd+Z outside
 * editable fields, which keep their native undo.
 */
export const useMailActionUndo = ({
  enabled,
  queryClient,
  sessionKey,
}: {
  enabled: boolean;
  queryClient: QueryClient;
  sessionKey: string | null;
}) => {
  useEffect(() => {
    const scope: MailUndoScope = { queryClient, toastIds: new Set() };
    activeScope = sessionKey === null ? null : scope;
    return () => {
      if (activeScope === scope) {
        activeScope = null;
      }
      if (latestOffer?.scope === scope) {
        latestOffer = null;
      }
      for (const id of scope.toastIds) {
        toast.dismiss(id);
      }
      scope.toastIds.clear();
    };
  }, [queryClient, sessionKey]);

  useHotkey(
    "Mod+Z",
    (event) => {
      const offer = latestOffer;
      if (
        offer === null ||
        offer.scope !== activeScope ||
        !claimAppShortcut(event)
      ) {
        return;
      }
      void offer.undo();
    },
    {
      ...APP_SHORTCUT_EVENT_OPTIONS,
      enabled: enabled && sessionKey !== null,
      ignoreInputs: true,
    }
  );
};
