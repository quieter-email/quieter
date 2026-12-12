import { createEmptyComposeDraft } from "@quieter/app/features/compose/domain/draft";
import type { ComposeDraftState } from "@quieter/app/features/compose/domain/draft";
import { reportActionError, toastError } from "@quieter/app/lib/error-toast";
import { refreshCachedMailboxQueries } from "@quieter/app/lib/mail/inbox-query/index";
import { orpc, rpc } from "@quieter/app/lib/orpc";
import { toast } from "@quieter/ui/toast";
import type { QueryClient } from "@tanstack/react-query";

/**
 * Reopens a composer for a draft restored by Undo. The draft carries its saved
 * draftId, so the composer loads its files like any saved draft. Returns false
 * when the host cannot show it, for example because another draft is open.
 */
export type RestoreUndoneDraft = (
  draft: ComposeDraftState,
  mailboxId: string
) => boolean;

// Checks back off from 1s to 15s, covering about 90 seconds.
const DELIVERY_CHECK_LIMIT = 10;

export const showHeldSendToast = ({
  canUndo,
  description,
  mailboxId,
  notifyOnAccepted = true,
  onRestore,
  onReview,
  onReverted,
  reply,
  queryClient,
  remainingMs,
  sendOperationId,
  status,
}: {
  canUndo: boolean;
  description?: string;
  mailboxId: string;
  notifyOnAccepted?: boolean;
  onRestore?: RestoreUndoneDraft;
  onReview: (id: string) => void;
  onReverted?: (() => void) | null;
  reply?: boolean;
  queryClient: QueryClient;
  remainingMs: number;
  sendOperationId: string;
  status: "accepted" | "held" | "dispatching";
}) => {
  const id = `held-send:${sendOperationId}`;
  if (status === "accepted") {
    if (notifyOnAccepted) {
      toast.success("Message sent.", { description, id });
    }
    return;
  }
  const scheduledListKey = orpc.scheduledSends.list.queryOptions({
    input: { mailboxId },
  }).queryKey;
  const refresh = async (folder: "drafts" | "sent" | null) => {
    try {
      await Promise.all([
        folder === null
          ? null
          : refreshCachedMailboxQueries(queryClient, mailboxId, folder),
        queryClient.invalidateQueries({ queryKey: scheduledListKey }),
        folder === "sent" &&
          reply === true &&
          refreshCachedMailboxQueries(queryClient, mailboxId, "inbox"),
      ]);
    } catch (error) {
      reportActionError(error, { boundary: "held-send-refresh" });
    }
  };
  let undoing = false;
  const checkDelivery = async (attempt: number) => {
    if (undoing) {
      return;
    }
    const current = await rpc.mail
      .getHeldSend({ mailboxId, sendOperationId })
      .catch((error: unknown) => {
        reportActionError(error, { boundary: "held-send-status" });
      });
    if (undoing) {
      return;
    }
    if (current?.status === "canceled") {
      onReverted?.();
      await refresh("drafts");
      return;
    }
    if (current?.status === "accepted") {
      if (notifyOnAccepted) {
        toast.success("Message sent.", { description, id });
      }
      await refresh("sent");
      return;
    }
    if (current?.status === "failed") {
      onReverted?.();
      toast.error("Message could not be sent.", {
        action: {
          label: "Review message",
          onClick: () => {
            onReview(current.id);
          },
        },
        description: current.errorMessage ?? undefined,
        duration: 0,
        id: `${id}:failed`,
      });
      await refresh(null);
      return;
    }
    // Delivery and Gmail reconciliation continue on the server; the Sent list
    // keeps showing the message, so a slow confirmation stays silent.
    if (attempt < DELIVERY_CHECK_LIMIT) {
      setTimeout(
        () => {
          void checkDelivery(attempt + 1);
        },
        Math.min(1000 * 2 ** attempt, 15_000)
      );
    }
  };
  if (!canUndo || remainingMs <= 0) {
    void checkDelivery(0);
    return;
  }
  // The toast timer pauses while hovered, but the server sends at the
  // deadline, so Undo must disappear on the server's clock.
  const undoDeadline = performance.now() + remainingMs;
  const expiry = setTimeout(() => {
    toast.dismiss(id);
    void checkDelivery(0);
  }, remainingMs);
  const undo = async () => {
    if (undoing || performance.now() >= undoDeadline) {
      return;
    }
    undoing = true;
    clearTimeout(expiry);
    toast.dismiss(id);
    const pendingId = toast.loading("Undoing send…", { id: `${id}:undo` });
    let undone: Awaited<ReturnType<typeof rpc.mail.undoSend>>;
    try {
      undone = await rpc.mail.undoSend({ mailboxId, sendOperationId });
    } catch (error) {
      toast.dismiss(pendingId);
      toastError(error, {
        boundary: "held-send-undo",
        fallback: "Could not undo this send. Check Sent before sending again.",
      });
      undoing = false;
      void refresh(null);
      void checkDelivery(0);
      return;
    }
    onReverted?.();
    try {
      if (undone.draftId === null) {
        toast.dismiss(pendingId);
        toast.success(
          undone.status === "abandoned"
            ? "Send undone. Check Drafts for your message."
            : "Send undone. Open Sent to restore your message."
        );
        return;
      }
      const canonical = await rpc.mail.getDraft({
        draftId: undone.draftId,
        mailboxId,
      });
      toast.dismiss(pendingId);
      const restored: ComposeDraftState = {
        ...createEmptyComposeDraft(),
        ...canonical,
        draftAnchor: canonical.draftAnchor ?? null,
        messageId: canonical.messageId ?? undefined,
        saveStatus: "saved",
      };
      if (onRestore?.(restored, mailboxId) !== true) {
        toast.success("Send undone. Your message is back in Drafts.");
      }
    } catch (error) {
      toast.dismiss(pendingId);
      toastError(error, {
        boundary: "held-send-restore",
        fallback: "Send undone. Open Drafts to keep editing your message.",
      });
    } finally {
      await refresh("drafts");
    }
  };
  toast("Sending message…", {
    action: {
      label: "Undo",
      onClick: () => {
        void undo();
      },
    },
    description,
    duration: remainingMs,
    id,
  });
};
