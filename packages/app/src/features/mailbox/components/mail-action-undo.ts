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
import { DEFAULT_TOAST_TIMEOUT, toast } from "@quieter/ui/toast";
import { useHotkey } from "@tanstack/react-hotkeys";
import type { QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

export type MailUndoTicket =
  | { expiresAt: string; mailboxId: string; requestId: string }
  | {
      mailboxId: string;
      restorePreview: () => Promise<{ restored: number; skipped: number }>;
    };

const mailActionCopy = {
  done: "marked Done",
  inbox: "returned to Inbox",
  "mark-spam": "marked as Spam",
  "move-to-inbox": "moved to Inbox",
  "restore-trash": "restored from Trash",
  trash: "moved to Trash",
  "unmark-spam": "removed from Spam",
} as const;

export type MailActionKind = keyof typeof mailActionCopy;

type MailActionResult = {
  applied?: number;
  error?: { boundary: string; cause: unknown; fallback?: string };
  failed?: number;
  uncertain?: number;
  undo: readonly MailUndoTicket[];
};

type MailActionGesture = {
  applied: number | "unknown";
  offer?: { deadline: number; undo: readonly MailUndoTicket[] };
};

type MailActionBurst = {
  failed: number;
  gestures: MailActionGesture[];
  kind: MailActionKind;
  lastStartedAt: number;
  pending: number;
  uncertain: number;
};

type MailUndoScope = {
  feedback: MailActionBurst | MailActionGesture | null;
  feedbackId: string;
  gestures: Set<MailActionGesture>;
  queryClient: QueryClient;
  serverUndoEnabled: boolean;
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
  const allowed = tickets.filter(
    (ticket) => "restorePreview" in ticket || accessible.has(ticket.mailboxId)
  );
  if (allowed.length === 0) {
    return "This action can no longer be undone.";
  }
  const results = await Promise.allSettled(
    allowed.map(async (ticket) =>
      "restorePreview" in ticket
        ? await ticket.restorePreview()
        : await rpc.mail.undoChanges({
            mailboxId: ticket.mailboxId,
            requestId: ticket.requestId,
          })
    )
  );
  if (activeScope !== scope) {
    return null;
  }
  const mailboxIds = new Set(
    allowed.flatMap((ticket) =>
      "requestId" in ticket ? [ticket.mailboxId] : []
    )
  );
  if (mailboxIds.size > 0) {
    await Promise.all([
      ...[...mailboxIds].flatMap((mailboxId) => [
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
  }
  if (activeScope !== scope) {
    return null;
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
    return { error: failure };
  }
  if (restored === 0) {
    return "Could not undo this action. Refresh to see the current state.";
  }
  if (failed > 0 || skipped > 0) {
    return "Some changes could not be undone.";
  }
  return null;
};

const conversationCount = (count: number) =>
  `${count} ${count === 1 ? "conversation" : "conversations"}`;

const finishUndo = async (scope: MailUndoScope, gesture: MailActionGesture) => {
  const result = await runUndo(scope, gesture.offer?.undo ?? []).catch(
    (error: unknown) => ({ error })
  );
  if (activeScope !== scope || result === null) {
    return;
  }
  const toastOptions = {
    animateOnUpdate: false,
    id:
      scope.feedback === gesture
        ? scope.feedbackId
        : `${scope.feedbackId}:failed`,
  };
  if (typeof result === "string") {
    toast.info(result, toastOptions);
  } else {
    toastError(result.error, {
      boundary: "mail-undo",
      fallback: "Could not undo this action. Refresh and try again.",
      toastOptions,
    });
  }
};

const takeUndo = (scope: MailUndoScope, gesture: MailActionGesture) => {
  const { offer } = gesture;
  if (
    activeScope !== scope ||
    (offer !== undefined && offer.deadline <= Date.now()) ||
    !scope.gestures.delete(gesture)
  ) {
    return;
  }
  scope.feedback = gesture;
  toast.success("Action undone.", {
    animateOnUpdate: false,
    id: scope.feedbackId,
  });
  if (offer !== undefined) {
    void finishUndo(scope, gesture);
  }
};

const showBurst = (scope: MailUndoScope, burst: MailActionBurst) => {
  if (activeScope !== scope || scope.feedback !== burst) {
    return;
  }
  const past = mailActionCopy[burst.kind];
  const options = {
    animateOnUpdate: false,
    id: scope.feedbackId,
    onClose: () => {
      if (scope.feedback === burst) {
        scope.feedback = null;
      }
    },
  };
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
      scope.gestures.has(gesture) &&
      (gesture.offer === undefined || gesture.offer.deadline > now)
  );
  const offer = latest?.offer;
  const pendingDuration = burst.pending > 0 ? 0 : undefined;
  const title = hasUncountedChanges
    ? "Some changes were applied."
    : `${conversationCount(applied)} ${past}.`;
  toast.success(title, {
    ...options,
    action:
      latest === undefined
        ? undefined
        : {
            label: burst.gestures.length === 1 ? "Undo" : "Undo last",
            onClick: () => {
              if (scope.feedback === burst) {
                takeUndo(scope, latest);
              }
            },
          },
    duration: offer === undefined ? pendingDuration : offer.deadline - now,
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
  const gesture: MailActionGesture = { applied: count };
  scope.gestures.add(gesture);

  let burst = scope.feedback;
  if (
    burst === null ||
    !("kind" in burst) ||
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
      uncertain: 0,
    };
    scope.feedback = burst;
  }
  burst.gestures.push(gesture);
  burst.lastStartedAt = now;
  burst.pending += 1;
  showBurst(scope, burst);

  return ({
    applied = 0,
    error,
    failed = 0,
    uncertain = 0,
    undo,
  }: MailActionResult) => {
    if (activeScope !== scope) {
      return;
    }
    gesture.applied = applied === 0 && undo.length > 0 ? "unknown" : applied;
    // Only Undo can consume a gesture before its action settles.
    const requested = !scope.gestures.has(gesture);
    const offeredAt = Date.now();
    const deadline = Math.min(
      ...undo.map((ticket) =>
        "restorePreview" in ticket
          ? offeredAt + DEFAULT_TOAST_TIMEOUT
          : Date.parse(ticket.expiresAt)
      )
    );
    if (
      undo.length > 0 &&
      deadline > offeredAt &&
      (scope.serverUndoEnabled ||
        undo.every((ticket) => "restorePreview" in ticket))
    ) {
      gesture.offer = { deadline, undo };
      if (!requested) {
        setTimeout(() => {
          const removed = scope.gestures.delete(gesture);
          if (removed && scope.feedback === burst) {
            showBurst(scope, burst);
          }
        }, deadline - Date.now());
      }
    } else {
      scope.gestures.delete(gesture);
    }
    burst.pending -= 1;
    burst.failed += failed;
    burst.uncertain += uncertain;
    const hasProblem = error !== undefined || failed > 0 || uncertain > 0;
    const replaceFeedback =
      (scope.feedback === gesture ||
        (scope.feedback === burst &&
          burst.gestures.every((item) => item.applied === 0))) &&
      hasProblem;
    if (replaceFeedback) {
      scope.feedback = null;
    }
    const errorId = replaceFeedback
      ? scope.feedbackId
      : `${scope.feedbackId}:failed`;
    const uncertainId =
      replaceFeedback && error === undefined && failed === 0
        ? scope.feedbackId
        : `${scope.feedbackId}:uncertain`;
    if (error !== undefined || failed > 0) {
      const toastOptions = { animateOnUpdate: false, id: errorId };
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
      toast.info(
        `Still confirming ${conversationCount(burst.uncertain)}. Refresh before trying again.`,
        { animateOnUpdate: false, id: uncertainId }
      );
    }
    if (requested && (gesture.offer !== undefined || !hasProblem)) {
      void finishUndo(scope, gesture);
    }
    showBurst(scope, burst);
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
      feedback: null,
      feedbackId,
      gestures: new Set(),
      queryClient,
      serverUndoEnabled: sessionKey !== null,
    };
    activeScope = scope;
    return () => {
      if (activeScope === scope) {
        activeScope = null;
      }
      scope.gestures.clear();
      for (const id of [
        feedbackId,
        `${feedbackId}:failed`,
        `${feedbackId}:uncertain`,
      ]) {
        toast.dismiss(id);
      }
    };
  }, [queryClient, sessionKey]);

  useHotkey(
    "Mod+Z",
    (event) => {
      const scope = activeScope;
      const latest = scope === null ? undefined : [...scope.gestures].at(-1);
      if (scope === null || latest === undefined || !claimAppShortcut(event)) {
        return;
      }
      takeUndo(scope, latest);
    },
    {
      ...APP_SHORTCUT_EVENT_OPTIONS,
      enabled,
      ignoreInputs: true,
      requireReset: true,
    }
  );
};
