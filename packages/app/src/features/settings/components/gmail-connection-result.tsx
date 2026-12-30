"use client";

import { closeSettings } from "@quieter/app/features/settings/domain/settings-location";
import { getCalendarQueryKey } from "@quieter/app/lib/calendar-query";
import { toastError } from "@quieter/app/lib/error-toast";
import { getMailboxesQueryKey } from "@quieter/app/lib/mailboxes-query";
import { toast } from "@quieter/ui/toast";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { useMailboxRoute } from "./use-mailbox-route";

export const GmailConnectionResult = ({
  gmailError,
  userId,
}: {
  gmailError?: { message: string; status: number } | null;
  userId: string;
}) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { gmail, inConsole, mailboxId } = useMailboxRoute();
  const hasWaitingDraft = useSearch({
    select: (search) => search.compose === "mailto" && Boolean(search.mailto),
    strict: false,
  });
  // Mail may replace the URL at the same time and bring the result back, so
  // every URL change clears it again.
  const href = useLocation({ select: (location) => location.href });
  const handled = useRef<typeof gmail>(undefined);
  const isFinished =
    gmail !== undefined &&
    gmail !== "calendar_permission_required" &&
    gmail !== "calendar_error";

  useEffect(() => {
    if (handled.current === gmail) {
      return;
    }
    handled.current = gmail;

    if (
      gmail === undefined ||
      gmail === "calendar_permission_required" ||
      gmail === "calendar_error"
    ) {
      return;
    }
    if (gmail === "error") {
      toastError(gmailError, {
        boundary: "gmail-connect",
        fallback: "Gmail connection didn't finish. Choose Gmail to try again.",
        report: false,
      });
    } else {
      const messages = {
        already_connected: "This Gmail account is already connected.",
        calendar_connected: "Calendar connected.",
        connected: "Gmail connected.",
      };
      toast.success(messages[gmail]);
      void queryClient.invalidateQueries({
        queryKey: getMailboxesQueryKey(),
      });
      void queryClient.invalidateQueries({
        queryKey: getCalendarQueryKey(userId),
      });
    }
  }, [gmail, gmailError, queryClient, userId]);

  useEffect(() => {
    if (!isFinished) {
      return;
    }
    const retryAdding = gmail === "error" && mailboxId === "";
    // The draft from a mailto link was waiting for this mailbox.
    const showDraft =
      hasWaitingDraft &&
      (gmail === "connected" || gmail === "already_connected");
    void navigate({
      replace: true,
      resetScroll: false,
      search: (previous) => {
        const next = { ...previous, gmail: undefined };
        if (inConsole) {
          return retryAdding ? { ...next, mailboxView: "add" as const } : next;
        }
        if (showDraft) {
          return closeSettings(next);
        }
        return retryAdding && next.settings
          ? {
              ...next,
              settings: { ...next.settings, mailboxView: "add" as const },
            }
          : next;
      },
      to: ".",
    });
  }, [
    gmail,
    hasWaitingDraft,
    href,
    inConsole,
    isFinished,
    mailboxId,
    navigate,
  ]);

  return null;
};
