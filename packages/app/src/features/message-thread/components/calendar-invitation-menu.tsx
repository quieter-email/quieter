import {
  Calendar03Icon,
  Download01Icon,
  RefreshIcon,
} from "@hugeicons/core-free-icons";
import { useMailboxSearchActions } from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import { authClient } from "@quieter/app/lib/auth";
import { applyCalendarMutationReceipt } from "@quieter/app/lib/calendar-cache-lifecycle";
import {
  calendarAccountsQueryOptions,
  calendarCalendarsQueryOptions,
} from "@quieter/app/lib/calendar-query";
import { toastError } from "@quieter/app/lib/error-toast";
import { openGoogleAccountLink } from "@quieter/app/lib/google-account-link";
import { mailboxesQueryOptions } from "@quieter/app/lib/mailboxes-query";
import { rpc } from "@quieter/app/lib/orpc";
import type { CalendarAccount, CalendarSummary } from "@quieter/calendar";
import { getZonedDateTimeFields } from "@quieter/calendar/time";
import { Button } from "@quieter/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@quieter/ui/dropdown-menu";
import { Icon } from "@quieter/ui/icon";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import { useState } from "react";
import type { ReactNode } from "react";

import type { ProofAttachment } from "./attachment-proof";

const CalendarDestinations = ({
  adding,
  mailboxId,
  onAdd,
  userId,
}: {
  adding: CalendarSummary | null;
  mailboxId: string;
  onAdd: (calendar: CalendarSummary) => void;
  userId: string;
}) => {
  const client = useQueryClient();
  const returnTo = useLocation({ select: (location) => location.href });
  const accounts = useQuery(calendarAccountsQueryOptions(userId));
  const mailboxes = useQuery(mailboxesQueryOptions());
  const sourceMailbox = mailboxes.data?.groups
    .flatMap((group) => group.mailboxes)
    .find((mailbox) => mailbox.id === mailboxId);
  const sourceGmailMailbox =
    sourceMailbox?.provider === "gmail" && sourceMailbox.ownerUserId === userId
      ? sourceMailbox
      : undefined;
  const supportedAccounts =
    accounts.data?.accounts.filter(
      (account) => account.provider !== "microsoft_calendar"
    ) ?? [];
  const connected = supportedAccounts.filter(
    (account) => account.status === "connected"
  );
  const calendarQueries = useQueries({
    queries: connected.map((account) =>
      calendarCalendarsQueryOptions(userId, account.id)
    ),
  });
  const destinations = calendarQueries
    .flatMap((query) => query.data?.calendars ?? [])
    .filter(
      (calendar) => calendar.access === "owner" || calendar.access === "write"
    );
  const [pendingAction, setPendingAction] = useState<
    { kind: "retry" } | { accountId: string; kind: "connect" } | null
  >(null);
  const pending = adding !== null || pendingAction !== null;
  const sourceAccount = supportedAccounts.find(
    (account) => account.mailboxId === mailboxId
  );
  const sourceUpgradeMailbox =
    sourceAccount?.status === "connected" ? undefined : sourceGmailMailbox;
  const recoveryAccounts = supportedAccounts.filter(
    (account) => account.status !== "connected"
  );
  const loading =
    destinations.length === 0 &&
    (accounts.isPending || calendarQueries.some((query) => query.isPending));
  const failed =
    accounts.isError || calendarQueries.some((query) => query.isError);
  const retry = async () => {
    setPendingAction({ kind: "retry" });
    const results = await Promise.allSettled([
      ...(accounts.isError ? [accounts.refetch({ throwOnError: true })] : []),
      ...calendarQueries
        .filter((query) => query.isError)
        .map(async (query) => await query.refetch({ throwOnError: true })),
    ]);
    const failure = results.find((result) => result.status === "rejected");
    if (failure?.status === "rejected") {
      toastError(failure.reason, { boundary: "calendar-invitation" });
    }
    setPendingAction(null);
  };
  const connect = async (account?: CalendarAccount) => {
    const accountId = account?.id ?? "new";
    setPendingAction({ accountId, kind: "connect" });
    try {
      await openGoogleAccountLink({
        loginHint: account
          ? (account.email ?? undefined)
          : sourceUpgradeMailbox?.emailAddress,
        mailboxId: account
          ? (account.mailboxId ?? undefined)
          : sourceUpgradeMailbox?.id,
        queryClient: client,
        returnTo,
      });
    } catch (error) {
      toastError(error, { boundary: "calendar-invitation" });
    } finally {
      setPendingAction(null);
    }
  };
  const connectLabel = sourceUpgradeMailbox
    ? "Enable calendar"
    : "Connect Gmail";
  return (
    <>
      {loading && (
        <DropdownMenuItem disabled>Loading calendars…</DropdownMenuItem>
      )}
      {destinations.map((calendar) => {
        const selected =
          adding?.connectionId === calendar.connectionId &&
          adding.calendarId === calendar.calendarId;
        const account = connected.find(
          (candidate) => candidate.id === calendar.connectionId
        );
        return (
          <DropdownMenuItem
            key={JSON.stringify([calendar.connectionId, calendar.calendarId])}
            closeOnSelect={false}
            title={calendar.name}
            disabled={pending}
            onSelect={() => {
              onAdd(calendar);
            }}
          >
            <Icon aria-hidden icon={Calendar03Icon} size={16} />
            <div className="min-w-0">
              <Text size="sm" truncate>
                {calendar.name}
              </Text>
              <Text size="caption" tone="muted" truncate>
                {selected
                  ? "Adding invitation…"
                  : (account?.email ?? account?.name)}
              </Text>
            </div>
          </DropdownMenuItem>
        );
      })}
      {failed && (
        <DropdownMenuItem
          closeOnSelect={false}
          disabled={pending}
          onSelect={() => {
            void retry();
          }}
        >
          <Icon aria-hidden icon={RefreshIcon} size={16} />
          {pendingAction?.kind === "retry"
            ? "Retrying…"
            : "Retry loading calendars"}
        </DropdownMenuItem>
      )}
      {recoveryAccounts.map((account) => {
        let actionLabel = "Connect Gmail";
        if (account.status === "needs-reconnect") {
          actionLabel = "Reconnect";
        } else if (account.status === "needs-permission") {
          actionLabel = "Enable calendar";
        }
        return (
          <DropdownMenuItem
            key={account.id}
            closeOnSelect={false}
            disabled={pending}
            onSelect={() => {
              void connect(account);
            }}
          >
            <Icon aria-hidden icon={Calendar03Icon} size={16} />
            <div className="min-w-0">
              <Text size="sm">
                {pendingAction?.kind === "connect" &&
                pendingAction.accountId === account.id
                  ? "Opening Google…"
                  : actionLabel}
              </Text>
              <Text size="caption" tone="muted" truncate>
                {account.email ?? account.name}
              </Text>
            </div>
          </DropdownMenuItem>
        );
      })}
      {!loading &&
        !accounts.isError &&
        destinations.length === 0 &&
        recoveryAccounts.length === 0 && (
          <DropdownMenuItem
            closeOnSelect={false}
            disabled={pending || mailboxes.isPending}
            onSelect={() => {
              void connect();
            }}
          >
            <Icon aria-hidden icon={Calendar03Icon} size={16} />
            {pendingAction?.kind === "connect"
              ? "Opening Google…"
              : connectLabel}
          </DropdownMenuItem>
        )}
    </>
  );
};

