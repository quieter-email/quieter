"use client";

import type {
  ManagedMailboxAccessChangeInput,
  ManagedMailboxPreferenceInput,
  ManagedMailboxUpdateInput,
  SettingsMutation,
} from "@quieter/app/features/settings/components/mailbox-detail-mutation-types";
import { ManagedMailboxDetailSettings } from "@quieter/app/features/settings/components/managed-mailbox-detail-settings";
import {
  SettingsCard,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import type { RouterOutputs } from "@quieter/orpc";
import { cn } from "@quieter/ui/cn";
import type { UseQueryResult } from "@tanstack/react-query";

type ManagedMailboxDetails = RouterOutputs["mail"]["getManagedMailboxDetails"];

export const ManagedMailboxManagerSettingsSection = ({
  changeManagedMailboxAccessMutation,
  detailManagedDivisions,
  detailManagedMembers,
  emailAddress,
  hasAutomationAccess,
  isAccessLoading,
  isContentManager,
  mailboxId,
  managedMailboxQuery,
  setManagedMailboxPreferenceMutation,
  updateManagedMailboxMutation,
}: {
  changeManagedMailboxAccessMutation: SettingsMutation<ManagedMailboxAccessChangeInput>;
  detailManagedDivisions: { id: string; name: string }[];
  detailManagedMembers: {
    id: string;
    user: { email: string; name: string | null };
    userId: string;
  }[];
  emailAddress: string;
  hasAutomationAccess: boolean;
  isAccessLoading: boolean;
  isContentManager: boolean;
  mailboxId: string;
  managedMailboxQuery: Pick<
    UseQueryResult<ManagedMailboxDetails>,
    "data" | "error"
  >;
  setManagedMailboxPreferenceMutation: SettingsMutation<ManagedMailboxPreferenceInput>;
  updateManagedMailboxMutation: SettingsMutation<ManagedMailboxUpdateInput>;
}) => {
  if (managedMailboxQuery.data === undefined) {
    return (
      <SettingsCard>
        <div
          className={cn(
            settingsSurfaceVariants({ variant: "body" }),
            "text-body text-destructive"
          )}
        >
          {managedMailboxQuery.error?.message ??
            "Could not load inbox settings."}
        </div>
      </SettingsCard>
    );
  }

  return (
    <ManagedMailboxDetailSettings
      detailManagedDivisions={detailManagedDivisions}
      detailManagedMembers={detailManagedMembers}
      details={managedMailboxQuery.data}
      emailAddress={emailAddress}
      hasAutomationAccess={hasAutomationAccess}
      isContentManager={isContentManager}
      isAccessLoading={isAccessLoading}
      isAccessPending={changeManagedMailboxAccessMutation.isPending}
      isPreferencePending={setManagedMailboxPreferenceMutation.isPending}
      isUpdatePending={updateManagedMailboxMutation.isPending}
      mailboxId={mailboxId}
      onAccessChange={(grant) => {
        changeManagedMailboxAccessMutation.mutate({ grant, mailboxId });
      }}
      onPreferenceChange={(key, enabled) => {
        setManagedMailboxPreferenceMutation.mutate({ enabled, key, mailboxId });
      }}
      onUpdateMailbox={(input, onSettled) => {
        updateManagedMailboxMutation.mutate(
          { ...input, mailboxId },
          { onSettled }
        );
      }}
    />
  );
};
