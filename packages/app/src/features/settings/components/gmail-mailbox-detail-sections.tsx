"use client";

import { mailFeatures } from "@quieter/app/env";
import { MailboxPreferenceOverrideRow } from "@quieter/app/features/settings/components/mailbox-preference-controls";
import { MailboxRemovalSettings } from "@quieter/app/features/settings/components/mailbox-removal-settings";
import {
  SettingsInlineLoading,
  SettingsInsetRow,
  SettingsRow,
  SettingsRowText,
} from "@quieter/app/features/settings/components/settings-layout";
import { INTELLIGENCE_PREFERENCES } from "@quieter/app/features/settings/domain/mailbox-preferences";
import { authClient } from "@quieter/app/lib/auth";
import { calendarAccountsQueryOptions } from "@quieter/app/lib/calendar-query";
import { toastError } from "@quieter/app/lib/error-toast";
import { openGoogleAccountLink } from "@quieter/app/lib/google-account-link";
import { getMailboxesQueryKey } from "@quieter/app/lib/mailboxes-query";
import { orpc } from "@quieter/app/lib/orpc";
import { Button } from "@quieter/ui/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import { useState } from "react";

import {
  MailboxIntelligenceSection,
  useFeatureCoverageLabel,
} from "./mailbox-intelligence-section";
import { useMailboxRoute } from "./use-mailbox-route";

export const GmailCalendarConnectionRow = ({
  connectionStatus,
  emailAddress,
  mailboxId,
}: {
  connectionStatus: string;
  emailAddress: string;
  mailboxId: string;
}) => {
  const userId = authClient.useSession().data?.user.id;
  const queryClient = useQueryClient();
  const route = useMailboxRoute();
  const calendarResult =
    route.mailboxId === mailboxId ? route.gmail : undefined;
  const returnTo = useLocation({ select: (location) => location.href });
  const accounts = useQuery({
    ...calendarAccountsQueryOptions(userId ?? ""),
    enabled: userId !== undefined,
  });
  const [pendingAction, setPendingAction] = useState<
    "connect" | "retry" | null
  >(null);
  const account = accounts.data?.accounts.find(
    (candidate) => candidate.mailboxId === mailboxId
  );
  const connected = account?.status === "connected";
  const needsReconnect =
    connectionStatus === "needs_reconnect" ||
    account?.status === "needs-reconnect";
  const enableCalendar = async () => {
    setPendingAction("connect");
    try {
      await openGoogleAccountLink({
        capability: "calendar",
        loginHint: emailAddress,
        mailboxId,
        queryClient,
        returnTo,
      });
    } catch (error) {
      toastError(error, { boundary: "gmail-connect" });
    } finally {
      setPendingAction(null);
    }
  };
  const retry = async () => {
    setPendingAction("retry");
    try {
      await accounts.refetch({ throwOnError: true });
    } catch (error) {
      toastError(error, { boundary: "gmail-connect" });
    } finally {
      setPendingAction(null);
    }
  };

  let description =
    "Allow calendar access for this Google account to view events and add invitations.";
  if (needsReconnect) {
    description = "Reconnect this mailbox to restore mail and calendar access.";
  } else if (connected) {
    description =
      "Your calendars use this mailbox's Google connection and stay private to you.";
  } else if (accounts.isError) {
    description = "Calendar access could not be checked. Try again.";
  } else if (calendarResult === "calendar_permission_required") {
    description =
      "Calendar access was not granted. Choose Enable calendar and allow calendar access to try again.";
  } else if (calendarResult === "calendar_error") {
    description =
      "Calendar setup did not finish. Choose Enable calendar to try again.";
  }

  let action;
  if (accounts.isPending) {
    action = <SettingsInlineLoading label="Checking calendar access" />;
  } else if (accounts.isError) {
    action = (
      <Button
        onClick={() => {
          void retry();
        }}
        pending={pendingAction === "retry"}
        size="sm"
        variant="secondary"
      >
        Retry
      </Button>
    );
  } else if (connected && !needsReconnect) {
    action = <span className="text-caption text-muted-fg">Connected</span>;
  } else if (connectionStatus !== "needs_reconnect") {
    action = (
      <Button
        onClick={() => {
          void enableCalendar();
        }}
        pending={pendingAction === "connect"}
        pendingLabel="Opening Google"
        size="sm"
      >
        {needsReconnect ? "Reconnect" : "Enable calendar"}
      </Button>
    );
  }

  return (
    <SettingsRow action={action} title="Calendar">
      {description}
    </SettingsRow>
  );
};

