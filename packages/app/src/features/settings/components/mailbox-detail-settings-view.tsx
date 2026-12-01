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
  SettingsLoadingState,
  SettingsPageHeader,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import { useMailboxDetailViewState } from "@quieter/app/features/settings/components/use-mailbox-detail-view-state";
import { Button } from "@quieter/ui/button";
import { useNavigate } from "@tanstack/react-router";

export const MailboxDetailSettingsView = ({
  mailboxId,
}: {
  mailboxId: string;
}) => {
  const navigate = useNavigate({ from: "/settings" });
  const {
    areMailboxesPending,
    canMakeMailboxPrivate,
    detailGroup,
    detailManagedDivisions,
    detailManagedMembers,
    hasAutomationAccess,
    managedMailboxQuery,
    mutations,
    organizations,
    placementItems,
    selectedMailbox,
  } = useMailboxDetailViewState(mailboxId);

  if (
    areMailboxesPending ||
    (selectedMailbox === null && managedMailboxQuery.isPending)
  ) {
    return (
      <SettingsLoadingState className="min-h-64" label="Loading mailbox" />
    );
  }

  const managedDetails = managedMailboxQuery.isError
    ? undefined
    : managedMailboxQuery.data;
  const isContentManager =
    selectedMailbox?.provider === "managed" &&
    selectedMailbox.grantRole === "manager";
  const managedSettings =
    managedDetails !== undefined || isContentManager ? (
      <ManagedMailboxManagerSettingsSection
        canMakePrivate={canMakeMailboxPrivate}
        detailManagedDivisions={detailManagedDivisions}
        detailManagedMembers={detailManagedMembers}
        emailAddress={
          managedDetails?.mailbox.emailAddress ??
          selectedMailbox?.emailAddress ??
          ""
        }
        hasAutomationAccess={hasAutomationAccess}
        includeApiMessagesSwitchId={`managed-api-messages-${mailboxId}`}
        isContentManager={isContentManager}
        mailboxId={mailboxId}
        managedMailboxQuery={managedMailboxQuery}
        removeManagedMailboxDivisionGrantMutation={asSettingsMutation(
          mutations.removeManagedMailboxDivisionGrantMutation
        )}
        removeManagedMailboxGrantMutation={asSettingsMutation(
          mutations.removeManagedMailboxGrantMutation
        )}
        setGmailAutoLabelingMutation={asSettingsMutation(
          mutations.setGmailAutoLabelingMutation
        )}
        setManagedMailboxAccessModeMutation={asSettingsMutation(
          mutations.setManagedMailboxAccessModeMutation
        )}
        setManagedMailboxDivisionGrantMutation={asSettingsMutation(
          mutations.setManagedMailboxDivisionGrantMutation
        )}
        setManagedMailboxGrantMutation={asSettingsMutation(
          mutations.setManagedMailboxGrantMutation
        )}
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
                runDetached(async () => {
                  await navigate({
                    replace: true,
                    search: (previous) => ({ ...previous, mailboxId: "" }),
                    to: ".",
                  });
                });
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
      setGmailAutoLabelingMutation={asSettingsMutation(
        mutations.setGmailAutoLabelingMutation
      )}
    />
  );
};
