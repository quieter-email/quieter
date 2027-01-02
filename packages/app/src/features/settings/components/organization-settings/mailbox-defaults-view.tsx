"use client";

import { mailFeatures } from "@quieter/app/env";
import { MailboxPreferenceSwitchRow } from "@quieter/app/features/settings/components/mailbox-preference-controls";
import { managedMailboxSettingsQueryKeyRoot } from "@quieter/app/features/settings/components/managed-mailbox-settings-query";
import {
  SettingsCard,
  SettingsErrorState,
  SettingsInsetRows,
  SettingsPageHeader,
  SettingsSection,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import { TEAM_MAILBOX_PREFERENCE_ORDER } from "@quieter/app/features/settings/domain/mailbox-preferences";
import { toastError } from "@quieter/app/lib/error-toast";
import { invalidateMailboxMessageQueries } from "@quieter/app/lib/mail/inbox-query/query-cache";
import { getMailboxesQueryKey } from "@quieter/app/lib/mailboxes-query";
import { orpc } from "@quieter/app/lib/orpc";
import { getOrganizationApiMailboxId } from "@quieter/mail/messages";
import { SettingsRowsLoading } from "@quieter/ui/settings-layout";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export const MailboxDefaultsView = ({
  canManage,
  hasAutomationAccess,
  organizationId,
}: {
  canManage: boolean;
  hasAutomationAccess: boolean;
  organizationId: string;
}) => {
  const queryClient = useQueryClient();
  const preferencesQuery = orpc.organization.getMailboxPreferences.queryOptions(
    { input: { organizationId } }
  );
  const preferences = useQuery(preferencesQuery);
  const update = useMutation(
    orpc.organization.setMailboxPreference.mutationOptions({
      mutationKey: ["organization", organizationId, "set-mailbox-preference"],
      onError: (error) => {
        toastError(error, {
          boundary: "mailbox-settings",
          fallback: "Could not update mailbox defaults.",
        });
      },
      onSettled: async (_data, _error, input) => {
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: preferencesQuery.queryKey,
          }),
          queryClient.invalidateQueries({ queryKey: getMailboxesQueryKey() }),
          queryClient.invalidateQueries({
            queryKey: managedMailboxSettingsQueryKeyRoot,
          }),
          queryClient.invalidateQueries({
            queryKey: orpc.mail.getGmailMailboxPreferences.key(),
          }),
          input.key === "includeApiSentMessages" &&
            invalidateMailboxMessageQueries(
              queryClient,
              getOrganizationApiMailboxId(input.organizationId)
            ),
        ]);
      },
    })
  );

  let content;
  if (preferences.isPending) {
    content = <SettingsRowsLoading label="Loading mailbox defaults" />;
  } else if (preferences.isError) {
    content = (
      <SettingsErrorState
        message={
          preferences.error.message ?? "Could not load mailbox defaults."
        }
        onRetry={() => {
          void preferences.refetch();
        }}
      />
    );
  } else {
    content = (
      <SettingsSection
        description={
          canManage
            ? undefined
            : "Only admins and owners can change these preferences."
        }
      >
        <SettingsCard>
          <SettingsInsetRows>
            {TEAM_MAILBOX_PREFERENCE_ORDER.filter(
              (key) =>
                mailFeatures.assistant || key === "includeApiSentMessages"
            ).map((key) => (
              <MailboxPreferenceSwitchRow
                canManage={canManage}
                checked={preferences.data[key]}
                hasAutomationAccess={hasAutomationAccess}
                key={key}
                onCheckedChange={(enabled) => {
                  update.mutate({ enabled, key, organizationId });
                }}
                pending={update.isPending}
                preferenceKey={key}
              />
            ))}
          </SettingsInsetRows>
        </SettingsCard>
      </SettingsSection>
    );
  }

  return (
    <div className={settingsSurfaceVariants({ variant: "page" })}>
      <SettingsPageHeader title="Mailbox defaults">
        {mailFeatures.gmail
          ? "Team mailboxes and Gmail accounts in this team use these preferences unless they choose their own."
          : "Team mailboxes use these preferences unless they choose their own."}
      </SettingsPageHeader>
      {content}
    </div>
  );
};
