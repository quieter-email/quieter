import {
  SettingsErrorState,
  SettingsRow,
  SettingsRows,
  SettingsSection,
} from "@quieter/app/features/settings/components/settings-layout";
import {
  DEFAULT_VIEW_OPTIONS,
  setDefaultView,
  useDefaultView,
} from "@quieter/app/features/settings/domain/default-view-setting";
import { authClient } from "@quieter/app/lib/auth";
import { toastError } from "@quieter/app/lib/error-toast";
import {
  getMailboxesQueryKey,
  mailboxesQueryOptions,
} from "@quieter/app/lib/mailboxes-query";
import { orpc } from "@quieter/app/lib/orpc";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectList,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  useAccountPreferences,
  useUpdateAccountPreferences,
} from "./account-date-time-provider";

export const DefaultMailboxSetting = () => {
  const userId = authClient.useSession().data?.user.id ?? "";
  const defaultView = useDefaultView(userId);
  const { data: preferences } = useAccountPreferences(Boolean(userId));
  const updatePreferences = useUpdateAccountPreferences("important-mail");
  const importantMailEnabled = preferences?.importantMailEnabled ?? true;
  const defaultViewOptions = importantMailEnabled
    ? DEFAULT_VIEW_OPTIONS
    : DEFAULT_VIEW_OPTIONS.filter((option) => option.value !== "important");
  const queryClient = useQueryClient();
  const { data, error, isError, isPending, refetch } = useQuery(
    mailboxesQueryOptions()
  );
  const setDefaultMailboxMutation = useMutation({
    ...orpc.mail.setDefaultMailbox.mutationOptions(),
    onError: (mutationError) => {
      toastError(mutationError, { boundary: "default-mailbox-setting" });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: getMailboxesQueryKey(),
      });
    },
  });
  const items = [
    { label: "All inboxes", value: "all-inboxes" },
    ...(data?.groups ?? []).flatMap((group) =>
      group.mailboxes
        .filter((mailbox) => mailbox.provider !== "api")
        .map((mailbox) => ({
          label: mailbox.displayName?.trim()
            ? `${mailbox.displayName} (${mailbox.emailAddress})`
            : mailbox.emailAddress,
          value: mailbox.id,
        }))
    ),
  ];

  return (
    <SettingsSection title="Mail">
      {isError ? (
        <SettingsErrorState
          message={error.message}
          onRetry={() => {
            void refetch();
          }}
        />
      ) : (
        <SettingsRows>
          <SettingsRow
            action={
              <Select
                disabled={!userId}
                items={defaultViewOptions}
                onValueChange={(value) => {
                  const option = defaultViewOptions.find(
                    (item) => item.value === value
                  );
                  if (option) {
                    setDefaultView(userId, option.value);
                  }
                }}
                value={
                  !importantMailEnabled && defaultView === "important"
                    ? "inbox"
                    : defaultView
                }
              >
                <SelectTrigger
                  aria-label="Default view"
                  className="w-36 @md:w-60"
                  size="sm"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="end">
                  <SelectList>
                    {defaultViewOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectList>
                </SelectContent>
              </Select>
            }
            anchor="default-view"
            title="Default view"
          >
            Choose what opens when you start Quieter on this device.
          </SettingsRow>
          <SettingsRow
            action={
              <Select
                disabled={isPending || setDefaultMailboxMutation.isPending}
                items={items}
                onValueChange={(value) => {
                  if (value === null) {
                    return;
                  }
                  setDefaultMailboxMutation.mutate({
                    mailboxId: value === "all-inboxes" ? null : value,
                  });
                }}
                value={data?.defaultMailboxId ?? "all-inboxes"}
              >
                <SelectTrigger
                  aria-label="Default mailbox"
                  className="w-36 @md:w-60"
                  pending={isPending || setDefaultMailboxMutation.isPending}
                  size="sm"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="end">
                  <SelectList>
                    {items.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        <span className="block max-w-72 truncate">
                          {item.label}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectList>
                </SelectContent>
              </Select>
            }
            anchor="default-mailbox"
            title="Default mailbox"
          >
            Choose which mailbox to use when opening mail.
          </SettingsRow>
          <SettingsRow
            action={
              <Switch
                aria-label="Important mail"
                checked={importantMailEnabled}
                disabled={preferences === undefined}
                onCheckedChange={(enabled) => {
                  updatePreferences.mutate({ importantMailEnabled: enabled });
                }}
                pending={updatePreferences.isPending}
                size="sm"
              >
                <SwitchThumb />
              </Switch>
            }
            anchor="important-mail"
            title="Important mail"
          >
            Show the Important view and let AI identify important messages in
            mailboxes you own and shared mailboxes you pay for.
          </SettingsRow>
        </SettingsRows>
      )}
    </SettingsSection>
  );
};
