"use client";

import { useKeyboardShortcuts } from "@quieter/app/features/hotkeys/components/keyboard-shortcuts-context";
import { MailboxWorkspace } from "@quieter/app/features/mailbox/components/mailbox-workspace";
import { ConnectorConnectionResult } from "@quieter/app/features/settings/components/connector-connection-result";
import { getCalendarQueryKey } from "@quieter/app/lib/calendar-query";
import { toastError } from "@quieter/app/lib/error-toast";
import { getMailboxesQueryKey } from "@quieter/app/lib/mailboxes-query";
import { inboxRouteApi } from "@quieter/app/lib/route-apis";
import { toast } from "@quieter/ui/toast";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { CommandPaletteProvider } from "../../hotkeys/components/command-palette-context";

type InboxPageClientProps = {
  gmailError?: { message: string; status: number } | null;
  user: {
    defaultWorkspace?: "mail" | "console" | null;
    id?: string | null;
    email?: string | null;
    name?: string | null;
    sessionId?: string | null;
  };
};

export const InboxPageClient = ({ gmailError, user }: InboxPageClientProps) => {
  const { openKeyboardShortcuts, registerShortcutCommands } =
    useKeyboardShortcuts();
  const navigate = useNavigate({ from: "/" });
  const queryClient = useQueryClient();
  const settingsOpen = inboxRouteApi.useSearch({
    select: (search) => search.settings !== undefined,
  });
  // The settings dialog reports the connections it started.
  const gmail = inboxRouteApi.useSearch({
    select: (search) => (search.settings ? undefined : search.gmail),
  });
  const handled = useRef<typeof gmail | null>(null);
  const userId = user.id;

  useEffect(() => {
    if (gmail === undefined) {
      handled.current = null;
      return;
    }
    if (handled.current === gmail) {
      return;
    }
    handled.current = gmail;

    if (gmail === "error") {
      toastError(gmailError, {
        boundary: "gmail-connect",
        fallback: "Gmail connection didn't finish. Please try again.",
        report: false,
      });
    } else {
      toast.success(
        gmail === "already_connected"
          ? "This Gmail account is already connected."
          : "Gmail connected."
      );
      void queryClient.invalidateQueries({ queryKey: getMailboxesQueryKey() });
      if (userId) {
        void queryClient.invalidateQueries({
          queryKey: getCalendarQueryKey(userId),
        });
      }
    }

    void navigate({
      replace: true,
      resetScroll: false,
      search: (previous) => ({ ...previous, gmail: undefined }),
      to: ".",
    });
  }, [gmail, gmailError, navigate, queryClient, userId]);

  return (
    <CommandPaletteProvider
      onShowKeyboardShortcuts={openKeyboardShortcuts}
      registerShortcutCommands={registerShortcutCommands}
    >
      {!settingsOpen && <ConnectorConnectionResult />}
      <MailboxWorkspace user={user} />
    </CommandPaletteProvider>
  );
};
