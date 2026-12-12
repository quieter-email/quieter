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

const mailActionCopy = {
  done: ["Marking", "Done", "marked Done"],
  inbox: ["Returning", "to Inbox", "returned to Inbox"],
  "mark-spam": ["Marking", "as Spam", "marked as Spam"],
  "move-to-inbox": ["Moving", "to Inbox", "moved to Inbox"],
  "restore-trash": ["Restoring", "from Trash", "restored from Trash"],
  trash: ["Moving", "to Trash", "moved to Trash"],
  "unmark-spam": ["Removing", "from Spam", "removed from Spam"],
} as const;

export type MailActionKind = keyof typeof mailActionCopy;

type MailActionResult = {
  onUndone?: () => void;
  applied?: number;
  error?: { boundary: string; cause: unknown; fallback?: string };
  failed?: number;
  restore?: () => Promise<void>;
  uncertain?: number;
  undo: readonly MailUndoTicket[];
};

type MailActionOffer =
  | { kind: "server"; deadline: number; undo: readonly MailUndoTicket[] }
  | { kind: "preview"; restore: () => Promise<void> };

type MailActionGesture = {
  onUndone?: () => void;
  applied: number | "unknown";
  offer?: MailActionOffer;
  pending: boolean;
};

type MailActionBurst = {
  failed: number;
  gestures: MailActionGesture[];
  kind: MailActionKind;
  lastStartedAt: number;
  pending: number;
  submitted: number;
  uncertain: number;
};

type MailUndoScope = {
  burst: MailActionBurst | null;
  feedbackId: string;
  gestures: Set<MailActionGesture>;
  queryClient: QueryClient;
  serverUndoEnabled: boolean;
  toastIds: Set<string>;
  undoing: boolean;
};

const MAIL_ACTION_BURST_GAP_MS = 1500;
let activeScope: MailUndoScope | null = null;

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
    return false;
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
    return false;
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
    return false;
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
    return false;
  }
  if (restored === 0) {
    toast.info("Could not undo this action. Refresh to see the current state.");
    return false;
  }
  if (failed > 0 || skipped > 0) {
    toast.info("Some changes could not be undone.");
    return false;
  }
  toast.success("Action undone.");
  return true;
};

const conversationCount = (count: number) =>
  `${count} ${count === 1 ? "conversation" : "conversations"}`;

const takeUndo = async (scope: MailUndoScope, gesture: MailActionGesture) => {
  const { offer } = gesture;
  if (activeScope !== scope || scope.undoing || offer === undefined) {
    return;
  }
  if (
    offer.kind === "server" &&
    (!scope.gestures.delete(gesture) || Date.now() >= offer.deadline)
  ) {
    return;
  }
  const burst =
    scope.burst?.gestures.includes(gesture) === true ? scope.burst : null;
  if (burst?.pending === 0) {
    toast.dismiss(scope.feedbackId);
  }
  scope.undoing = true;
  try {
    if (offer.kind === "preview") {
      await offer.restore();
    } else if (!(await runUndo(scope, offer.undo))) {
      return;
    }
    gesture.applied = 0;
    if (activeScope === scope) {
      gesture.onUndone?.();
    }
  } catch (error) {
    if (activeScope === scope) {
      toastError(error, { boundary: "mail-undo" });
    }
  } finally {
    scope.undoing = false;
  }
};

const showBurst = (scope: MailUndoScope, burst: MailActionBurst) => {
  if (activeScope !== scope || scope.burst !== burst) {
    return;
  }
  const [verb, destination, past] = mailActionCopy[burst.kind];
  const options = {
    animateOnUpdate: false,
    id: scope.feedbackId,
    onClose: () => {
      if (scope.burst === burst) {
        scope.burst = null;
      }
    },
  };
  if (burst.pending > 0) {
    toast.loading(
      `${verb} ${conversationCount(burst.submitted)} ${destination}…`,
      options
    );
    return;
  }
  const applied = burst.gestures.reduce(
    (count, gesture) =>
      count + (gesture.applied === "unknown" ? 0 : gesture.applied),
    0
  );
  const hasUncountedChanges = burst.gestures.some(
    (gesture) => gesture.applied === "unknown"
  );
  if (applied === 0 && !hasUncountedChanges) {
    toast.dismiss(scope.feedbackId);
    return;
  }
  const now = Date.now();
  const latest = burst.gestures.findLast(
    (gesture) =>
      gesture.offer?.kind === "preview" ||
      (gesture.offer?.kind === "server" &&
        scope.gestures.has(gesture) &&
        gesture.offer.deadline > now)
  );
  const offer = latest?.offer;
  const title = hasUncountedChanges
    ? "Some changes were applied."
    : `${conversationCount(applied)} ${past}.`;
  const singleActionLabel =
    offer?.kind === "preview" ? "Return to Inbox" : "Undo";
  toast.success(title, {
    ...options,
    action:
      latest === undefined
        ? undefined
        : {
            label:
              burst.gestures.length === 1 ? singleActionLabel : "Undo last",
            onClick: () => {
              if (scope.burst === burst && burst.pending === 0) {
                void takeUndo(scope, latest);
              }
            },
          },
    duration: offer?.kind === "server" ? offer.deadline - now : undefined,
  });
};

