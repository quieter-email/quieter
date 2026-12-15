"use client";

import {
  Alert02Icon,
  Delete02Icon,
  Edit02Icon,
  Loading03Icon,
  MoreHorizontalIcon,
  PauseIcon,
  PlayIcon,
} from "@hugeicons/core-free-icons";
import { ActionComposer } from "@quieter/app/features/mail-actions/components/action-composer";
import { ReviewedActionEditor } from "@quieter/app/features/mail-actions/components/reviewed-action-editor";
import { describeActionRestrictions } from "@quieter/app/features/mail-actions/domain/action-restrictions";
import { applyMailboxSearchPatch } from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import { toastError } from "@quieter/app/lib/error-toast";
import { getThreadWithDetailsOptions } from "@quieter/app/lib/mail/thread-query";
import { orpc } from "@quieter/app/lib/orpc";
import { mailboxSearchSchema } from "@quieter/app/route-search";
import type { RouterInputs, RouterOutputs } from "@quieter/orpc";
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
  Dialog,
  DialogBody,
  DialogCloseButton,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@quieter/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@quieter/ui/dropdown-menu";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Pill, PillButton } from "@quieter/ui/pill";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { Text } from "@quieter/ui/text";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { ActionNotice } from "./action-notice";

export type MailActionList = RouterOutputs["mailAgent"]["list"];
export type MailAction = MailActionList["actions"][number];

const relativeTime = new Intl.RelativeTimeFormat(undefined, {
  numeric: "auto",
});

const formatRunTime = (date: Date) => {
  const minutes = Math.round((date.getTime() - Date.now()) / 60_000);
  if (Math.abs(minutes) < 60) {
    return relativeTime.format(minutes, "minute");
  }
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) {
    return relativeTime.format(hours, "hour");
  }
  return relativeTime.format(Math.round(hours / 24), "day");
};

const useMailActionListUpdate = (mailboxId: string) => {
  const queryClient = useQueryClient();
  const listKey = orpc.mailAgent.list.queryKey({ input: { mailboxId } });
  return {
    invalidate: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: listKey }),
        queryClient.invalidateQueries({
          queryKey: orpc.mailAgent.threadResults.key({ input: { mailboxId } }),
        }),
      ]);
    },
    setEnabled: (target: MailAction, enabled: boolean) => {
      const write = (value: boolean) => {
        queryClient.setQueryData<MailActionList>(listKey, (current) =>
          current
            ? {
                ...current,
                actions: current.actions.map((action) =>
                  action.id === target.id && action.version === target.version
                    ? { ...action, enabled: value }
                    : action
                ),
              }
            : current
        );
      };
      write(enabled);
      return () => {
        write(target.enabled);
      };
    },
  };
};

