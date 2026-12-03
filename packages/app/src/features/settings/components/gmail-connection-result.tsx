"use client";

import { getCalendarQueryKey } from "@quieter/app/lib/calendar-query";
import { toastError } from "@quieter/app/lib/error-toast";
import { getMailboxesQueryKey } from "@quieter/app/lib/mailboxes-query";
import { getSafeAuthReturnTo } from "@quieter/app/lib/return-to";
import { settingsRouteApi } from "@quieter/app/lib/route-apis";
import { toast } from "@quieter/ui/toast";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

export const GmailConnectionResult = () => {
  const navigate = useNavigate({ from: "/settings" });
  const queryClient = useQueryClient();
  const { from, gmail } = settingsRouteApi.useSearch();
  const { gmailError, user } = settingsRouteApi.useLoaderData();
  const userId = user.id;
  const handled = useRef<typeof gmail>(undefined);

  useEffect(() => {
    if (handled.current === gmail) {
      return;
    }
    handled.current = gmail;

    if (gmail === undefined) {
      return;
    }

    if (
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
      if (gmail === "connected" || gmail === "already_connected") {
        const destination = getSafeAuthReturnTo(from);
        if (destination !== undefined) {
          const url = new URL(destination, window.location.origin);
          if (
            url.pathname === "/" &&
            url.searchParams.get("compose") === "mailto" &&
            url.searchParams.has("mailto")
          ) {
            void navigate({ href: destination, replace: true });
            return;
          }
        }
      }
    }

    void navigate({
      replace: true,
      search: (previous) => ({
        ...previous,
        gmail: undefined,
        ...(gmail === "error" && previous.mailboxId === ""
          ? { mailboxView: "add" as const }
          : {}),
      }),
      to: ".",
    });
  }, [from, gmail, gmailError, navigate, queryClient, userId]);

  return null;
};
