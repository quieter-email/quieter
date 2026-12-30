"use client";

import {
  SettingsRowError,
  SettingsRowText,
} from "@quieter/app/features/settings/components/settings-layout";
import { AI_SETTINGS_STALE_TIME } from "@quieter/app/features/settings/components/settings-prefetch";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import { persistQueryByKey } from "@quieter/app/lib/query-persister";
import type { RouterOutputs } from "@quieter/orpc";
import { cn } from "@quieter/ui/cn";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export const aiSettingsQueryOptions = () =>
  orpc.ai.settings.queryOptions({ staleTime: AI_SETTINGS_STALE_TIME });

export const SafetyRetentionSetting = ({
  className,
}: {
  className?: string;
}) => {
  const queryClient = useQueryClient();
  const settingsQuery = aiSettingsQueryOptions();
  const { data, isError, refetch } = useQuery(settingsQuery);
  const updatePrivacy = useMutation(
    orpc.ai.updatePrivacy.mutationOptions({
      onError(error) {
        toastError(error, { boundary: "ai-settings" });
      },
      async onSettled() {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: settingsQuery.queryKey }),
          queryClient.resetQueries({ queryKey: orpc.chat.defaults.key() }),
        ]);
      },
      onSuccess({ strictAiPrivacy }) {
        queryClient.setQueryData<RouterOutputs["ai"]["settings"]>(
          settingsQuery.queryKey,
          (current) => current && { ...current, strictAiPrivacy }
        );
      },
    })
  );
  if (isError && data === undefined) {
    return (
      <SettingsRowError title="Allow safety retention" onRetry={refetch} />
    );
  }
  return (
    <div className={cn("flex items-center gap-4", className)}>
      <SettingsRowText className="flex-1" title="Allow safety retention">
        AI providers may keep inputs and replies only to prevent abuse. They
        never use them for training. Turn this off to require zero data
        retention. Some models and features will be unavailable.
      </SettingsRowText>
      <Switch
        aria-label="Allow safety retention"
        checked={data !== undefined && !data.strictAiPrivacy}
        disabled={data === undefined}
        onCheckedChange={(allowed) => {
          updatePrivacy.mutate({ strictAiPrivacy: !allowed });
        }}
        pending={updatePrivacy.isPending}
        size="sm"
      >
        <SwitchThumb />
      </Switch>
    </div>
  );
};

export const AutomaticLearningSetting = ({
  className,
}: {
  className?: string;
}) => {
  const queryClient = useQueryClient();
  const settingsQuery = aiSettingsQueryOptions();
  const { data, isError, refetch } = useQuery(settingsQuery);
  const update = useMutation(
    orpc.ai.updatePersonalization.mutationOptions({
      onError(error) {
        toastError(error, { boundary: "ai-settings" });
        void queryClient.invalidateQueries({
          queryKey: settingsQuery.queryKey,
        });
      },
      async onSuccess(memory) {
        queryClient.setQueryData<RouterOutputs["ai"]["settings"]>(
          settingsQuery.queryKey,
          (current) =>
            current
              ? { ...current, memory: { ...current.memory, ...memory } }
              : current
        );
        await persistQueryByKey(settingsQuery.queryKey, queryClient);
        await queryClient.invalidateQueries({
          queryKey: settingsQuery.queryKey,
        });
      },
    })
  );
  if (isError && data === undefined) {
    return <SettingsRowError title="Learn automatically" onRetry={refetch} />;
  }
  return (
    <div className={cn("flex items-center gap-4", className)}>
      <SettingsRowText className="flex-1" title="Learn automatically">
        Learn from eligible mail and chat to personalize future answers. Turning
        this off keeps memories you already saved.
      </SettingsRowText>
      <Switch
        aria-label="Learn automatically"
        checked={data?.memory.enabled ?? false}
        disabled={data === undefined || update.isPending}
        onCheckedChange={(enabled) => {
          if (data !== undefined) {
            update.mutate({ enabled, revision: data.memory.revision });
          }
        }}
        size="sm"
      >
        <SwitchThumb />
      </Switch>
    </div>
  );
};
