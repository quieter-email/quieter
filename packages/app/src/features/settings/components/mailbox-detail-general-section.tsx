"use client";

import { Loading03Icon, Mail01Icon } from "@hugeicons/core-free-icons";
import { mailFeatures, appName } from "@quieter/app/env";
import { MailboxAccessPill } from "@quieter/app/features/mailbox/components/mailbox-access-pill";
import type { MailboxGrantRole } from "@quieter/app/features/mailbox/components/mailbox-access-pill";
import { GmailCalendarConnectionRow } from "@quieter/app/features/settings/components/gmail-mailbox-detail-sections";
import {
  getMailboxDisplayTitle,
  runDetached,
} from "@quieter/app/features/settings/components/mailboxes-settings-shared";
import {
  SettingsRow,
  SettingsRows,
  SettingsSection,
} from "@quieter/app/features/settings/components/settings-layout";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { Pill } from "@quieter/ui/pill";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { useQuery } from "@tanstack/react-query";

import { PictureSettingsRow } from "./picture-settings-row";

const getGrantRoleDescription = (grantRole: MailboxGrantRole) => {
  if (grantRole === "manager") {
    return "You can configure this mailbox and its access.";
  }
  if (grantRole === "responder") {
    return "You can read and reply, but only managers can change mailbox settings.";
  }
  return "You can read this inbox, but only managers can change mailbox settings.";
};

const captureStatusCopy = {
  current: {
    description: "Background mail processing is up to date.",
    label: "Up to date",
  },
  importing: {
    description: "Your recent mail is being imported for background features.",
    label: "Importing",
  },
  pending: {
    description: "Background processing will start shortly.",
    label: "Waiting to start",
  },
  recovering: {
    description: "We're catching up on changes that were missed.",
    label: "Catching up",
  },
  retrying: {
    description:
      "Background processing is delayed and will retry automatically.",
    label: "Delayed",
  },
  syncing: {
    description: "Recent mail changes are being processed.",
    label: "Syncing",
  },
} as const;

const GmailBackgroundStatusRow = ({ mailboxId }: { mailboxId: string }) => {
  const capture = useQuery({
    ...orpc.mail.getMailCaptureStatus.queryOptions({
      input: { includeRetainedMessages: false, mailboxId },
    }),
    refetchInterval: 30_000,
  });
  const state = capture.data?.state;
  const status = state === undefined ? undefined : captureStatusCopy[state];
  const watchDelayed = capture.data?.watchRenewalDelayed === true;
  const slowUpdates = watchDelayed && state === "current";
  let action;
  let description = status?.description ?? "Checking background processing…";
  if (capture.isError) {
    description = "Couldn't check background processing.";
    action = (
      <Button
        size="sm"
        variant="secondary"
        onClick={() => void capture.refetch()}
      >
        Retry
      </Button>
    );
  } else if (status !== undefined) {
    if (slowUpdates) {
      description =
        "New mail may take longer to appear while updates reconnect.";
    } else if (watchDelayed) {
      description += " New mail may take longer to appear.";
    }
    if (capture.data?.coverageGapAt) {
      description +=
        " Some older mail may be missing from background features.";
    }
    action = (
      <Pill tone={watchDelayed || state === "retrying" ? "orange" : "neutral"}>
        {slowUpdates ? "Delayed" : status.label}
      </Pill>
    );
  }
  return (
    <SettingsRow action={action} title="Background processing">
      {description}
    </SettingsRow>
  );
};

