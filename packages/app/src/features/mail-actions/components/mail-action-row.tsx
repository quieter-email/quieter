"use client";

import {
  Alert02Icon,
  Delete02Icon,
  Edit02Icon,
  FlashIcon,
  Loading03Icon,
  MoreHorizontalIcon,
  PauseIcon,
  PencilEdit02Icon,
  PlayIcon,
  ShieldKeyIcon,
  TextAlignLeftIcon,
} from "@hugeicons/core-free-icons";
import { AutomationRow } from "@quieter/app/features/mail-actions/components/automation-group";
import {
  describeEffect,
  describeTrigger,
  getActionBlock,
  getActionGate,
} from "@quieter/app/features/mail-actions/domain/action-capabilities";
import type {
  MailAction,
  MailActionList,
} from "@quieter/app/features/mail-actions/domain/action-capabilities";
import { describeActionRestrictions } from "@quieter/app/features/mail-actions/domain/action-restrictions";
import { applyMailboxSearchPatch } from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import { toastError } from "@quieter/app/lib/error-toast";
import { getThreadWithDetailsOptions } from "@quieter/app/lib/mail/thread-query";
import { orpc } from "@quieter/app/lib/orpc";
import { mailboxSearchSchema } from "@quieter/app/route-search";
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
import { Pill } from "@quieter/ui/pill";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { Text } from "@quieter/ui/text";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { ActionNotice } from "./action-notice";

export const actionModeIcons = {
  automate: FlashIcon,
  draft: PencilEdit02Icon,
  reviewed: ShieldKeyIcon,
  summarize: TextAlignLeftIcon,
} satisfies Record<MailAction["mode"], typeof FlashIcon>;

const modeLabels = {
  automate: "Acts without asking",
  draft: "Saves reply drafts",
  reviewed: "Reviewed action",
  summarize: "Summarizes mail",
} satisfies Record<MailAction["mode"], string>;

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

