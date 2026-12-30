"use client";

import { asSettingsMutation } from "@quieter/app/features/settings/components/mailbox-detail-mutation-types";
import { MailboxDetailSettingsContent } from "@quieter/app/features/settings/components/mailbox-detail-settings-content";
import {
  getMailboxDisplayTitle,
  runDetached,
} from "@quieter/app/features/settings/components/mailboxes-settings-shared";
import { ManagedMailboxManagerSettingsSection } from "@quieter/app/features/settings/components/managed-mailbox-manager-settings-section";
import {
  SettingsCard,
  SettingsPageHeader,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import { SettingsPageLoading } from "@quieter/app/features/settings/components/settings-page-loading";
import { useMailboxDetailViewState } from "@quieter/app/features/settings/components/use-mailbox-detail-view-state";
import { Button } from "@quieter/ui/button";
import { Navigate } from "@tanstack/react-router";

import { useMailboxRoute } from "./use-mailbox-route";

export const MailboxDetailSettingsView = ({
  mailboxId,
}: {
  mailboxId: string;
}) => {
  const { backToMailboxes, inConsole, organizationId, mailboxLink } =
    useMailboxRoute();
  const {
    detailGroup,
    detailManagedDivisions,
    detailManagedMembers,
    hasAutomationAccess,
    isAccessLoading,
    isDetailPending,
    managedMailboxQuery,
    mutations,
    organizations,
    placementItems,
    selectedMailbox,
  } = useMailboxDetailViewState(mailboxId);

  if (isDetailPending) {
    return <SettingsPageLoading label="Loading mailbox" />;
  }

  const managedDetails = managedMailboxQuery.isError
    ? undefined
    : managedMailboxQuery.data;
  const mailboxTeamId =
    selectedMailbox?.organizationId ?? managedDetails?.mailbox.organizationId;
  if (inConsole && mailboxTeamId && mailboxTeamId !== organizationId) {
    return (
      <Navigate
        replace
        {...mailboxLink({ mailboxId, organizationId: mailboxTeamId })}
      />
    );
  }
  const isContentManager =
    selectedMailbox?.provider === "managed" &&
    selectedMailbox.grantRole === "manager";
  const managedSettings =
    managedDetails !== undefined || isContentManager ? (
      <ManagedMailboxManagerSettingsSection
        changeManagedMailboxAccessMutation={asSettingsMutation(
          mutations.changeManagedMailboxAccessMutation
        )}
        connected={selectedMailbox?.connectionStatus === "connected"}
        detailManagedDivisions={detailManagedDivisions}
        detailManagedMembers={detailManagedMembers}
        emailAddress={
          managedDetails?.mailbox.emailAddress ??
          selectedMailbox?.emailAddress ??
          ""
        }
        hasAutomationAccess={hasAutomationAccess}
        isAccessLoading={isAccessLoading}
        isContentManager={isContentManager}
        mailboxId={mailboxId}
        managedMailboxQuery={{
          data: managedDetails,
          error: managedMailboxQuery.error,
        }}
        setManagedMailboxPreferenceMutation={asSettingsMutation(
          mutations.setManagedMailboxPreferenceMutation
        )}
        shared={selectedMailbox?.hasOtherAccess ?? false}
        updateManagedMailboxMutation={asSettingsMutation(
          mutations.updateManagedMailboxMutation
        )}
      />
    ) : null;

  if (selectedMailbox === null && managedDetails !== undefined) {
    return (
      <div className={settingsSurfaceVariants({ variant: "page" })}>
        <SettingsPageHeader
          title={getMailboxDisplayTitle(
            managedDetails.mailbox.displayName,
            managedDetails.mailbox.emailAddress
          )}
        >
          Team administration. You need a mailbox grant to open this inbox.
        </SettingsPageHeader>
        {managedSettings}
      </div>
    );
  }

  if (selectedMailbox === null) {
    return (
      <div className={settingsSurfaceVariants({ variant: "page" })}>
        <SettingsPageHeader title="Mailbox unavailable">
          This mailbox is no longer available to your account.
        </SettingsPageHeader>
        <SettingsCard>
          <div className={settingsSurfaceVariants({ variant: "body" })}>
            <Button
              onClick={() => {
                runDetached(backToMailboxes);
              }}
              size="sm"
              type="button"
              variant="outline"
            >
              View mailboxes
            </Button>
          </div>
        </SettingsCard>
      </div>
    );
  }

  return (
    <MailboxDetailSettingsContent
      deleteManagedMailboxMutation={asSettingsMutation(
        mutations.deleteManagedMailboxMutation
      )}
      detailGroupName={detailGroup?.name}
      disconnectMailboxMutation={asSettingsMutation(
        mutations.disconnectMailboxMutation
      )}
      hasAutomationAccess={hasAutomationAccess}
      isStartingGmail={mutations.isStartingGmail}
      mailbox={selectedMailbox}
      managedSettings={managedSettings}
      moveGmailMailboxMutation={asSettingsMutation(
        mutations.moveGmailMailboxMutation
      )}
      onStartGmailConnection={async (input) => {
        await mutations.startGmailConnection({ ...input, organizations });
      }}
      organizations={organizations}
      placementItems={placementItems}
    />
  );
};
