"use client";

import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { mailFeatures } from "@quieter/app/env";
import { GmailMailboxDetailSections } from "@quieter/app/features/settings/components/gmail-mailbox-detail-sections";
import { GmailMailboxNameSettings } from "@quieter/app/features/settings/components/gmail-mailbox-name-settings";
import { MailboxDetailGeneralSection } from "@quieter/app/features/settings/components/mailbox-detail-general-section";
import type { SettingsMutation } from "@quieter/app/features/settings/components/mailbox-detail-mutation-types";
import { MailboxEmailAppsSettings } from "@quieter/app/features/settings/components/mailbox-email-apps-settings";
import { MailboxRemovalSettings } from "@quieter/app/features/settings/components/mailbox-removal-settings";
import {
  getMailboxDisplayTitle,
  hasTrimmedDisplayName,
} from "@quieter/app/features/settings/components/mailboxes-settings-shared";
import {
  SettingsCard,
  SettingsPageHeader,
  SettingsSection,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import { canAccessMailboxSettingsSection } from "@quieter/app/features/settings/domain/settings-destination";
import { toastError } from "@quieter/app/lib/error-toast";
import { isSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import type { RouterOutputs } from "@quieter/orpc";
import { LinkButton } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import type { ReactNode } from "react";

import { MailboxIntelligenceSection } from "./mailbox-intelligence-section";
import { MailboxWebhookSettings } from "./mailbox-webhook-settings";

type Mailbox =
  RouterOutputs["mail"]["listMailboxes"]["groups"][number]["mailboxes"][number];

export const MailboxDetailSettingsContent = ({
  deleteManagedMailboxMutation,
  detailGroupName,
  disconnectMailboxMutation,
  hasAutomationAccess,
  isStartingGmail,
  mailbox,
  managedSettings,
  moveGmailMailboxMutation,
  onStartGmailConnection,
  organizations,
  placementItems,
}: {
  deleteManagedMailboxMutation: SettingsMutation<{ mailboxId: string }>;
  detailGroupName: string | undefined;
  disconnectMailboxMutation: SettingsMutation<{ mailboxId: string }>;
  hasAutomationAccess: boolean;
  isStartingGmail: boolean;
  mailbox: Mailbox;
  managedSettings: ReactNode;
  moveGmailMailboxMutation: SettingsMutation<{
    mailboxId: string;
    organizationId: string;
  }>;
  onStartGmailConnection: (input: {
    mailboxId: string;
    organizationId: string;
  }) => Promise<void>;
  organizations: { id: string; name: string }[];
  placementItems: { label: string; value: string }[];
}) => {
  const title = getMailboxDisplayTitle(
    mailbox.displayName,
    mailbox.emailAddress
  );
  const isCatchAll = mailbox.emailAddress.startsWith("*@");
  const address = isCatchAll
    ? mailbox.emailAddress.slice(2)
    : mailbox.emailAddress;
  const isGmail = mailbox.provider === "gmail";
  const isManagedManager =
    mailbox.provider === "managed" && mailbox.grantRole === "manager";
  const isManagedNonManager =
    mailbox.provider === "managed" && mailbox.grantRole !== "manager";
  const isApi = mailbox.provider === "api";

  return (
    <div className={settingsSurfaceVariants({ variant: "page" })}>
      <SettingsPageHeader title={title}>
        {isCatchAll && <span>Catch-all, </span>}
        {hasTrimmedDisplayName(mailbox.displayName) &&
          mailbox.displayName?.trim() !== address && <span>{address}, </span>}
        {detailGroupName}
      </SettingsPageHeader>

      {!isApi && (
        <MailboxDetailGeneralSection
          isMovePending={moveGmailMailboxMutation.isPending}
          isStartingGmail={isStartingGmail}
          mailbox={mailbox}
          moveGmailMailboxMutation={moveGmailMailboxMutation}
          onStartGmailConnection={onStartGmailConnection}
          organizations={organizations}
          placementItems={placementItems}
        />
      )}

      {isGmail && (
        <GmailMailboxNameSettings
          key={`name-${mailbox.id}`}
          mailbox={mailbox}
        />
      )}

      {isGmail && (
        <GmailMailboxDetailSections
          connectionStatus={mailbox.connectionStatus}
          disconnectPending={disconnectMailboxMutation.isPending}
          emailAddress={mailbox.emailAddress}
          hasAutomationAccess={hasAutomationAccess}
          mailboxId={mailbox.id}
          shared={mailbox.hasOtherAccess}
          onDisconnect={() => {
            disconnectMailboxMutation.mutate(
              { mailboxId: mailbox.id },
              {
                onError: (error) => {
                  toastError(error, {
                    boundary: "mailbox-settings",
                    fallback: "Could not remove mailbox.",
                  });
                },
              }
            );
          }}
        />
      )}

      {isManagedNonManager && managedSettings === null && (
        <SettingsSection title="Mailbox settings">
          <SettingsCard>
            <div className={settingsSurfaceVariants({ variant: "body" })}>
              <p className="text-body text-fg">Manager access required</p>
              <p className="mt-1 max-w-2xl text-body/6 text-muted-fg">
                A mailbox manager can change inbox features, routing, and member
                access. Your current role still lets you use every mail action
                included with that role.
              </p>
            </div>
          </SettingsCard>
        </SettingsSection>
      )}

      {managedSettings}

      {mailFeatures.assistant &&
        isManagedNonManager &&
        mailbox.connectionStatus === "connected" && (
          <MailboxIntelligenceSection
            connected
            hasAutomationAccess={hasAutomationAccess}
            mailboxId={mailbox.id}
            shared={mailbox.hasOtherAccess}
          />
        )}

      {mailFeatures.webhooks &&
        !isSandboxMailboxId(mailbox.id) &&
        (isGmail || isManagedManager) && (
          <MailboxWebhookSettings
            key={`webhooks-${mailbox.id}`}
            mailboxId={mailbox.id}
          />
        )}

      {canAccessMailboxSettingsSection(mailbox, "email-apps") && (
        <MailboxEmailAppsSettings
          isManager={isManagedManager}
          key={`email-apps-${mailbox.id}`}
          mailboxId={mailbox.id}
        />
      )}

      {isManagedManager && (
        <MailboxRemovalSettings
          key={mailbox.id}
          emailAddress={mailbox.emailAddress}
          isPending={deleteManagedMailboxMutation.isPending}
          kind="managed"
          onRemove={() => {
            deleteManagedMailboxMutation.mutate(
              { mailboxId: mailbox.id },
              {
                onError: (error) => {
                  toastError(error, {
                    boundary: "mailbox-settings",
                    fallback: "Could not delete mailbox.",
                  });
                },
              }
            );
          }}
        />
      )}

      {isApi && (
        <SettingsSection title="Mailbox capabilities">
          <SettingsCard>
            <div className={settingsSurfaceVariants({ variant: "body" })}>
              <p className="text-body text-fg">Send-only mailbox</p>
              <p className="mt-1 max-w-2xl text-body/6 text-muted-fg">
                This address sends through your team API. Manage access in
                Console.
              </p>
              <LinkButton
                className="mt-4"
                search={{
                  organizationId: mailbox.organizationId ?? undefined,
                  view: "api-keys",
                }}
                to="/console"
                size="sm"
                variant="subtle-link"
              >
                Open API keys
                <Icon aria-hidden icon={ArrowRight01Icon} />
              </LinkButton>
            </div>
          </SettingsCard>
        </SettingsSection>
      )}
    </div>
  );
};
