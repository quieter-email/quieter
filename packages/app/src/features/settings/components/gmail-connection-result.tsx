"use client";

import { getCalendarQueryKey } from "@quieter/app/lib/calendar-query";
import { toastError } from "@quieter/app/lib/error-toast";
import { getMailboxesQueryKey } from "@quieter/app/lib/mailboxes-query";
import { settingsRouteApi } from "@quieter/app/lib/route-apis";
import { toast } from "@quieter/ui/toast";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

export const GmailConnectionResult = () => {
  const navigate = useNavigate({ from: "/settings" });
  const queryClient = useQueryClient();
  const { gmail } = settingsRouteApi.useSearch();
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

    if (gmail === "connected") {
      toast.success("Gmail connected.");
      void queryClient.invalidateQueries({
        queryKey: getMailboxesQueryKey(),
      });
      void queryClient.invalidateQueries({
        queryKey: getCalendarQueryKey(userId),
      });
    } else {
      toastError(gmailError, {
        boundary: "gmail-connect",
        fallback: "Gmail connection didn't finish. Choose Gmail to try again.",
        report: false,
      });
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
  }, [gmail, gmailError, navigate, queryClient, userId]);

  return null;
};
