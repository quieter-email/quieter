"use client";

import type { FullOrganization } from "@quieter/app/features/settings/components/organization-settings/domain";
import {
  getMailTrackingSettingsQueryKey,
  gmailMailActivityQueryOptions,
  mailDeliveryMetricsQueryOptions,
  mailTrackingSettingsQueryOptions,
} from "@quieter/app/features/settings/components/organization-settings/mail-delivery";
import type {
  MailDeliveryMetricsRange,
  MailDeliverySource,
} from "@quieter/app/features/settings/components/organization-settings/mail-delivery";
import {
  GmailMailActivity,
  MailDeliveryMetrics,
} from "@quieter/app/features/settings/components/organization-settings/mail-delivery-metrics";
import {
  SettingsCard,
  SettingsLoadingState,
  SettingsPageHeader,
  SettingsRow,
  SettingsSection,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import { toastError } from "@quieter/app/lib/error-toast";
import { mailboxesQueryOptions } from "@quieter/app/lib/mailboxes-query";
import { orpc } from "@quieter/app/lib/orpc";
import { cn } from "@quieter/ui/cn";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectList,
  SelectScrollDownArrow,
  SelectScrollUpArrow,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { Text } from "@quieter/ui/text";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useState } from "react";

type DeliverySource = MailDeliverySource | { kind: "gmail"; mailboxId: string };

type DeliverySourceOption = {
  label: string;
  source: DeliverySource;
  triggerLabel: string;
  value: string;
};