const ReviewedActionDialog = ({
  mailboxId,
  onOpenChange,
  open,
}: {
  mailboxId: string;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) => (
  <Dialog onOpenChange={onOpenChange} open={open}>
    <DialogContent className="@container max-w-2xl">
      <DialogHeader>
        <DialogTitle>Reviewed action</DialogTitle>
        <DialogDescription>
          This action uses connected accounts or permissions that need review.
          Changes take effect after you review and activate them.
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="max-h-[70dvh] overflow-y-auto">
        <ReviewedActionEditor mailboxId={mailboxId} />
      </DialogBody>
      <DialogFooter>
        <DialogCloseButton variant="default">Done</DialogCloseButton>
      </DialogFooter>
    </DialogContent>
  </Dialog>
);

const DeleteActionDialog = ({
  action,
  label,
  mailboxId,
  onOpenChange,
  open,
  version,
}: {
  action: MailAction;
  label: string;
  mailboxId: string;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  version: MailAction["version"];
}) => {
  const { invalidate } = useMailActionListUpdate(mailboxId);

  const changed = version !== action.version;
  const remove = useMutation({
    ...orpc.mailAgent.deleteAction.mutationOptions(),
    onError: (error) => {
      toastError(error, { boundary: "mail-action-delete" });
    },
    onSettled: invalidate,
    onSuccess: () => {
      onOpenChange(false);
    },
  });
  return (
    <AlertDialog onOpenChange={onOpenChange} open={open}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete action?</AlertDialogTitle>
          <AlertDialogDescription>
            “{label}” stops running on new mail. Drafts and results it already
            created stay in your mailbox. A run already in progress may still
            finish.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ActionNotice
          message={
            changed
              ? "This action changed. Cancel and check the latest version before deleting it."
              : null
          }
        />
        <AlertDialogFooter>
          <AlertDialogCloseButton disabled={remove.isPending}>
            Cancel
          </AlertDialogCloseButton>
          <Button
            disabled={changed}
            onClick={() => {
              remove.mutate({
                actionId: action.id,
                mailboxId,
                version,
              });
            }}
            pending={remove.isPending}
            pendingLabel="Deleting…"
            type="button"
            variant="destructive"
          >
            Delete action
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

const MailActionStatus = ({
  action,
  label,
  mailboxId,
}: {
  action: MailAction;
  label: string;
  mailboxId: string;
}) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { invalidate } = useMailActionListUpdate(mailboxId);
  const retry = useMutation({
    ...orpc.mailAgent.retry.mutationOptions(),
    onError: (error) => {
      toastError(error, { boundary: "mail-action-retry" });
    },
    onSettled: invalidate,
  });
  const { status } = action;
  if (status === null || status.status === "skipped") {
    return action.enabled ? (
      <Text as="span" className="shrink-0" size="caption" tone="muted">
        Waiting for new mail
      </Text>
    ) : null;
  }
  const openConversation = async () => {
    try {
      let messageId = status.messageId ?? null;
      if (messageId === null) {
        const thread = await queryClient.query(
          getThreadWithDetailsOptions(mailboxId, status.threadId)
        );
        messageId =
          thread.messages.findLast((message) => !message.draftId)?.id ?? null;
      }
      if (messageId === null) {
        throw new Error("The conversation has no available messages.");
      }
      await navigate({
        search: (previous) =>
          applyMailboxSearchPatch(mailboxSearchSchema.parse(previous), {
            mailbox: "inbox",
            mailboxId,
            messageId,
            threadId: status.threadId,
            view: "inbox",
            workspace: null,
          }),
        to: "/",
      });
    } catch (error) {
      toastError(error, { boundary: "mail-action-conversation" });
    }
  };
  if (status.status === "queued" || status.status === "running") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1">
        <Icon
          aria-hidden
          animation="spin"
          icon={Loading03Icon}
          size={12}
          tone="muted"
        />
        <Text as="span" size="caption" tone="muted">
          Running
        </Text>
      </span>
    );
  }
  if (status.status === "needs_attention") {
    return (
      <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5 @md:shrink-0">
        <Pill size="xs" tone="orange">
          <Icon aria-hidden icon={Alert02Icon} size={12} />
          Needs attention
        </Pill>
        {status.canRetry ? (
          <Button
            aria-label={`Retry ${label}`}
            onClick={() => {
              retry.mutate({
                actionId: action.id,
                mailboxId,
                runId: status.id,
              });
            }}
            pending={retry.isPending}
            pendingLabel="Retrying…"
            size="xs"
            type="button"
            variant="secondary"
          >
            Retry
          </Button>
        ) : null}
        <Button
          onClick={() => {
            void openConversation();
          }}
          size="xs"
          type="button"
          variant="subtle-link"
        >
          View conversation
        </Button>
      </span>
    );
  }
  const ran = `Ran ${formatRunTime(status.createdAt)}`;
  return (
    <Button
      aria-label={`${ran}. View the latest conversation`}
      onClick={() => {
        void openConversation();
      }}
      size="text"
      title="View the latest conversation"
      type="button"
      variant="subtle-link"
    >
      {ran}
    </Button>
  );
};

