"use client";

import { toastError } from "@quieter/app/lib/error-toast";
import {
  getMailboxesQueryKey,
  mailboxesQueryOptions,
} from "@quieter/app/lib/mailboxes-query";
import { orpc } from "@quieter/app/lib/orpc";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { SettingsInsetRow, SettingsRowText } from "./settings-layout";

export const ImportantMailSetting = ({ mailboxId }: { mailboxId: string }) => {
  const queryClient = useQueryClient();
  const { data: mailbox } = useQuery({
    ...mailboxesQueryOptions(),
    select: (manifest) =>
      manifest.groups
        .flatMap((group) => group.mailboxes)
        .find(({ id }) => id === mailboxId),
  });
  const update = useMutation(
    orpc.mail.setMailboxImportantMail.mutationOptions({
      mutationKey: ["mail", "set-mailbox-important-mail", mailboxId],
      onError: (error) => {
        toastError(error, { boundary: "mailbox-settings" });
      },
      onSuccess: async () => {
        await queryClient.invalidateQueries({
          queryKey: getMailboxesQueryKey(),
          refetchType: "all",
        });
      },
    })
  );
  const enabled = mailbox?.importantMailEnabled ?? true;

  return (
    <SettingsInsetRow>
      <SettingsRowText className="flex-1" title="Important mail">
        Show Important for this mailbox and use AI to identify important
        messages. For shared mailboxes, this applies to everyone with access.
      </SettingsRowText>
      <Switch
        aria-label="Important mail"
        checked={update.isPending ? update.variables.enabled : enabled}
        disabled={mailbox === undefined}
        onCheckedChange={(checked) => {
          update.mutate({ enabled: checked, mailboxId });
        }}
        pending={update.isPending}
        size="sm"
      >
        <SwitchThumb />
      </Switch>
    </SettingsInsetRow>
  );
};