const DeleteActionDialog = ({
  action,
  label,
  mailboxId,
  onOpenChange,
  version,
}: {
  action: MailAction;
  label: string;
  mailboxId: string;
  onOpenChange: (open: boolean) => void;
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
    <AlertDialog onOpenChange={onOpenChange} open>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete AI action?</AlertDialogTitle>
          <AlertDialogDescription>
            “{label}” stops running. Drafts and results it already created stay
            in your mailbox. A run already in progress may still finish.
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
              remove.mutate({ actionId: action.id, mailboxId, version });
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

/** Turning on an action that acts without asking states what it may do. */
const EnableActionDialog = ({
  action,
  changed,
  label,
  list,
  onConfirm,
  onOpenChange,
}: {
  action: MailAction;
  changed: boolean;
  label: string;
  list: MailActionList;
  onConfirm: () => void;
  onOpenChange: (open: boolean) => void;
}) => (
  <AlertDialog onOpenChange={onOpenChange} open>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>Turn on “{label}”?</AlertDialogTitle>
        <AlertDialogDescription>
          {describeEffect("automate", list)} Its permissions are checked again
          before it turns on. Each run uses your team’s AI balance.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <Text size="sm" tone="muted">
        {describeActionRestrictions(action.restrictions)}
      </Text>
      <Text size="sm" className="wrap-anywhere">
        {action.instruction}
      </Text>
      <ActionNotice
        message={
          changed
            ? "This action changed. Cancel and check the latest version before turning it on."
            : null
        }
      />
      <AlertDialogFooter>
        <AlertDialogCloseButton>Cancel</AlertDialogCloseButton>
        <Button disabled={changed} onClick={onConfirm} type="button">
          Turn on
        </Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
);

const QuietEffect = ({ children }: { children: string }) => (
  <Text as="span" className="shrink-0" size="caption" tone="muted">
    {children}
  </Text>
);

const MailActionEffect = ({
  action,
  label,
  list,
  mailboxId,
}: {
  action: MailAction;
  label: string;
  list: MailActionList;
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
  const openConversation = async (threadId: string, known: string | null) => {
    try {
      let messageId = known;
      if (messageId === null) {
        const thread = await queryClient.query(
          getThreadWithDetailsOptions(mailboxId, threadId)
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
            threadId,
            view: "inbox",
            workspace: null,
          }),
        to: "/",
      });
    } catch (error) {
      toastError(error, { boundary: "mail-action-conversation" });
    }
  };

  if (status?.status === "needs_attention") {
    return (
      <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5 @2xl:justify-end">
        <Pill size="xs" title={status.errorMessage ?? undefined} tone="orange">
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
            void openConversation(status.threadId, status.messageId);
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
  if (action.kind === "reviewed" && action.hasDraft) {
    return (
      <Pill size="xs" tone="orange">
        Review needed
      </Pill>
    );
  }
  if (!action.enabled) {
    return <QuietEffect>Paused</QuietEffect>;
  }
  const gate = getActionGate(list);
  if (gate) {
    return (
      <QuietEffect>
        {gate.kind === "balance" ? "Out of balance" : "Unavailable"}
      </QuietEffect>
    );
  }
  if (getActionBlock(action, list)) {
    return <QuietEffect>Unavailable here</QuietEffect>;
  }
  if (
    action.trigger.kind === "scheduled" ||
    action.trigger.kind === "future_event"
  ) {
    return <QuietEffect>Can’t run yet</QuietEffect>;
  }
  if (status?.status === "queued" || status?.status === "running") {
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
  if (status === null || status.status === "skipped") {
    return (
      <QuietEffect>
        {action.trigger.kind === "manual"
          ? "Run it from a conversation"
          : "Waiting for new mail"}
      </QuietEffect>
    );
  }
  const ran = formatRunTime(status.createdAt);
  return (
    <Button
      aria-label={`Ran ${ran}. View the latest conversation`}
      onClick={() => {
        void openConversation(status.threadId, status.messageId);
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
  list,
  mailboxId,
  onEdit,
  onReview,
}: {
  action: MailAction;
  list: MailActionList;
  mailboxId: string;
  onEdit: () => void;
  onReview: () => void;
}) => {
  const [dialog, setDialog] = useState<
    | { kind: "delete"; version: MailAction["version"] }
    | { kind: "enable"; version: MailAction["version"] }
    | null
  >(null);
  const queryClient = useQueryClient();
  const listUpdate = useMailActionListUpdate(mailboxId);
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
          : listUpdate.setEnabled(action, input.enabled);
    },
    onSettled: async () => {
      rollbackToggle.current = null;
      if (action.kind === "reviewed") {
        queryClient.removeQueries({
          queryKey: orpc.mailAgent.get.queryKey({ input: { mailboxId } }),
          type: "inactive",
        });
      }
      await listUpdate.invalidate();
    },
  });
  const label = action.title ?? action.instruction;
  const isReviewed = action.kind === "reviewed";
  const { canManage } = list;
  const cannotEnable =
    getActionGate(list) !== null ||
    (!isReviewed && getActionBlock(action, list) !== null);
  const toggleDisabled =
    !canManage || toggle.isPending || (!action.enabled && cannotEnable);
  const setEnabled = (enabled: boolean) => {
    if (enabled && isReviewed) {
      // Turning a reviewed action on activates its exact reviewed revision.
      onReview();
      return;
    }
    if (enabled && action.mode === "automate") {
      setDialog({ kind: "enable", version: action.version });
      return;
    }
    toggle.mutate({
      actionId: action.id,
      enabled,
      mailboxId,
      version: action.version,
    });
  };
  const edit = isReviewed ? onReview : onEdit;
  let editLabel = "Edit";
  if (isReviewed) {
    editLabel = action.hasDraft ? "Open review" : "Edit and review";
  }

  return (
    <>
      <AutomationRow
        alignEffect="end"
        condition={
          action.trigger.kind === "mail_received"
            ? describeActionRestrictions(action.restrictions)
            : describeTrigger(action.trigger)
        }
        controls={
          <>
            <Switch
              aria-label={`${action.enabled ? "Pause" : "Turn on"} ${label}`}
              checked={action.enabled}
              disabled={toggleDisabled}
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
                      <Button size="icon-sm" type="button" variant="ghost" />
                    }
                  >
                    <Icon aria-hidden icon={MoreHorizontalIcon} />
                  </DropdownMenuTrigger>
                </IconButtonTooltip>
                <DropdownMenuContent align="end" size="compact">
                  <DropdownMenuItem
                    disabled={toggle.isPending}
                    onSelect={() => {
                      edit();
                    }}
                  >
                    <Icon aria-hidden icon={Edit02Icon} />
                    {editLabel}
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
                    {action.enabled ? "Pause" : "Turn on"}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    disabled={toggle.isPending}
                    onSelect={() => {
                      setDialog({ kind: "delete", version: action.version });
                    }}
                    tone="destructive"
                  >
                    <Icon aria-hidden icon={Delete02Icon} />
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </>
        }
        effect={
          <MailActionEffect
            action={action}
            label={label}
            list={list}
            mailboxId={mailboxId}
          />
        }
        leading={
          <>
            <Icon
              aria-hidden
              icon={actionModeIcons[action.mode]}
              tone="muted"
            />
            <span className="sr-only">{modeLabels[action.mode]}</span>
          </>
        }
        name={label}
        onEdit={canManage ? edit : undefined}
      />
      {dialog?.kind === "delete" ? (
        <DeleteActionDialog
          action={action}
          label={label}
          mailboxId={mailboxId}
          onOpenChange={(open) => {
            if (!open) {
              setDialog(null);
            }
          }}
          version={dialog.version}
        />
      ) : null}
      {dialog?.kind === "enable" ? (
        <EnableActionDialog
          action={action}
          changed={dialog.version !== action.version || toggleDisabled}
          label={label}
          list={list}
          onConfirm={() => {
            setDialog(null);
            toggle.mutate({
              actionId: action.id,
              enabled: true,
              mailboxId,
              version: dialog.version,
            });
          }}
          onOpenChange={(open) => {
            if (!open) {
              setDialog(null);
            }
          }}
        />
      ) : null}
    </>
  );
};