export const beginMailActionFeedback = ({
  count,
  kind,
}: {
  count: number;
  kind: MailActionKind;
}) => {
  const scope = activeScope;
  if (scope === null) {
    return null;
  }
  const now = Date.now();
  const gesture: MailActionGesture = { applied: 0, pending: true };
  scope.gestures.add(gesture);

  let { burst } = scope;
  if (
    burst === null ||
    burst.kind !== kind ||
    (burst.pending === 0 &&
      now - burst.lastStartedAt > MAIL_ACTION_BURST_GAP_MS)
  ) {
    burst = {
      failed: 0,
      gestures: [],
      kind,
      lastStartedAt: now,
      pending: 0,
      submitted: 0,
      uncertain: 0,
    };
    scope.burst = burst;
  }
  burst.gestures.push(gesture);
  burst.lastStartedAt = now;
  burst.pending += 1;
  burst.submitted += count;
  showBurst(scope, burst);

  return ({
    applied = 0,
    error,
    failed = 0,
    onUndone,
    restore,
    uncertain = 0,
    undo,
  }: MailActionResult) => {
    if (activeScope !== scope) {
      return;
    }
    gesture.applied = applied === 0 && undo.length > 0 ? "unknown" : applied;
    gesture.pending = false;
    gesture.onUndone = onUndone;
    const deadline = Math.min(
      ...undo.map(({ expiresAt }) => Date.parse(expiresAt))
    );
    if (scope.serverUndoEnabled && undo.length > 0 && deadline > Date.now()) {
      gesture.offer = { deadline, kind: "server", undo };
      setTimeout(() => {
        const removed = scope.gestures.delete(gesture);
        if (removed && scope.burst === burst && burst.pending === 0) {
          showBurst(scope, burst);
        }
      }, deadline - Date.now());
    } else {
      scope.gestures.delete(gesture);
      if (restore !== undefined) {
        gesture.offer = { kind: "preview", restore };
      }
    }
    burst.pending -= 1;
    burst.failed += failed;
    burst.uncertain += uncertain;
    const errorId = `${scope.feedbackId}:failed`;
    const uncertainId = `${scope.feedbackId}:uncertain`;
    if (error !== undefined || failed > 0) {
      const toastOptions = { animateOnUpdate: false, id: errorId };
      scope.toastIds.add(errorId);
      if (error === undefined) {
        toast.error(
          `Could not update ${conversationCount(burst.failed)}.`,
          toastOptions
        );
      } else {
        const { boundary, cause, fallback } = error;
        toastError(cause, { boundary, fallback, toastOptions });
      }
    }
    if (uncertain > 0) {
      scope.toastIds.add(uncertainId);
      toast.info(
        `Still confirming ${conversationCount(burst.uncertain)}. Refresh before trying again.`,
        { animateOnUpdate: false, id: uncertainId }
      );
    }
    if (burst.pending === 0) {
      showBurst(scope, burst);
    }
  };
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
    const feedbackId = `mail-action:${crypto.randomUUID()}`;
    const scope: MailUndoScope = {
      burst: null,
      feedbackId,
      gestures: new Set(),
      queryClient,
      serverUndoEnabled: sessionKey !== null,
      toastIds: new Set([feedbackId]),
      undoing: false,
    };
    activeScope = scope;
    return () => {
      if (activeScope === scope) {
        activeScope = null;
      }
      scope.gestures.clear();
      for (const id of scope.toastIds) {
        toast.dismiss(id);
      }
      scope.toastIds.clear();
    };
  }, [queryClient, sessionKey]);

  useHotkey(
    "Mod+Z",
    (event) => {
      const scope = activeScope;
      const latest = scope === null ? undefined : [...scope.gestures].at(-1);
      if (
        scope === null ||
        scope.undoing ||
        latest === undefined ||
        latest.pending ||
        latest.offer?.kind !== "server" ||
        latest.offer.deadline <= Date.now() ||
        !claimAppShortcut(event)
      ) {
        return;
      }
      const { burst } = scope;
      void (async () => {
        await takeUndo(scope, latest);
        if (burst?.pending === 0 && burst.gestures.includes(latest)) {
          showBurst(scope, burst);
        }
      })();
    },
    {
      ...APP_SHORTCUT_EVENT_OPTIONS,
      enabled: enabled && sessionKey !== null,
      ignoreInputs: true,
    }
  );
};
