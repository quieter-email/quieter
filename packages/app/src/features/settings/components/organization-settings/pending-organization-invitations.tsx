"use client";

import {
  formatDate,
  formatRoleLabel,
  hasOrganizationRole,
  organizationRoleOptions,
  sendOrganizationInvitation,
  getFullOrganizationQueryKey,
} from "@quieter/app/features/settings/components/organization-settings/domain";
import type { FullOrganization } from "@quieter/app/features/settings/components/organization-settings/domain";
import { SettingsRow } from "@quieter/app/features/settings/components/organization-settings/settings-row";
import {
  SettingsCard,
  SettingsSection,
} from "@quieter/app/features/settings/components/settings-layout";
import { authClient } from "@quieter/app/lib/auth";
import { toastError } from "@quieter/app/lib/error-toast";
import { Button } from "@quieter/ui/button";
import { toast } from "@quieter/ui/toast";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useInvitationClock } from "./use-invitation-clock";

export const PendingOrganizationInvitations = ({
  canCancelInvitations,
  canInviteMembers,
  isOwner,
  invitations,
  organizationId,
}: {
  canCancelInvitations: boolean;
  canInviteMembers: boolean;
  isOwner: boolean;
  invitations: FullOrganization["invitations"];
  organizationId: string;
}) => {
  const queryClient = useQueryClient();
  const invitationMutation = useMutation({
    mutationFn: async ({
      action,
      invitation,
    }: {
      action: "cancel" | "resend";
      invitation: FullOrganization["invitations"][number];
    }) => {
      if (action === "resend") {
        const roles = organizationRoleOptions.filter((role) =>
          hasOrganizationRole(invitation.role, role)
        );
        return await sendOrganizationInvitation({
          email: invitation.email,
          organizationId,
          resend: true,
          role: roles.length > 0 ? roles : "member",
        });
      }
      const response = await authClient.organization.cancelInvitation({
        invitationId: invitation.id,
      });
      if (response.error) {
        throw new Error(
          response.error.message ?? "Could not cancel invitation.",
          { cause: response.error }
        );
      }
      return "canceled" as const;
    },
    mutationKey: ["auth", "organization", organizationId, "invitation"],
    onError: (error) => {
      toastError(error, {
        boundary: "organization-invitation",
        fallback: "Could not update invitation.",
      });
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({
        queryKey: getFullOrganizationQueryKey(organizationId),
      });
    },
    onSuccess: (delivery) => {
      const messages = {
        canceled: "Invitation canceled.",
        logged: "Invitation saved. Email is logged locally.",
        sent: "Invitation sent.",
      };
      toast.success(messages[delivery]);
    },
  });
  const latestInvitations = new Map(
    invitations
      .toSorted(
        (left, right) => left.createdAt.getTime() - right.createdAt.getTime()
      )
      .map((invitation) => [invitation.email.toLowerCase(), invitation])
  );
  const pendingInvitations = [...latestInvitations.values()]
    .filter((invitation) => invitation.status === "pending")
    .toSorted((left, right) => left.email.localeCompare(right.email));
  const now = useInvitationClock(pendingInvitations);

  if (pendingInvitations.length === 0) {
    return null;
  }

  return (
    <SettingsSection title="Invitations">
      <SettingsCard>
        {pendingInvitations.map((invitation) => {
          const pendingAction =
            invitationMutation.isPending &&
            invitationMutation.variables.invitation.id === invitation.id
              ? invitationMutation.variables.action
              : null;

          const isExpired = invitation.expiresAt.getTime() <= now;
          const canResend =
            canInviteMembers &&
            (isOwner || !hasOrganizationRole(invitation.role, "owner"));
          return (
            <SettingsRow
              action={
                <div className="flex flex-wrap items-center gap-2">
                  {canResend ? (
                    <Button
                      disabled={invitationMutation.isPending}
                      onClick={() => {
                        invitationMutation.mutate({
                          action: "resend",
                          invitation,
                        });
                      }}
                      pending={pendingAction === "resend"}
                      pendingLabel="Resending…"
                      size="sm"
                      variant="secondary"
                    >
                      {isExpired ? "Renew and send" : "Send again"}
                    </Button>
                  ) : null}
                  {canCancelInvitations && !isExpired ? (
                    <Button
                      disabled={invitationMutation.isPending}
                      onClick={() => {
                        invitationMutation.mutate({
                          action: "cancel",
                          invitation,
                        });
                      }}
                      pending={pendingAction === "cancel"}
                      pendingLabel="Canceling…"
                      size="sm"
                      variant="outline"
                    >
                      Cancel
                    </Button>
                  ) : null}
                </div>
              }
              key={invitation.id}
              label={invitation.email}
              value={`${formatRoleLabel(invitation.role)}, ${isExpired ? "expired" : "expires"} ${formatDate(invitation.expiresAt)}`}
            />
          );
        })}
      </SettingsCard>
    </SettingsSection>
  );
};
