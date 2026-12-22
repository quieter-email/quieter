"use client";

import { MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import { PersonalizationMemories } from "@quieter/app/features/settings/components/personalization-memories";
import {
  SettingsErrorState,
  SettingsRowText,
  SettingsSection,
} from "@quieter/app/features/settings/components/settings-layout";
import { SettingsPanelLoading } from "@quieter/app/features/settings/components/settings-loading-page";
import { AI_SETTINGS_STALE_TIME } from "@quieter/app/features/settings/components/settings-prefetch";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc, rpc } from "@quieter/app/lib/orpc";
import { persistQueryByKey } from "@quieter/app/lib/query-persister";
import type { RouterOutputs } from "@quieter/orpc";
import {
  AlertDialog,
  AlertDialogCloseButton,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@quieter/ui/alert-dialog";
import { Button } from "@quieter/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@quieter/ui/dropdown-menu";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { toast } from "@quieter/ui/toast";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

export const AiSettingsPanel = () => {
  const queryClient = useQueryClient();
  const [resetOpen, setResetOpen] = useState(false);
  const settingsQuery = orpc.ai.settings.queryOptions({
    staleTime: AI_SETTINGS_STALE_TIME,
  });
  const settings = useQuery(settingsQuery);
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
  const reset = useMutation(
    orpc.ai.resetPersonalization.mutationOptions({
      onError(error) {
        toastError(error, { boundary: "ai-settings" });
      },
      async onSuccess() {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.ai.memories.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.ai.settings.key() }),
        ]);
        setResetOpen(false);
        toast.success("Memories deleted.");
      },
    })
  );
  const retryLearning = useMutation(
    orpc.ai.learnFromMail.mutationOptions({
      onError(error) {
        toastError(error, { boundary: "ai-learning" });
      },
      async onSuccess() {
        await queryClient.invalidateQueries({
          queryKey: settingsQuery.queryKey,
        });
      },
    })
  );
  const exportMemory = useMutation({
    mutationFn: async () => await rpc.ai.exportMemory(),
    onError(error) {
      toastError(error, { boundary: "ai-memory-export" });
    },
    onSuccess(data) {
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })
      );
      const download = document.createElement("a");
      download.href = url;
      download.download = "quieter-memories.json";
      download.click();
      window.setTimeout(() => {
        URL.revokeObjectURL(url);
      }, 1000);
    },
  });
  const retrySettings = async () => {
    const result = await settings.refetch();
    if (result.error) {
      toastError(result.error, { boundary: "ai-settings" });
    }
  };

  if (settings.isPending) {
    return <SettingsPanelLoading label="Loading AI settings" />;
  }
  if (settings.isError) {
    return (
      <SettingsErrorState
        message="Could not load AI settings."
        onRetry={() => {
          void retrySettings();
        }}
      />
    );
  }

  const { memory } = settings.data;
  const blockedLearning = memory.enabled
    ? memory.learning.filter(
        (item) => item.status === "failed" || item.needsBalance
      )
    : [];

  return (
    <SettingsSection>
      <div className="w-full max-w-xl space-y-4">
        <div className="flex items-center gap-4">
          <SettingsRowText className="flex-1" title="Allow safety retention">
            AI providers may keep inputs and replies only to prevent abuse. They
            never use them for training. Turn this off to require zero data
            retention. Some models and features will be unavailable.
          </SettingsRowText>
          <Switch
            aria-label="Allow safety retention"
            checked={!settings.data.strictAiPrivacy}
            onCheckedChange={(allowed) => {
              updatePrivacy.mutate({ strictAiPrivacy: !allowed });
            }}
            pending={updatePrivacy.isPending}
            size="sm"
          >
            <SwitchThumb />
          </Switch>
        </div>
        <div className="flex items-center gap-4">
          <SettingsRowText className="flex-1" title="Learn automatically">
            Learn from eligible mail and chat to personalize future answers.
            Turning this off keeps memories you already saved.
          </SettingsRowText>
          <Switch
            aria-label="Learn automatically"
            checked={settings.data.memory.enabled}
            disabled={update.isPending}
            onCheckedChange={(enabled) => {
              update.mutate({
                enabled,
                revision: settings.data.memory.revision,
              });
            }}
            size="sm"
          >
            <SwitchThumb />
          </Switch>
        </div>
        {blockedLearning.map((item) => (
          <div className="flex items-center gap-4" key={item.mailboxId}>
            <SettingsRowText className="flex-1" title={item.emailAddress}>
              {item.needsBalance
                ? "Waiting for available AI credits."
                : "Could not finish reviewing recent mail."}
            </SettingsRowText>
            {item.needsBalance ? null : (
              <Button
                disabled={retryLearning.isPending}
                onClick={() => {
                  retryLearning.mutate({ mailboxId: item.mailboxId });
                }}
                size="sm"
                variant="secondary"
              >
                Try again
              </Button>
            )}
          </div>
        ))}
        <PersonalizationMemories
          actions={
            <DropdownMenu>
              <IconButtonTooltip label="Memory settings">
                <DropdownMenuTrigger
                  aria-label="Memory settings"
                  render={<Button size="icon" variant="ghost" />}
                >
                  <Icon aria-hidden icon={MoreHorizontalIcon} />
                </DropdownMenuTrigger>
              </IconButtonTooltip>
              <DropdownMenuContent align="end" size="compact">
                <DropdownMenuItem
                  disabled={exportMemory.isPending}
                  onSelect={() => {
                    exportMemory.mutate();
                  }}
                >
                  Export memories
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => {
                    setResetOpen(true);
                  }}
                  tone="destructive"
                >
                  Delete all memories
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          }
        />
      </div>
      <AlertDialog
        onOpenChange={(open) => {
          if (!reset.isPending) {
            setResetOpen(open);
          }
        }}
        open={resetOpen}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete all memories?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently deletes the memories saved so far.
              {settings.data.memory.enabled
                ? " Automatic learning stays on and can learn from future activity."
                : " Automatic learning is off."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCloseButton disabled={reset.isPending}>
              Cancel
            </AlertDialogCloseButton>
            <Button
              disabled={reset.isPending}
              onClick={() => {
                reset.mutate();
              }}
              pending={reset.isPending}
              pendingLabel="Deleting"
              variant="destructive"
            >
              Delete all
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  );
};
