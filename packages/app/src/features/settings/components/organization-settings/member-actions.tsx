"use client";

import { Loading03Icon, MoreVerticalIcon } from "@hugeicons/core-free-icons";
import { getAgentInboxesQueryKey } from "@quieter/app/features/settings/components/organization-settings/agent-inboxes";
import { organizationDivisionsQueryOptions } from "@quieter/app/features/settings/components/organization-settings/divisions-query";
import {
  formatRoleLabel,
  getFullOrganizationQueryKey,
  hasOrganizationRole,
  organizationRoleOptions,
} from "@quieter/app/features/settings/components/organization-settings/domain";
import type {
  OrganizationMember,
  OrganizationRoleOption,
} from "@quieter/app/features/settings/components/organization-settings/domain";
import { settingsSurfaceVariants } from "@quieter/app/features/settings/components/settings-layout";
import { authClient } from "@quieter/app/lib/auth";
import { toastError } from "@quieter/app/lib/error-toast";
import { getMailboxesQueryKey } from "@quieter/app/lib/mailboxes-query";
import { orpc } from "@quieter/app/lib/orpc";
import { getErrorMessage } from "@quieter/app/lib/orpc-errors";
import {
  AlertDialog,
  AlertDialogBody,
  AlertDialogCloseButton,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@quieter/ui/alert-dialog";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@quieter/ui/dropdown-menu";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Tooltip, TooltipContent, TooltipTrigger } from "@quieter/ui/tooltip";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { useTeamSettingsOrigin } from "./use-team-settings-origin";

