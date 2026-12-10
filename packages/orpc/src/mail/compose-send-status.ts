import type { ScheduledSendStatus } from "@quieter/mail/scheduled-send";

const inProgressDeliveryStatuses = new Set<ScheduledSendStatus>([
  "preparing",
  "scheduled",
  "sending",
  "sent",
  "uncertain",
]);

export const composeSendStatusForClient = <
  T extends {
    definitiveRejection?: boolean;
    status: "pending" | "sent" | "rejected";
  },
>(
  direct: T,
  deliveryStatus: ScheduledSendStatus | null
): T | { status: "pending" } =>
  direct.status === "rejected" &&
  direct.definitiveRejection !== true &&
  deliveryStatus !== null &&
  inProgressDeliveryStatuses.has(deliveryStatus)
    ? { status: "pending" }
    : direct;
