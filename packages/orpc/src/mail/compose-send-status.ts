import type { ScheduledSendStatus } from "@quieter/mail/scheduled-send";

export const composeSendStatusForClient = <
  T extends {
    definitiveRejection?: boolean;
    status: "pending" | "sent" | "rejected";
  },
>(
  direct: T,
  _deliveryStatus: ScheduledSendStatus | null
): T | { status: "pending" } => direct;
