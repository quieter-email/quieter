"use client";

import {
  SettingsInsetRow,
  SettingsRowText,
} from "@quieter/app/features/settings/components/settings-layout";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import { Button } from "@quieter/ui/button";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export const MailboxVerificationCodeSettings = ({
  disabled = false,
  hasAutomationAccess,
  mailboxId,
}: {
  disabled?: boolean;
  hasAutomationAccess: boolean;
  mailboxId: string;
}) => {
  const queryClient = useQueryClient();
  const options = orpc.mail.getMailboxVerificationCodeExtraction.queryOptions({
    input: { mailboxId },
  });
  const setting = useQuery(options);
  const update = useMutation({
    ...orpc.mail.setMailboxVerificationCodeExtraction.mutationOptions(),
    mutationKey: ["mail", "verification-code-extraction", mailboxId],
    onError: (error) => {
      toastError(error, {
        boundary: "mailbox-settings",
        fallback: "Could not update verification code detection.",
      });
    },
    onSuccess: (value) => {
      queryClient.setQueryData(options.queryKey, value);
    },
  });
  const enabled = setting.data?.enabled === true;

  return (
    <SettingsInsetRow>
      <SettingsRowText
        className="flex-1"
        title="Find verification codes with AI"
      >
        Check likely code emails using team credits. Codes supplied by your mail
        provider still appear when this is off.
        {!hasAutomationAccess && " Requires Pro access for this team."}
        {setting.isError && " Could not load this setting."}
      </SettingsRowText>
      {setting.isError ? (
        <Button
          onClick={() => {
            void setting.refetch();
          }}
          size="sm"
          variant="secondary"
        >
          Retry
        </Button>
      ) : (
        <Switch
          aria-label="Find verification codes with AI"
          checked={enabled}
          disabled={
            setting.isPending ||
            (!enabled && (disabled || !hasAutomationAccess))
          }
          onCheckedChange={(checked) => {
            update.mutate({ enabled: checked, mailboxId });
          }}
          pending={update.isPending}
          size="sm"
        >
          <SwitchThumb />
        </Switch>
      )}
    </SettingsInsetRow>
  );
};