export const MailActionRow = ({
  action,
  automationEnabled,
  canManage,
  mailboxId,
  onEdited,
}: {
  action: MailAction;
  automationEnabled: boolean;
  canManage: boolean;
  mailboxId: string;
  onEdited: () => void;
}) => {
  const [dialog, setDialog] = useState<
    { version: MailAction["version"] } | "reviewed" | null
  >(null);
  const [editing, setEditing] = useState<{
    base: MailAction;
    focus: "conditions" | "instruction";
  } | null>(null);
  const list = useMailActionListUpdate(mailboxId);
  const { invalidate } = list;
  const rollbackToggle = useRef<(() => void) | null>(null);
  const toggle = useMutation({
    ...orpc.mailAgent.update.mutationOptions(),
    onError: (error) => {
      rollbackToggle.current?.();
      toastError(error, { boundary: "mail-action-toggle" });
    },
    onMutate: (input) => {
      rollbackToggle.current =
        input.enabled === undefined
          ? null
          : list.setEnabled(action, input.enabled);
    },
    onSettled: async () => {
      rollbackToggle.current = null;
      await invalidate();
    },
  });
  const update = useMutation({
    ...orpc.mailAgent.update.mutationOptions(),
    onError: (error) => {
      toastError(error, { boundary: "mail-action-update" });
    },
    onSettled: invalidate,
  });
  const label = action.title ?? action.instruction;
  const isReviewed = action.kind === "reviewed";
  const summary = describeActionRestrictions(action.restrictions);
  const rowBusy = toggle.isPending || update.isPending;
  const toggleDisabled = rowBusy || (!action.enabled && !automationEnabled);
  const setEnabled = (enabled: boolean) => {
    if (enabled && isReviewed) {
      // Resuming re-activates the exact reviewed revision with its grants.
      setDialog("reviewed");
      return;
    }
    toggle.mutate({
      actionId: action.id,
      enabled,
      mailboxId,
      version: action.version,
    });
  };
  const openEditor = (focus: "conditions" | "instruction") => {
    if (isReviewed) {
      setDialog("reviewed");
    } else {
      setEditing({ base: action, focus });
    }
  };

  if (editing !== null) {
    const changed = editing.base.version !== action.version;
    return (
      // The editor shares the list's Section fill, so a quiet edge marks the
      // row being edited.
      <li className="rounded-section ring-1 ring-border">
        <ActionNotice
          message={
            changed && !update.isPending
              ? "This action changed in another window. Copy your edits, then cancel and reopen the action to see the latest version."
              : null
          }
        />
        <ActionComposer
          canDictate={canManage && automationEnabled}
          canSaveInstruction={automationEnabled || !editing.base.enabled}
          focus={editing.focus}
          initialInstruction={editing.base.instruction}
          initialRestrictions={editing.base.restrictions}
          mailboxId={mailboxId}
          mode="edit"
          onCancel={() => {
            setEditing(null);
          }}
          onSubmit={async ({ instruction, restrictions }) => {
            const input: RouterInputs["mailAgent"]["update"] = {
              actionId: action.id,
              mailboxId,
              restrictions,
              version: editing.base.version,
            };
            try {
              await update.mutateAsync(
                instruction === editing.base.instruction.trim()
                  ? input
                  : { ...input, instruction }
              );
            } catch {
              return false;
            }
            setEditing(null);
            onEdited();
            return false;
          }}
          pending={update.isPending}
          saveBlocked={changed || !canManage}
        />
      </li>
    );
  }

  return (
    <li
      aria-busy={action.titlePending || undefined}
      className="flex min-w-0 items-center gap-4 px-3.5 py-2.5"
    >
      <div className="@container min-w-0 flex-1 space-y-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <Text
            as="h3"
            tone={action.enabled ? "default" : "muted"}
            size="sm"
            title={label}
            truncate
            weight="normal"
          >
            {label}
          </Text>
          {isReviewed ? (
            <Pill className="shrink-0" size="xs" tone="neutral">
              Reviewed
            </Pill>
          ) : null}
        </div>
        {action.title === null ? null : (
          <Text
            as="p"
            size="sm"
            title={action.instruction}
            tone="muted"
            truncate
          >
            {action.instruction}
          </Text>
        )}
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 pt-1.5 @md:flex-nowrap">
          {canManage ? (
            <PillButton
              aria-label={`${label} runs on ${summary}. Change conditions`}
              // oxlint-disable-next-line shadcn/no-restyle -- Truncation is layout: a long condition summary must not widen the row.
              className="max-w-full min-w-0 shrink"
              onClick={() => {
                openEditor("conditions");
              }}
              size="xs"
              title={summary}
              tone="neutral"
            >
              <span className="truncate">{summary}</span>
            </PillButton>
          ) : (
            <Pill
              // oxlint-disable-next-line shadcn/no-restyle -- Truncation is layout: a long condition summary must not widen the row.
              className="max-w-full min-w-0 shrink"
              size="xs"
              title={summary}
              tone="neutral"
            >
              <span className="truncate">{summary}</span>
            </Pill>
          )}
          {(automationEnabled && action.enabled) ||
          action.status?.status === "needs_attention" ? (
            <MailActionStatus
              action={action}
              label={label}
              mailboxId={mailboxId}
            />
          ) : (
            <Text as="span" className="shrink-0" size="caption" tone="muted">
              {action.enabled ? "Automation disabled" : "Paused"}
            </Text>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Switch
          aria-label={`${action.enabled ? "Pause" : "Turn on"} ${label}`}
          checked={action.enabled}
          disabled={!canManage || toggleDisabled}
          onCheckedChange={setEnabled}
          size="sm"
        >
          <SwitchThumb />
        </Switch>
        {canManage ? (
          <DropdownMenu>
            <IconButtonTooltip label="More">
              <DropdownMenuTrigger
                aria-label={`More for ${label}`}
                render={
                  <Button
                    className="-me-1.75"
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                  />
                }
              >
                <Icon aria-hidden icon={MoreHorizontalIcon} />
              </DropdownMenuTrigger>
            </IconButtonTooltip>
            <DropdownMenuContent align="end" size="compact">
              <DropdownMenuItem
                disabled={rowBusy}
                onSelect={() => {
                  openEditor("instruction");
                }}
              >
                <Icon aria-hidden icon={Edit02Icon} />
                Edit
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={toggleDisabled}
                onSelect={() => {
                  setEnabled(!action.enabled);
                }}
              >
                <Icon
                  aria-hidden
                  icon={action.enabled ? PauseIcon : PlayIcon}
                />
                {action.enabled ? "Pause" : "Resume"}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={rowBusy}
                onSelect={() => {
                  setDialog({ version: action.version });
                }}
                tone="destructive"
              >
                <Icon aria-hidden icon={Delete02Icon} />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      {dialog === "reviewed" ? (
        <ReviewedActionDialog
          mailboxId={mailboxId}
          onOpenChange={(open) => {
            setDialog(open ? "reviewed" : null);
            if (!open) {
              void invalidate();
            }
          }}
          open
        />
      ) : null}
      {dialog !== null && dialog !== "reviewed" ? (
        <DeleteActionDialog
          action={action}
          label={label}
          mailboxId={mailboxId}
          onOpenChange={(open) => {
            setDialog(open ? dialog : null);
          }}
          open
          version={dialog.version}
        />
      ) : null}
    </li>
  );
};