const GMAIL_PREFERENCE_DESCRIPTIONS = {
  autoLabelEnabled:
    "Label new Inbox mail using each label's inclusion criteria.",
  importantMailEnabled:
    "Show Important and let AI identify important messages for this mailbox.",
  verificationCodeExtraction: undefined,
} as const;

const GmailMailboxIntelligenceRows = ({
  connectionStatus,
  emailAddress,
  hasAutomationAccess,
  mailboxId,
}: {
  connectionStatus: string;
  emailAddress: string;
  hasAutomationAccess: boolean;
  mailboxId: string;
}) => {
  const queryClient = useQueryClient();
  const preferencesQuery = orpc.mail.getGmailMailboxPreferences.queryOptions({
    input: { mailboxId },
  });
  const preferences = useQuery(preferencesQuery);
  const getCoverageLabel = useFeatureCoverageLabel(
    mailboxId,
    hasAutomationAccess && connectionStatus === "connected"
  );
  const update = useMutation(
    orpc.mail.setGmailMailboxPreference.mutationOptions({
      mutationKey: ["mail", "set-gmail-mailbox-preference", mailboxId],
      onError: (error) => {
        toastError(error, {
          boundary: "mailbox-settings",
          fallback: "Could not update mailbox.",
        });
      },
      onSettled: async () => {
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: preferencesQuery.queryKey,
          }),
          queryClient.invalidateQueries({ queryKey: getMailboxesQueryKey() }),
        ]);
      },
    })
  );

  if (preferences.isPending) {
    return (
      <SettingsInsetRow>
        <SettingsInlineLoading label="Loading mailbox preferences" />
      </SettingsInsetRow>
    );
  }
  if (preferences.isError) {
    return (
      <SettingsInsetRow>
        <SettingsRowText className="flex-1" title="Intelligence">
          Could not load these settings.
        </SettingsRowText>
        <Button
          onClick={() => {
            void preferences.refetch();
          }}
          size="sm"
          variant="secondary"
        >
          Retry
        </Button>
      </SettingsInsetRow>
    );
  }
  return INTELLIGENCE_PREFERENCES.map(({ feature, key }) => (
    <MailboxPreferenceOverrideRow
      canTurnOn={
        key === "importantMailEnabled" || connectionStatus === "connected"
      }
      coverage={feature && getCoverageLabel(feature)}
      description={GMAIL_PREFERENCE_DESCRIPTIONS[key]}
      emailAddress={emailAddress}
      hasAutomationAccess={hasAutomationAccess}
      key={key}
      onChange={(enabled) => {
        update.mutate({ enabled, key, mailboxId });
      }}
      pending={update.isPending}
      preferenceKey={key}
      preferences={preferences.data}
    />
  ));
};

export const GmailMailboxDetailSections = ({
  connectionStatus,
  disconnectPending,
  emailAddress,
  hasAutomationAccess,
  mailboxId,
  onDisconnect,
  shared,
}: {
  connectionStatus: string;
  disconnectPending: boolean;
  emailAddress: string;
  hasAutomationAccess: boolean;
  mailboxId: string;
  onDisconnect: () => void;
  shared: boolean;
}) => (
  <>
    {mailFeatures.assistant && (
      <MailboxIntelligenceSection
        connected={connectionStatus === "connected"}
        hasAutomationAccess={hasAutomationAccess}
        mailboxId={mailboxId}
        shared={shared}
      >
        <GmailMailboxIntelligenceRows
          connectionStatus={connectionStatus}
          emailAddress={emailAddress}
          hasAutomationAccess={hasAutomationAccess}
          key={mailboxId}
          mailboxId={mailboxId}
        />
      </MailboxIntelligenceSection>
    )}
    <MailboxRemovalSettings
      key={emailAddress}
      emailAddress={emailAddress}
      isPending={disconnectPending}
      kind="gmail"
      onRemove={onDisconnect}
    />
  </>
);