export const MailboxDetailGeneralSection = ({
  isMovePending,
  isStartingGmail,
  mailbox,
  moveGmailMailboxMutation,
  onStartGmailConnection,
  organizations,
  placementItems,
}: {
  isMovePending: boolean;
  isStartingGmail: boolean;
  mailbox: {
    connectionStatus: string;
    displayName: string | null;
    emailAddress: string;
    grantRole?: MailboxGrantRole | null;
    id: string;
    organizationId: string;
    provider: string;
  };
  moveGmailMailboxMutation: {
    isPending: boolean;
    mutate: (
      variables: { mailboxId: string; organizationId: string },
      options?: { onError?: (error: unknown) => void }
    ) => void;
  };
  onStartGmailConnection: (input: {
    mailboxId: string;
    organizationId: string;
  }) => Promise<void>;
  organizations: { id: string; name: string }[];
  placementItems: { label: string; value: string }[];
}) => (
  <SettingsSection
    description="Manage this mailbox's connection, placement, and access."
    title="General"
  >
    <SettingsRows>
      {mailFeatures.objectStorage &&
        (mailbox.provider === "gmail" ||
          (mailbox.provider === "managed" &&
            mailbox.grantRole === "manager")) && (
          <PictureSettingsRow
            key={mailbox.id}
            name={getMailboxDisplayTitle(
              mailbox.displayName,
              mailbox.emailAddress
            )}
            target={{ kind: "mailbox", mailboxId: mailbox.id }}
          />
        )}
      {mailbox.provider === "gmail" && (
        <SettingsRow
          action={
            <Select
              disabled={isMovePending}
              items={placementItems}
              onValueChange={(value = "") => {
                if (value === "" || value === null) {
                  return;
                }
                moveGmailMailboxMutation.mutate(
                  { mailboxId: mailbox.id, organizationId: value },
                  {
                    onError: (error) => {
                      toastError(error, {
                        boundary: "mailbox-settings",
                        fallback: "Could not move mailbox.",
                      });
                    },
                  }
                );
              }}
              value={mailbox.organizationId}
            >
              <SelectTrigger
                aria-label={`Team for ${mailbox.emailAddress}`}
                className="max-w-44"
                pending={isMovePending}
                size="sm"
                variant="ghost"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                {organizations.map((organization) => (
                  <SelectItem key={organization.id} value={organization.id}>
                    {organization.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
          title="Team"
        >
          Uses this team&apos;s mailbox defaults and credits. This mailbox stays
          private to you.
        </SettingsRow>
      )}

      {mailbox.provider === "managed" &&
        mailbox.grantRole !== undefined &&
        mailbox.grantRole !== null && (
          <SettingsRow
            action={<MailboxAccessPill role={mailbox.grantRole} />}
            title="Your access"
          >
            {getGrantRoleDescription(mailbox.grantRole)}
          </SettingsRow>
        )}

      {mailbox.provider === "gmail" && (
        <SettingsRow
          action={
            mailbox.connectionStatus === "needs_reconnect" ? (
              <Button
                disabled={isStartingGmail}
                onClick={() => {
                  runDetached(async () => {
                    await onStartGmailConnection({
                      mailboxId: mailbox.id,
                      organizationId: mailbox.organizationId,
                    });
                  });
                }}
                pending={isStartingGmail}
                pendingLabel="Connecting…"
                size="sm"
                type="button"
              >
                <Icon
                  aria-hidden
                  animation={isStartingGmail ? "spin" : undefined}
                  icon={isStartingGmail ? Loading03Icon : Mail01Icon}
                />
                Reconnect
              </Button>
            ) : (
              <span className="text-caption text-muted-fg">Connected</span>
            )
          }
          title="Mail connection"
        >
          {mailbox.connectionStatus === "needs_reconnect"
            ? "Reconnect through Google to resume reading and sending mail."
            : `${appName} can read and send mail for this account.`}
        </SettingsRow>
      )}
      {mailbox.provider === "gmail" &&
        mailbox.connectionStatus === "connected" && (
          <GmailBackgroundStatusRow mailboxId={mailbox.id} />
        )}
      {mailbox.provider === "gmail" && (
        <GmailCalendarConnectionRow
          key={mailbox.id}
          connectionStatus={mailbox.connectionStatus}
          emailAddress={mailbox.emailAddress}
          mailboxId={mailbox.id}
        />
      )}
    </SettingsRows>
  </SettingsSection>
);
