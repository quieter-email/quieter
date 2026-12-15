import { rpc } from "@quieter/app/lib/orpc";
import { queryOptions } from "@tanstack/react-query";

export const getMailTrackingSettingsQueryKey = (organizationId: string) =>
  ["organization", organizationId, "mail-tracking-settings"] as const;

export const mailTrackingSettingsQueryOptions = (organizationId: string) =>
  queryOptions({
    queryFn: async ({ signal }) =>
      await rpc.organization.getMailTrackingSettings(
        { organizationId },
        { signal }
      ),
    queryKey: getMailTrackingSettingsQueryKey(organizationId),
    staleTime: 30_000,
  });

export type MailDeliveryMetricsRange = "30d" | "7d";

export type MailDeliverySource =
  | { kind: "team" }
  | { kind: "transactional" }
  | { kind: "managed"; mailboxId: string };

export const mailDeliveryMetricsQueryOptions = (
  organizationId: string,
  range: MailDeliveryMetricsRange,
  source: MailDeliverySource
) =>
  queryOptions({
    queryFn: async ({ signal }) =>
      await rpc.organization.getMailDeliveryMetrics(
        {
          organizationId,
          range,
          ...(source.kind === "managed" ? { mailboxId: source.mailboxId } : {}),
          ...(source.kind === "transactional"
            ? { transactionalOnly: true }
            : {}),
        },
        { signal }
      ),
    queryKey: [
      "organization",
      organizationId,
      "mail-delivery-metrics",
      range,
      source,
    ],
    staleTime: 60_000,
  });

export const gmailMailActivityQueryOptions = (
  organizationId: string,
  mailboxId: string,
  range: MailDeliveryMetricsRange
) =>
  queryOptions({
    queryFn: async ({ signal }) =>
      await rpc.organization.getGmailMailActivity(
        { mailboxId, organizationId, range },
        { signal }
      ),
    queryKey: [
      "organization",
      organizationId,
      "gmail-mail-activity",
      mailboxId,
      range,
    ] as const,
    staleTime: 60_000,
  });
