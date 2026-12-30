"use client";

import { MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import { PersonalizationMemories } from "@quieter/app/features/settings/components/personalization-memories";
import {
  SettingsErrorState,
  SettingsRowText,
  SettingsSection,
} from "@quieter/app/features/settings/components/settings-layout";
import { SettingsPanelLoading } from "@quieter/app/features/settings/components/settings-loading-page";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc, rpc } from "@quieter/app/lib/orpc";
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
import { toast } from "@quieter/ui/toast";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import {
  aiSettingsQueryOptions,
  AutomaticLearningSetting,
  SafetyRetentionSetting,
} from "./ai-setting-rows";

export const AiSettingsPanel = () => {
  const queryClient = useQueryClient();
  const [resetOpen, setResetOpen] = useState(false);
  const settingsQuery = aiSettingsQueryOptions();
  const settings = useQuery(settingsQuery);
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
        <SafetyRetentionSetting />
        <AutomaticLearningSetting />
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
