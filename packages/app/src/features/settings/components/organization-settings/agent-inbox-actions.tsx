"use client";

import { Loading03Icon, MoreVerticalIcon } from "@hugeicons/core-free-icons";
import {
  AGENT_INBOX_LIFETIMES,
  formatAgentDate,
  getAgentInboxesQueryKey,
  getAgentInboxStatus,
} from "@quieter/app/features/settings/components/organization-settings/agent-inboxes";
import type { AgentInbox } from "@quieter/app/features/settings/components/organization-settings/agent-inboxes";
import { toastError } from "@quieter/app/lib/error-toast";
import {
  getMailboxesQueryKey,
  mailboxesQueryOptions,
} from "@quieter/app/lib/mailboxes-query";
import { rpc } from "@quieter/app/lib/orpc";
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
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

export const AgentInboxActions = ({
  canExtend,
  inbox,
  now,
  organizationId,
}: {
  canExtend: boolean;
  inbox: AgentInbox;
  now: number;
  organizationId: string;
}) => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [confirmRetire, setConfirmRetire] = useState(false);
  const openMailbox = async () => {
    try {
      const manifest = await queryClient.query({
        ...mailboxesQueryOptions(),
        persister: undefined,
        staleTime: 0,
      });
      if (
        !manifest.groups.some((group) =>
          group.mailboxes.some((item) => item.id === inbox.mailboxId)
        )
      ) {
        toast.error("This mailbox is no longer available.");
        return;
      }
      await navigate({
        search: { mailbox: "inbox", mailboxId: inbox.mailboxId },
        to: "/",
      });
    } catch (error) {
      toastError(error, {
        boundary: "agent-inboxes",
        fallback: "Could not open the mailbox.",
      });
    }
  };
  const isActive = getAgentInboxStatus(inbox, now) === "active";
  const currentExpiry =
    inbox.expiresAt === null ? null : Date.parse(inbox.expiresAt);
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: getAgentInboxesQueryKey(organizationId),
      }),
      queryClient.invalidateQueries({ queryKey: getMailboxesQueryKey() }),
    ]);
  };
  const updateMutation = useMutation({
    mutationFn: async (expiresIn: string | null) =>
      await rpc.agentInboxes.update({
        expiresIn,
        mailboxId: inbox.mailboxId,
        organizationId,
      }),
    mutationKey: ["agent-inboxes", organizationId, inbox.mailboxId, "update"],
    onError: (error) => {
      toastError(error, {
        boundary: "agent-inboxes",
        fallback: "Could not change the expiry.",
      });
    },
    onSuccess: async (updated) => {
      toast.success(
        updated.expiresAt === null
          ? `${updated.emailAddress} is now permanent.`
          : `${updated.emailAddress} now expires ${formatAgentDate(updated.expiresAt, Date.now())}.`
      );
      await refresh();
    },
  });
  const retireMutation = useMutation({
    mutationFn: async () =>
      await rpc.agentInboxes.retire({
        mailboxId: inbox.mailboxId,
        organizationId,
      }),
    mutationKey: ["agent-inboxes", organizationId, inbox.mailboxId, "retire"],
    onError: (error) => {
      toastError(error, {
        boundary: "agent-inboxes",
        fallback: "Could not retire the inbox.",
      });
    },
    onSuccess: async () => {
      setConfirmRetire(false);
      toast.success(`Retired ${inbox.emailAddress}.`);
      await refresh();
    },
  });
  const isPending = updateMutation.isPending || retireMutation.isPending;
  const extensions =
    currentExpiry === null
      ? []
      : AGENT_INBOX_LIFETIMES.filter(
          (option) => now + option.milliseconds > currentExpiry
        );

  return (
    <>
      <DropdownMenu>
        <IconButtonTooltip label="Inbox actions">
          <DropdownMenuTrigger
            render={
              <Button
                aria-label={`Actions for ${inbox.emailAddress}`}
                disabled={isPending}
                size="icon-sm"
                variant="ghost"
              />
            }
          >
            <Icon
              aria-hidden
              animation={isPending ? "spin" : undefined}
              icon={isPending ? Loading03Icon : MoreVerticalIcon}
            />
          </DropdownMenuTrigger>
        </IconButtonTooltip>

        <DropdownMenuContent align="end">
          {inbox.issuedByYou && (
            <DropdownMenuItem
              onSelect={() => {
                void openMailbox();
              }}
              variant="subtle-link"
            >
              Open mailbox
            </DropdownMenuItem>
          )}
          {inbox.issuedByYou && isActive && canExtend && (
            <>
              {extensions.map((option) => (
                <DropdownMenuItem
                  key={option.duration}
                  onSelect={() => {
                    updateMutation.mutate(option.duration);
                  }}
                >
                  <span className="flex-1">Expire in {option.label}</span>
                  <span className="text-caption text-muted-fg">
                    {formatAgentDate(new Date(now + option.milliseconds), now)}
                  </span>
                </DropdownMenuItem>
              ))}
              {currentExpiry !== null && (
                <DropdownMenuItem
                  onSelect={() => {
                    updateMutation.mutate(null);
                  }}
                >
                  Keep permanently
                </DropdownMenuItem>
              )}
            </>
          )}
          {isActive && (
            <>
              {inbox.issuedByYou && <DropdownMenuSeparator />}
              <DropdownMenuItem
                onSelect={() => {
                  setConfirmRetire(true);
                }}
                tone="destructive"
              >
                Retire inbox
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog
        onOpenChange={(nextOpen, details) => {
          if (!nextOpen && retireMutation.isPending) {
            details.cancel();
            return;
          }
          setConfirmRetire(nextOpen);
        }}
        open={isActive && confirmRetire}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Retire {inbox.emailAddress}</AlertDialogTitle>
            <AlertDialogDescription>
              New mail stops arriving and the agent loses access. People with
              mailbox access can still read existing mail. This can’t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCloseButton disabled={retireMutation.isPending}>
              Cancel
            </AlertDialogCloseButton>
            <Button
              disabled={!isActive || retireMutation.isPending}
              onClick={() => {
                retireMutation.mutate();
              }}
              variant="destructive"
            >
              {retireMutation.isPending && (
                <Icon aria-hidden animation="spin" icon={Loading03Icon} />
              )}
              Retire inbox
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};