export const CalendarInvitationMenu = ({
  attachment,
  children,
  downloading,
  onDownload,
}: {
  attachment: ProofAttachment;
  children: ReactNode;
  downloading: boolean;
  onDownload: () => void;
}) => {
  const userId = authClient.useSession().data?.user.id;
  const client = useQueryClient();
  const setMailboxSearch = useMailboxSearchActions();
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState<CalendarSummary | null>(null);
  const add = async (selected: CalendarSummary) => {
    if (!userId) {
      return;
    }
    setAdding(selected);
    try {
      const result = await rpc.calendar.importInvitation({
        attachmentId: attachment.attachmentId,
        calendarId: selected.calendarId,
        connectionId: selected.connectionId,
        mailboxId: attachment.mailboxId,
        messageId: attachment.messageId,
      });
      const ref = {
        calendarId: result.calendarId,
        connectionId: result.connectionId,
        eventId: result.id,
      };
      const { event } = result;
      await applyCalendarMutationReceipt(client, userId, {
        ...ref,
        action: result.outcome === "imported" ? "created" : "updated",
        event,
        status: "success",
      });
      let message = `Added ${result.summary} to your calendar.`;
      if (result.outcome === "already-present") {
        message = `${result.summary} is already in your calendar.`;
      } else if (result.outcome === "update-available") {
        message =
          "This invitation differs from the event in your calendar. Open the calendar to review it.";
      }
      toast[result.outcome === "imported" ? "success" : "info"](message, {
        description: (
          <Button
            fullWidth
            size="sm"
            onClick={() => {
              const timeZone =
                event?.time.kind === "timed"
                  ? event.time.timeZone
                  : selected.timeZone;
              let date: string | undefined;
              if (event?.time.kind === "all-day") {
                date = event.time.startDate;
              } else if (event?.time.kind === "timed") {
                ({ date } = getZonedDateTimeFields({
                  instant: event.time.start,
                  timeZone,
                }));
              }
              void setMailboxSearch(
                {
                  calendarConnectionId: result.connectionId,
                  calendarDate: date,
                  calendarEventId: result.id,
                  calendarId: result.calendarId,
                  calendarTimeZone: timeZone,
                  workspace: "calendar",
                },
                { replace: false }
              );
            }}
          >
            Open calendar
          </Button>
        ),
      });
      setOpen(false);
    } catch (error) {
      toastError(error, { boundary: "calendar-invitation" });
    } finally {
      setAdding(null);
    }
  };

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      {children}
      <DropdownMenuContent align="start" className="w-64">
        {userId && (
          <>
            <CalendarDestinations
              adding={adding}
              mailboxId={attachment.mailboxId}
              onAdd={(calendar) => {
                void add(calendar);
              }}
              userId={userId}
            />
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem
          disabled={downloading || adding !== null}
          onSelect={onDownload}
        >
          <Icon aria-hidden icon={Download01Icon} size={16} />
          Download .ics
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
