import { mailFeatures, appName } from "@quieter/app/env";
import { useWorkspacePreference } from "@quieter/app/features/console/domain/workspace-preference";
import {
  SettingsErrorState,
  SettingsRow,
  SettingsRowError,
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
import { getBlockingQueryError } from "@quieter/app/lib/orpc-errors";
import { resolveWorkspace } from "@quieter/app/route-search";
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

const useSettingsUserId = () => authClient.useSession().data?.user.id ?? "";

export const StartupWorkspaceSetting = () => {
  const workspace = useWorkspacePreference(useSettingsUserId());
  const { data, isPending } = useQuery(mailboxesQueryOptions());
  const resolvingWorkspace =
    workspace.isPending || (!workspace.home && isPending);
  if (workspace.error) {
    return (
      <SettingsRowError
        title="Open on startup"
        onRetry={async () => await workspace.refetch()}
      />
    );
  }
  return (
    <SettingsRow
      anchor="workspace"
      title="Open on startup"
      action={
        <Select
          disabled={resolvingWorkspace || workspace.isSaving}
          items={{ console: "Console", mail: "Mail" }}
          value={
            resolvingWorkspace
              ? null
              : resolveWorkspace({
                  groups: data?.groups,
                  preference: workspace.home,
                })
          }
          onValueChange={(value) => {
            if (value === "mail" || value === "console") {
              workspace.setHome(value);
            }
          }}
        >
          <SelectTrigger
            aria-label="Open on startup"
            size="sm"
            className="w-36 @md:w-60"
          >
            <SelectValue placeholder="Loading…" />
          </SelectTrigger>
          <SelectContent align="end">
            <SelectList>
              <SelectItem value="mail">Mail</SelectItem>
              <SelectItem value="console">Console</SelectItem>
            </SelectList>
          </SelectContent>
        </Select>
      }
    >
      Choose which workspace opens when you start {appName}.
    </SettingsRow>
  );
};

export const WorkspaceShortcutSetting = () => {
  const workspace = useWorkspacePreference(useSettingsUserId());
  if (workspace.error) {
    return (
      <SettingsRowError
        title="Workspace shortcut"
        onRetry={async () => await workspace.refetch()}
      />
    );
  }
  return (
    <SettingsRow
      anchor="workspace-shortcut"
      title="Workspace shortcut"
      action={
        <Switch
          aria-label="Workspace shortcut"
          disabled={workspace.isPending || workspace.isSaving}
          checked={workspace.showShortcut}
          onCheckedChange={(checked) => {
            workspace.setShowShortcut(checked);
          }}
        >
          <SwitchThumb />
        </Switch>
      }
    >
      Show a shortcut to the other workspace above Settings.
    </SettingsRow>
  );
};

export const DefaultViewSetting = () => {
  const userId = useSettingsUserId();
  const defaultView = useDefaultView(userId);
  return (
    <SettingsRow
      action={
        <Select
          disabled={!userId}
          items={DEFAULT_VIEW_OPTIONS}
          onValueChange={(value) => {
            const option = DEFAULT_VIEW_OPTIONS.find(
              (item) => item.value === value
            );
            if (option) {
              setDefaultView(userId, option.value);
            }
          }}
          value={defaultView}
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
              {DEFAULT_VIEW_OPTIONS.map((option) => (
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
      Choose what opens in Mail on this device.
    </SettingsRow>
  );
};

export const DefaultMailboxSetting = () => {
  const queryClient = useQueryClient();
  const mailboxes = useQuery(mailboxesQueryOptions());
  const { data, isPending, refetch } = mailboxes;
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
  if (getBlockingQueryError(mailboxes)) {
    return <SettingsRowError title="Default mailbox" onRetry={refetch} />;
  }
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
                  <span className="block max-w-72 truncate">{item.label}</span>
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
  );
};

export const DefaultMailboxSections = () => {
  const workspace = useWorkspacePreference(useSettingsUserId());
  const mailboxes = useQuery(mailboxesQueryOptions());
  const mailboxesError = getBlockingQueryError(mailboxes);
  return (
    <>
      {mailFeatures.managed && (
        <SettingsSection title="Workspace">
          {workspace.error || (!workspace.home && mailboxesError) ? (
            <SettingsErrorState
              message="Could not load workspace preferences."
              onRetry={() => {
                void workspace.refetch();
                if (mailboxesError) {
                  void mailboxes.refetch();
                }
              }}
            />
          ) : (
            <SettingsRows>
              <StartupWorkspaceSetting />
              <WorkspaceShortcutSetting />
            </SettingsRows>
          )}
        </SettingsSection>
      )}
      <SettingsSection title="Mail">
        {mailboxesError ? (
          <SettingsErrorState
            message="Could not load mailboxes."
            onRetry={() => {
              void mailboxes.refetch();
            }}
          />
        ) : (
          <SettingsRows>
            <DefaultViewSetting />
            <DefaultMailboxSetting />
          </SettingsRows>
        )}
      </SettingsSection>
    </>
  );
};