export const MemberActions = ({
  activeMember,
  canRemoveMembers,
  canUpdateMemberRole,
  member,
  organizationId,
  ownerCount,
}: {
  activeMember: OrganizationMember | null;
  canRemoveMembers: boolean;
  canUpdateMemberRole: boolean;
  member: OrganizationMember;
  organizationId: string;
  ownerCount: number;
}) => {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [confirmDemotion, setConfirmDemotion] = useState(false);
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const from = useTeamSettingsOrigin();
  const mailboxes = useQuery({
    ...orpc.mail.listManagedMailboxAdministration.queryOptions({
      input: { organizationId },
    }),
    enabled: confirmRemoval,
    refetchOnMount: "always",
  });
  const divisions = useQuery({
    ...organizationDivisionsQueryOptions(organizationId),
    enabled: confirmRemoval,
  });
  const ownedMailboxes =
    mailboxes.data?.mailboxes.filter((record) =>
      record.departureOwnerUserIds.includes(member.userId)
    ) ?? [];
  const memberDivisions =
    divisions.data?.divisions.filter((division) =>
      division.members.some((membership) => membership.memberId === member.id)
    ) ?? [];
  const removeMemberMutation = useMutation({
    mutationFn: async () => {
      const response = await authClient.organization.removeMember({
        memberIdOrEmail: member.id,
        organizationId,
      });
      if (response.error) {
        throw new Error(response.error.message ?? "Could not remove member.");
      }
      return response;
    },
    mutationKey: ["auth", "organization", organizationId, "remove-member"],
    onSuccess: async () => {
      setConfirmRemoval(false);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: getFullOrganizationQueryKey(organizationId),
        }),
        queryClient.invalidateQueries({ queryKey: getMailboxesQueryKey() }),
        queryClient.invalidateQueries({
          queryKey: getAgentInboxesQueryKey(organizationId),
        }),
        queryClient.invalidateQueries({
          queryKey: organizationDivisionsQueryOptions(organizationId).queryKey,
        }),
      ]);
    },
  });
  const updateMemberRoleMutation = useMutation({
    mutationFn: async (role: OrganizationRoleOption) => {
      const response = await authClient.organization.updateMemberRole({
        memberId: member.id,
        organizationId,
        role,
      });
      if (response.error) {
        throw new Error(response.error.message ?? "Could not update role.");
      }
      return response;
    },
    mutationKey: ["auth", "organization", organizationId, "update-member-role"],
    onSuccess: async () => {
      setConfirmDemotion(false);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: getFullOrganizationQueryKey(organizationId),
        }),
        queryClient.invalidateQueries({
          queryKey: getAgentInboxesQueryKey(organizationId),
        }),
        queryClient.invalidateQueries({ queryKey: getMailboxesQueryKey() }),
      ]);
    },
  });
  const isActiveMember = member.userId === activeMember?.userId;
  const isPending =
    removeMemberMutation.isPending || updateMemberRoleMutation.isPending;
  const isOwner = hasOrganizationRole(activeMember?.role ?? "", "owner");
  const targetIsOwner = hasOrganizationRole(member.role, "owner");
  const targetIsManager =
    targetIsOwner || hasOrganizationRole(member.role, "admin");
  let targetReason: string | null = null;
  if (isActiveMember) {
    targetReason = "Unavailable for yourself";
  } else if (targetIsOwner && !isOwner) {
    targetReason = "Only owners can change another owner’s membership.";
  } else if (targetIsOwner && ownerCount <= 1) {
    targetReason = "The team must keep an owner.";
  }
  const removalReason =
    targetReason ?? (canRemoveMembers ? null : "No permission");
  const getRoleDisabledReason = (role: OrganizationRoleOption) => {
    if (hasOrganizationRole(member.role, role)) {
      return "Current role";
    }
    if (!isOwner && role === "owner") {
      return "Only owners can grant ownership.";
    }
    return targetReason ?? (canUpdateMemberRole ? null : "No permission");
  };

  const handleRemoveMember = async () => {
    setError(null);

    try {
      await removeMemberMutation.mutateAsync();
    } catch (mutationError) {
      setError(getErrorMessage(mutationError, "Could not remove member."));
    }
  };

  const handleUpdateRole = async (role: OrganizationRoleOption) => {
    setError(null);

    try {
      await updateMemberRoleMutation.mutateAsync(role);
    } catch (mutationError) {
      toastError(mutationError, {
        boundary: "member-role",
        fallback: "Could not update role.",
      });
    }
  };

  return (
    <div className="space-y-1">
      <div
        className={cn(
          settingsSurfaceVariants({ variant: "insetRow" }),
          "gap-3"
        )}
      >
        <div className="min-w-0 flex-1 text-left">
          <p className="truncate text-body font-medium text-fg">
            {member.user.name || member.user.email}
          </p>
          <p className="mt-0.5 truncate text-caption text-muted-fg">
            {member.user.email}
          </p>
        </div>

        <p className="shrink-0 text-body text-muted-fg">
          {formatRoleLabel(member.role)}
          {isActiveMember ? " / You" : ""}
        </p>

        <DropdownMenu>
          <IconButtonTooltip label="Member actions">
            <DropdownMenuTrigger
              render={
                <Button
                  aria-label={`Open actions for ${member.user.name || member.user.email}`}
                  disabled={isPending}
                  size="icon-sm"
                  variant="ghost"
                />
              }
              onClick={() => {
                setError(null);
              }}
            >
              {isPending ? (
                <Icon aria-hidden animation="spin" icon={Loading03Icon} />
              ) : (
                <Icon aria-hidden icon={MoreVerticalIcon} />
              )}
            </DropdownMenuTrigger>
          </IconButtonTooltip>

          <DropdownMenuContent align="end">
            {organizationRoleOptions.map((role) => {
              const disabledReason = getRoleDisabledReason(role);
              const isDisabled = disabledReason !== null;
              const item = (
                <DropdownMenuItem
                  closeOnSelect={!isDisabled}
                  disabled={isDisabled}
                  onSelect={() => {
                    if (isDisabled) {
                      return;
                    }
                    if (role === "member" && targetIsManager) {
                      setConfirmDemotion(true);
                    } else {
                      void handleUpdateRole(role);
                    }
                  }}
                >
                  Make {formatRoleLabel(role)}
                </DropdownMenuItem>
              );

              return isDisabled ? (
                <Tooltip key={role}>
                  <TooltipTrigger className="block" render={<div />}>
                    {item}
                  </TooltipTrigger>
                  <TooltipContent side="left">{disabledReason}</TooltipContent>
                </Tooltip>
              ) : (
                <div key={role}>{item}</div>
              );
            })}

            {removalReason === null ? (
              <DropdownMenuItem
                closeOnSelect
                onSelect={() => {
                  setConfirmRemoval(true);
                }}
                tone="destructive"
              >
                Remove
              </DropdownMenuItem>
            ) : (
              <Tooltip>
                <TooltipTrigger className="block" render={<div />}>
                  <DropdownMenuItem
                    closeOnSelect={false}
                    disabled
                    tone="destructive"
                  >
                    Remove
                  </DropdownMenuItem>
                </TooltipTrigger>
                <TooltipContent side="left">{removalReason}</TooltipContent>
              </Tooltip>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <AlertDialog open={confirmDemotion} onOpenChange={setConfirmDemotion}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Make {member.user.name || member.user.email} a member?
            </AlertDialogTitle>
            <AlertDialogDescription>
              They’ll lose admin access. Any agent keys they issued will be
              revoked and their agent inboxes retired. Restoring their role
              won’t reactivate them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCloseButton render={<Button variant="secondary" />}>
              Cancel
            </AlertDialogCloseButton>
            <Button
              disabled={isPending}
              variant="destructive"
              onClick={() => {
                void handleUpdateRole("member");
              }}
            >
              Make member
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmRemoval} onOpenChange={setConfirmRemoval}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Remove {member.user.name || member.user.email}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Their team access, direct inbox grants, and access through
              divisions will end. Connected Gmail stays with its owner.
              {targetIsManager &&
                " Any agent keys they issued will be revoked and their agent inboxes permanently retired."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogBody>
            {mailboxes.isFetching || divisions.isPending ? (
              <p>Loading inboxes and divisions…</p>
            ) : null}
            {mailboxes.isError || divisions.isError ? (
              <p role="alert">
                Could not load this member’s inboxes or divisions. Reopen this
                dialog to try again.
              </p>
            ) : null}
            {memberDivisions.length > 0 && (
              <p className="text-body text-muted-fg">
                Divisions they will leave include{" "}
                {memberDivisions.map((division) => division.name).join(", ")}.
              </p>
            )}
            {ownedMailboxes.length > 0 && (
              <div className="space-y-2">
                <p className="text-body text-muted-fg">
                  Give these mailboxes another owner before removing this
                  member.
                </p>
                {ownedMailboxes.map((record) => (
                  <Button
                    key={record.id}
                    size="sm"
                    variant="outline"
                    nativeButton={false}
                    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The render slot supplies an anchor.
                    role="link"
                    render={
                      <Link
                        search={{
                          from,
                          mailboxId: record.id,
                          organizationId,
                          tab: "mailboxes",
                        }}
                        to="/settings"
                      />
                    }
                  >
                    {record.emailAddress}
                  </Button>
                ))}
              </div>
            )}
            {error !== null && (
              <p className="text-body text-destructive" role="alert">
                {error}
              </p>
            )}
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCloseButton render={<Button variant="secondary" />}>
              Cancel
            </AlertDialogCloseButton>
            <Button
              disabled={
                mailboxes.isFetching ||
                mailboxes.isError ||
                divisions.isPending ||
                divisions.isError ||
                ownedMailboxes.length > 0 ||
                removeMemberMutation.isPending
              }
              onClick={() => {
                void handleRemoveMember();
              }}
              variant="destructive"
            >
              Remove member
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {!confirmRemoval && error !== null ? (
        <p
          className={cn(
            "text-body text-destructive",
            settingsSurfaceVariants({ variant: "padding" })
          )}
          role="alert"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
};
