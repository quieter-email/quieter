"use client";

import {
  BanIcon,
  Delete02Icon,
  Loading03Icon,
} from "@hugeicons/core-free-icons";
import type { FullOrganization } from "@quieter/app/features/settings/components/organization-settings/domain";
import {
  getOrganizationMailSuppressionAuditQueryKey,
  getOrganizationMailSuppressionsQueryKey,
  organizationMailSuppressionAuditQueryOptions,
  organizationMailSuppressionsQueryOptions,
} from "@quieter/app/features/settings/components/organization-settings/mail-suppressions";
import {
  SettingsCard,
  SettingsLoadingState,
  SettingsPageHeader,
  SettingsRow,
  SettingsRows,
  SettingsSection,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { Pill } from "@quieter/ui/pill";
import { TextField, TextFieldInput } from "@quieter/ui/text-field";
import { toast } from "@quieter/ui/toast";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useId, useState } from "react";
import { z } from "zod";

const dateFormatter = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

const REASON_LABELS = {
  bounce: "Permanent bounce",
  complaint: "Spam complaint",
  manual: "Manually blocked",
  unsubscribe: "Unsubscribed",
} as const;

const REASON_TONES = {
  bounce: "orange",
  complaint: "red",
  manual: "gray",
  unsubscribe: "blue",
} as const;

const ACTION_LABELS = {
  suppressed: "Blocked",
  unsuppressed: "Unblocked",
} as const;

