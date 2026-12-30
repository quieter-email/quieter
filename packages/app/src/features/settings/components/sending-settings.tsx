"use client";

import { Switch, SwitchThumb } from "@quieter/ui/switch";

import {
  useAccountPreferences,
  useUpdateAccountPreferences,
} from "./account-date-time-provider";
import {
  SettingsErrorState,
  SettingsRow,
  SettingsRowError,
  SettingsRows,
  SettingsSection,
} from "./settings-layout";

export const UndoSendSetting = () => {
  const { data, isError, refetch } = useAccountPreferences();
  const mutation = useUpdateAccountPreferences("sending-settings");
  if (isError && data === undefined) {
    return <SettingsRowError title="Undo Send" onRetry={refetch} />;
  }
  return (
    <SettingsRow
      action={
        <Switch
          aria-label="Undo Send"
          checked={data?.undoSendEnabled ?? true}
          className="shrink-0"
          disabled={data === undefined}
          onCheckedChange={(undoSendEnabled) => {
            mutation.mutate({ undoSendEnabled });
          }}
          size="sm"
        >
          <SwitchThumb />
        </Switch>
      }
      anchor="undo-send"
      title="Undo Send"
    >
      Hold each message for 5 seconds after you send it, so you can undo it.
      When off, messages send immediately and cannot be undone. Scheduled
      messages are not affected.
    </SettingsRow>
  );
};

export const SendingSettings = () => {
  const { data, isError, error, refetch } = useAccountPreferences();

  return (
    <SettingsSection title="Sending">
      {isError && data === undefined ? (
        <SettingsErrorState
          message={error.message}
          onRetry={() => {
            void refetch();
          }}
        />
      ) : (
        <SettingsRows>
          <UndoSendSetting />
        </SettingsRows>
      )}
    </SettingsSection>
  );
};