export const MailDeliveryView = ({
  canManage,
  organization,
  transactionalOnly = false,
}: {
  canManage: boolean;
  onBack: () => void;
  organization: FullOrganization;
  transactionalOnly?: boolean;
}) => {
  const queryClient = useQueryClient();
  const [range, setRange] = useState<MailDeliveryMetricsRange>("7d");
  const [selectedValue, setSelectedValue] = useState("");

  const { data: mailboxes } = useQuery(
    mailboxesQueryOptions(!transactionalOnly)
  );
  const teamMailboxes = (transactionalOnly ? [] : (mailboxes?.groups ?? []))
    .flatMap((group) => group.mailboxes)
    .filter((mailbox) => mailbox.organizationId === organization.id);
  const teamOptions: DeliverySourceOption[] = canManage
    ? [
        {
          label: "All team mail",
          source: { kind: transactionalOnly ? "transactional" : "team" },
          triggerLabel: "All team mail",
          value: "",
        },
        ...teamMailboxes
          .filter((mailbox) => mailbox.provider === "managed")
          .map((mailbox): DeliverySourceOption => {
            const label = mailbox.displayName ?? mailbox.emailAddress;
            return {
              label,
              source: { kind: "managed", mailboxId: mailbox.id },
              triggerLabel: label,
              value: mailbox.id,
            };
          }),
      ]
    : [];
  const gmailOptions = teamMailboxes
    .filter(
      (mailbox) =>
        mailbox.provider === "gmail" && mailbox.connectionStatus === "connected"
    )
    .map((mailbox): DeliverySourceOption => {
      const label = mailbox.displayName ?? mailbox.emailAddress;
      return {
        label,
        source: { kind: "gmail", mailboxId: mailbox.id },
        triggerLabel: `Gmail: ${label}`,
        value: mailbox.id,
      };
    });
  const sourceOptions = [...teamOptions, ...gmailOptions];
  const selectedOption =
    sourceOptions.find((option) => option.value === selectedValue) ??
    sourceOptions[0];
  const source = selectedOption?.source;

  const {
    data: trackingSettings,
    isPending: isTrackingPending,
    isError: isTrackingError,
    error: trackingError,
  } = useQuery({
    ...mailTrackingSettingsQueryOptions(organization.id),
    enabled: canManage,
  });

  const managedMetricsQuery = useQuery({
    ...mailDeliveryMetricsQueryOptions(
      organization.id,
      range,
      source === undefined || source.kind === "gmail"
        ? { kind: "team" }
        : source
    ),
    enabled: canManage && source !== undefined && source.kind !== "gmail",
  });
  const gmailActivityQuery = useQuery({
    ...gmailMailActivityQueryOptions(
      organization.id,
      source?.kind === "gmail" ? source.mailboxId : "",
      range
    ),
    enabled: source?.kind === "gmail",
  });
  const sourceQuery =
    source?.kind === "gmail" ? gmailActivityQuery : managedMetricsQuery;

  const invalidate = async () => {
    await queryClient.invalidateQueries({
      queryKey: getMailTrackingSettingsQueryKey(organization.id),
    });
  };

  const saveMutation = useMutation(
    orpc.organization.setMailTrackingSettings.mutationOptions({
      onError: (error) => {
        toastError(error);
      },
      onSuccess: async () => {
        await invalidate();
      },
    })
  );

  let content: ReactNode;
  if (!canManage) {
    content = (
      <SettingsCard>
        <p
          className={cn(
            settingsSurfaceVariants({ variant: "value" }),
            settingsSurfaceVariants({ variant: "padding" })
          )}
        >
          Only admins and owners can manage delivery settings and team metrics.
        </p>
      </SettingsCard>
    );
  } else if (
    isTrackingPending ||
    isTrackingError ||
    trackingSettings === undefined
  ) {
    content = isTrackingError ? (
      <SettingsCard>
        <p
          className={cn(
            settingsSurfaceVariants({ variant: "value" }),
            "text-destructive",
            settingsSurfaceVariants({ variant: "padding" })
          )}
        >
          {trackingError?.message ?? "Could not load delivery settings."}
        </p>
      </SettingsCard>
    ) : (
      <SettingsLoadingState label="Loading delivery settings" />
    );
  } else {
    content = (
      <SettingsCard>
        <SettingsRow
          action={
            <Switch
              aria-label="Open tracking"
              checked={trackingSettings.openTrackingEnabled}
              disabled={saveMutation.isPending}
              id="mail-open-tracking-toggle"
              onCheckedChange={(checked) => {
                saveMutation.mutate({
                  openTrackingEnabled: checked,
                  organizationId: organization.id,
                });
              }}
            >
              <SwitchThumb />
            </Switch>
          }
          title="Open tracking"
        >
          Estimate opens using a small tracking image. Ad blockers and email
          clients can distort open counts. An open does not confirm a message
          was read.
        </SettingsRow>
        <SettingsRow
          action={
            <Switch
              aria-label="Allow API senders to turn off tracking per message"
              checked={trackingSettings.allowPerSendOverride}
              disabled={
                saveMutation.isPending || !trackingSettings.openTrackingEnabled
              }
              id="mail-tracking-override-toggle"
              onCheckedChange={(checked) => {
                saveMutation.mutate({
                  allowPerSendOverride: checked,
                  organizationId: organization.id,
                });
              }}
            >
              <SwitchThumb />
            </Switch>
          }
          title="Per-message control"
        >
          Let API senders turn tracking off for individual messages.
        </SettingsRow>
      </SettingsCard>
    );
  }

  const showMetrics = sourceQuery.data !== undefined && !sourceQuery.isError;
  const rangeOptions = [
    { label: "Last 7 days", value: "7d" },
    { label: "Last 30 days", value: "30d" },
  ];

  let description = "Delivery and engagement for your team mail.";
  if (transactionalOnly) {
    description =
      "Delivery and engagement for transactional emails sent by this team.";
  } else if (source?.kind === "gmail") {
    description = "Activity for your Gmail mailbox.";
  }

  return (
    <div className={settingsSurfaceVariants({ variant: "page" })}>
      <SettingsPageHeader
        title={transactionalOnly ? "Analytics" : "Mailbox activity"}
      >
        {description}
      </SettingsPageHeader>

      {selectedOption === undefined ? null : (
        <section className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Text as="h2" size="sm" truncate weight="medium">
              Overview
            </Text>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {sourceOptions.some((option) => option.value !== "") ? (
                <Select
                  items={sourceOptions.map((option) => ({
                    label: option.triggerLabel,
                    value: option.value,
                  }))}
                  onValueChange={(value) => {
                    if (value !== null) {
                      setSelectedValue(value);
                    }
                  }}
                  value={selectedOption.value}
                >
                  <SelectTrigger
                    aria-label="Mailbox"
                    className="w-auto max-w-44"
                    size="sm"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectScrollUpArrow />
                    <SelectList>
                      {teamOptions.length > 0 ? (
                        <SelectGroup>
                          {gmailOptions.length > 0 ? (
                            <SelectGroupLabel>Team</SelectGroupLabel>
                          ) : null}
                          {teamOptions.map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      ) : null}
                      {gmailOptions.length > 0 ? (
                        <SelectGroup>
                          <SelectGroupLabel>Your Gmail</SelectGroupLabel>
                          {gmailOptions.map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      ) : null}
                    </SelectList>
                    <SelectScrollDownArrow />
                  </SelectContent>
                </Select>
              ) : null}
              <Select
                items={rangeOptions}
                onValueChange={(value) => {
                  if (value === "7d" || value === "30d") {
                    setRange(value);
                  }
                }}
                value={range}
              >
                <SelectTrigger
                  aria-label="Time range"
                  className="w-32"
                  size="sm"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectList>
                    {rangeOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectList>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid">
            <div
              className={cn("col-start-1 row-start-1", {
                invisible: !showMetrics,
              })}
              inert={!showMetrics}
            >
              {source?.kind === "gmail" ? (
                <GmailMailActivity
                  activity={gmailActivityQuery.data}
                  range={range}
                />
              ) : (
                <MailDeliveryMetrics
                  metrics={managedMetricsQuery.data}
                  range={range}
                />
              )}
            </div>
            {!showMetrics && (
              <div className="col-start-1 row-start-1 grid place-items-center">
                {sourceQuery.isError ? (
                  <Text role="alert" tone="destructive">
                    {source?.kind === "gmail"
                      ? "Could not load Gmail activity."
                      : "Could not load delivery metrics."}
                  </Text>
                ) : (
                  <SettingsLoadingState label="Loading metrics" />
                )}
              </div>
            )}
          </div>
        </section>
      )}

      <SettingsSection
        title={transactionalOnly ? "Tracking for all team mail" : "Tracking"}
      >
        {content}
      </SettingsSection>
    </div>
  );
};