export const MailSuppressionsView = ({
  canViewSuppressions,
  organization,
}: {
  canViewSuppressions: boolean;
  onBack: () => void;
  organization: FullOrganization;
}) => {
  const queryClient = useQueryClient();
  const addressErrorId = useId();
  const [address, setAddress] = useState("");
  const [addressError, setAddressError] = useState<string | null>(null);
  const [recipientFilter, setRecipientFilter] = useState<string>();

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: getOrganizationMailSuppressionsQueryKey(organization.id),
      }),
      queryClient.invalidateQueries({
        queryKey: getOrganizationMailSuppressionAuditQueryKey(organization.id),
      }),
    ]);
  };

  const blockMutation = useMutation(
    orpc.organization.suppressMailRecipient.mutationOptions({
      onError: (error) => {
        toastError(error);
      },
      onSuccess: async () => {
        setAddress("");
        await invalidate();
      },
    })
  );
  const unblockMutation = useMutation(
    orpc.organization.unsuppressMailRecipient.mutationOptions({
      onError: (error) => {
        toastError(error);
      },
      onSuccess: async (_data, variables) => {
        toast.success(
          `${variables.recipient} can receive mail from this team again.`
        );
        await invalidate();
      },
    })
  );
  const {
    data: suppressions,
    error: suppressionsError,
    isError: isSuppressionsError,
    isPending: isSuppressionsPending,
  } = useQuery({
    ...organizationMailSuppressionsQueryOptions(
      organization.id,
      recipientFilter
    ),
    enabled: canViewSuppressions,
  });

  const { data: auditEntries } = useQuery({
    ...organizationMailSuppressionAuditQueryOptions(organization.id),
    enabled: canViewSuppressions,
  });

  const submitRecipient = (action: "block" | "find") => {
    const parsed = z.email().safeParse(address.trim());
    if (!parsed.success) {
      setAddressError("Enter a valid email address.");
      return;
    }
    setAddressError(null);
    const recipient = parsed.data.toLowerCase();
    if (action === "find") {
      setRecipientFilter(recipient);
      return;
    }
    blockMutation.mutate({
      organizationId: organization.id,
      recipient,
    });
  };

  const suppressionRows = suppressions ?? [];
  const recentChanges = (auditEntries ?? []).slice(0, 5);

  let suppressionsContent: ReactNode;
  if (!canViewSuppressions) {
    suppressionsContent = (
      <SettingsCard>
        <p
          className={cn(
            settingsSurfaceVariants({ variant: "value" }),
            settingsSurfaceVariants({ variant: "padding" })
          )}
        >
          Only admins and owners can see blocked recipients.
        </p>
      </SettingsCard>
    );
  } else if (isSuppressionsPending) {
    suppressionsContent = (
      <SettingsLoadingState label="Loading blocked recipients" />
    );
  } else if (isSuppressionsError) {
    suppressionsContent = (
      <p
        className={cn(
          "text-body text-destructive",
          settingsSurfaceVariants({ variant: "padding" })
        )}
      >
        {suppressionsError?.message ?? "Could not load blocked recipients."}
      </p>
    );
  } else {
    suppressionsContent = (
      <>
        <SettingsCard>
          <div className={settingsSurfaceVariants({ variant: "body" })}>
            <form
              className={settingsSurfaceVariants({ variant: "form" })}
              onSubmit={(submitEvent) => {
                submitEvent.preventDefault();
                submitRecipient("block");
              }}
            >
              <TextField className="min-w-0">
                <TextFieldInput
                  aria-describedby={
                    addressError === null ? undefined : addressErrorId
                  }
                  aria-invalid={addressError !== null}
                  aria-label="Email address"
                  name="recipient"
                  onChange={(changeEvent) => {
                    setAddressError(null);
                    setAddress(changeEvent.target.value);
                  }}
                  placeholder="name@example.com"
                  value={address}
                />
                {addressError !== null && (
                  <p
                    className="text-caption text-destructive"
                    id={addressErrorId}
                    role="alert"
                  >
                    {addressError}
                  </p>
                )}
              </TextField>
              <Button
                disabled={address.trim() === ""}
                onClick={() => {
                  submitRecipient("find");
                }}
                type="button"
                variant="secondary"
              >
                Find
              </Button>
              <Button
                disabled={blockMutation.isPending || address.trim() === ""}
                type="submit"
              >
                {blockMutation.isPending ? (
                  <Icon aria-hidden animation="spin" icon={Loading03Icon} />
                ) : (
                  <Icon aria-hidden icon={BanIcon} />
                )}
                Block
              </Button>
            </form>
          </div>
        </SettingsCard>

        {recipientFilter !== undefined && (
          <SettingsRow
            action={
              <Button
                onClick={() => {
                  setRecipientFilter(undefined);
                }}
                variant="secondary"
              >
                Show recent
              </Button>
            }
            title="Exact email match"
          >
            {recipientFilter}
          </SettingsRow>
        )}
        {suppressionRows.length > 0 ? (
          <SettingsRows>
            {suppressionRows.map((suppression) => (
              <SettingsRow
                action={
                  <div className="flex shrink-0 items-center gap-2">
                    <Pill tone={REASON_TONES[suppression.reason]}>
                      {REASON_LABELS[suppression.reason]}
                    </Pill>
                    <Button
                      aria-label={`Unblock ${suppression.recipient}`}
                      disabled={unblockMutation.isPending}
                      onClick={() => {
                        unblockMutation.mutate({
                          organizationId: organization.id,
                          recipient: suppression.recipient,
                        });
                      }}
                      size="sm"
                      variant="ghost"
                    >
                      <Icon aria-hidden icon={Delete02Icon} />
                      Unblock
                    </Button>
                  </div>
                }
                key={suppression.recipient}
                title={suppression.recipient}
              >
                <span className="block">
                  Blocked since {dateFormatter.format(suppression.createdAt)}
                </span>
                {suppression.sourceProviderMessageId !== null && (
                  <span className="mt-0.5 block truncate font-mono text-caption text-muted-fg">
                    From message {suppression.sourceProviderMessageId}
                  </span>
                )}
              </SettingsRow>
            ))}
          </SettingsRows>
        ) : (
          <SettingsCard>
            <p
              className={cn(
                settingsSurfaceVariants({ variant: "value" }),
                settingsSurfaceVariants({ variant: "padding" })
              )}
            >
              No blocked recipients.
            </p>
          </SettingsCard>
        )}
      </>
    );
  }

  return (
    <div className={settingsSurfaceVariants({ variant: "page" })}>
      <SettingsPageHeader title="Blocked recipients">
        These addresses bounced permanently, reported a message as spam,
        unsubscribed, or were blocked manually. New messages to them are stopped
        before another delivery attempt, which keeps this team able to reach
        everyone else.
      </SettingsPageHeader>

      <SettingsSection>{suppressionsContent}</SettingsSection>

      {canViewSuppressions && recentChanges.length > 0 && (
        <SettingsSection
          description="Every block and unblock is recorded, including automatic ones."
          title="Recent changes"
        >
          <SettingsRows>
            {recentChanges.map((entry) => (
              <SettingsRow
                action={
                  <Pill tone={REASON_TONES[entry.reason]}>
                    {REASON_LABELS[entry.reason]}
                  </Pill>
                }
                key={entry.id}
                title={`${ACTION_LABELS[entry.action]} ${entry.recipient}`}
              >
                <span className="block">
                  {entry.actorUserId === null
                    ? `${dateFormatter.format(entry.createdAt)}, automatic`
                    : `${dateFormatter.format(entry.createdAt)} by a team admin`}
                </span>
              </SettingsRow>
            ))}
          </SettingsRows>
        </SettingsSection>
      )}
    </div>
  );
};
