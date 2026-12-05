"use client";

import { MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import { PersonalizationMemories } from "@quieter/app/features/settings/components/personalization-memories";
import {
  SettingsErrorState,
  SettingsRow,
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

const learningStatusText = {
  completed: "Recent mail review complete.",
  failed: "Could not finish reviewing recent mail.",
  not_started: "Recent mail review hasn’t started.",
  pending: "Recent mail is queued for review.",
  processing: "Reviewing recent mail.",
} satisfies Record<
  RouterOutputs["ai"]["settings"]["memory"]["learning"][number]["status"],
  string
>;

export const AiSettingsPanel = () => {
  const queryClient = useQueryClient();
  const [resetOpen, setResetOpen] = useState(false);
  const settingsQuery = orpc.ai.settings.queryOptions({
    staleTime: AI_SETTINGS_STALE_TIME,
  });
  const settings = useQuery(settingsQuery);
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
    return <SettingsPanelLoading label="Loading memories" />;
  }
  if (settings.isError) {
    return (
      <SettingsErrorState
        message="Could not load memories."
        onRetry={() => {
          void retrySettings();
        }}
      />
    );
  }

  return (
    <SettingsSection>
      <SettingsRow
        title="Learn automatically"
        action={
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
        }
      >
        Learn from eligible mail and chat to personalize future answers. Turning
        this off keeps memories you already saved.
      </SettingsRow>
      {settings.data.memory.enabled
        ? settings.data.memory.learning.map((item) => {
            const failed = item.status === "failed";
            let status = learningStatusText[item.status];
            if (item.needsBalance) {
              status = "Waiting for available AI credits.";
            } else if (!failed && item.failedCount > 0) {
              status = `${status} Some observations will be retried.`;
            } else if (!failed && item.pendingCount > 0) {
              status = `${status} New observations are still being processed.`;
            }
            return (
              <SettingsRow
                key={item.mailboxId}
                title={item.emailAddress}
                action={
                  failed && !item.needsBalance ? (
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
                  ) : null
                }
              >
                {status}
              </SettingsRow>
            );
          })
        : null}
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
