"use client";

import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { GmailMailboxDetailSections } from "@quieter/app/features/settings/components/gmail-mailbox-detail-sections";
import { GmailMailboxNameSettings } from "@quieter/app/features/settings/components/gmail-mailbox-name-settings";
import { MailboxActionsSettings } from "@quieter/app/features/settings/components/mailbox-actions-settings";
import { MailboxDetailGeneralSection } from "@quieter/app/features/settings/components/mailbox-detail-general-section";
import type {
  ManagedMailboxToggleInput,
  SettingsMutation,
} from "@quieter/app/features/settings/components/mailbox-detail-mutation-types";
import { MailboxRemovalSettings } from "@quieter/app/features/settings/components/mailbox-removal-settings";
import { MailboxSignatureSettings } from "@quieter/app/features/settings/components/mailbox-signature-settings";
import {
  getMailboxDisplayTitle,
  hasTrimmedDisplayName,
  runDetached,
} from "@quieter/app/features/settings/components/mailboxes-settings-shared";
import {
  SettingsCard,
  SettingsPageHeader,
  SettingsSection,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import { canAccessMailboxSettingsSection } from "@quieter/app/features/settings/domain/settings-destination";
import { toastError } from "@quieter/app/lib/error-toast";
import type { RouterOutputs } from "@quieter/orpc";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { useNavigate } from "@tanstack/react-router";
import type { ComponentProps, ReactNode } from "react";

type Mailbox =
  RouterOutputs["mail"]["listMailboxes"]["groups"][number]["mailboxes"][number];

export const MailboxDetailSettingsContent = ({
  actionsQuery,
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
  setGmailAutoLabelingMutation,
}: {
  actionsQuery: ComponentProps<typeof MailboxActionsSettings>["query"];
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
  setGmailAutoLabelingMutation: SettingsMutation<ManagedMailboxToggleInput>;
}) => {
  const navigate = useNavigate({ from: "/settings" });
  const title = getMailboxDisplayTitle(
    mailbox.displayName,
    mailbox.emailAddress
  );
  const autoLabelSwitchId = `gmail-auto-label-${mailbox.id}`;
  const isGmail = mailbox.provider === "gmail";
  const isManagedManager =
    mailbox.provider === "managed" && mailbox.grantRole === "manager";
  const isManagedNonManager =
    mailbox.provider === "managed" && mailbox.grantRole !== "manager";
  const isApi = mailbox.provider === "api";

  return (
    <div className={settingsSurfaceVariants({ variant: "page" })}>
      <SettingsPageHeader title={title}>
        {hasTrimmedDisplayName(mailbox.displayName) && (
          <span>{mailbox.emailAddress}, </span>
        )}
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

      {canAccessMailboxSettingsSection(mailbox, "signature") && (
        <MailboxSignatureSettings
          key={`signature-${mailbox.id}`}
          mailbox={mailbox}
        />
      )}

      {canAccessMailboxSettingsSection(mailbox, "actions") && (
        <MailboxActionsSettings
          key={`actions-${mailbox.id}`}
          mailboxId={mailbox.id}
          query={actionsQuery}
        />
      )}

      {isGmail && (
        <GmailMailboxDetailSections
          autoLabelEnabled={mailbox.autoLabelEnabled}
          autoLabelSwitchId={autoLabelSwitchId}
          connectionStatus={mailbox.connectionStatus}
          disconnectPending={disconnectMailboxMutation.isPending}
          emailAddress={mailbox.emailAddress}
          hasAutomationAccess={hasAutomationAccess}
          mailboxId={mailbox.id}
          onAutoLabelChange={(enabled) => {
            // Optimistic; the mutation owns rollback and the failure toast.
            setGmailAutoLabelingMutation.mutate({
              enabled,
              mailboxId: mailbox.id,
            });
          }}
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
                This address sends through your team API. Its domain and access
                are managed in team settings.
              </p>
              <Button
                className="mt-4"
                onClick={() => {
                  runDetached(async () => {
                    await navigate({
                      search: (previous) => ({
                        ...previous,
                        mailboxId: "",
                        organizationId: mailbox.organizationId,
                        organizationView: "api-keys",
                        tab: "organization",
                      }),
                      to: ".",
                    });
                  });
                }}
                size="sm"
                type="button"
                variant="outline"
              >
                Open team settings
                <Icon aria-hidden icon={ArrowRight01Icon} />
              </Button>
            </div>
          </SettingsCard>
        </SettingsSection>
      )}
    </div>
  );
};
