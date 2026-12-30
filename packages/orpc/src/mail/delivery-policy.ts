import { ORPCError } from "@orpc/server";
import { serverEnv } from "@quieter/env/server";

export type DeferredMailFeature =
  | "reminder"
  | "mail-snooze"
  | "scheduled-send"
  | "undo-send";

const DEFERRED_FEATURE_MESSAGES: Record<DeferredMailFeature, string> = {
  "mail-snooze": "Snoozing is not available on this deployment.",
  reminder: "Reminders are not available on this deployment.",
  "scheduled-send": "Scheduled sending is not available on this deployment.",
  "undo-send": "Undo Send is not available on this deployment.",
};

export const isSelfHostedGmailOnly = () =>
  serverEnv.QUIETER_SELF_HOSTED === true &&
  serverEnv.QUIETER_SELF_HOST_MANAGED !== true;

export const isDeferredMailDeliveryEnabled = () =>
  serverEnv.QUIETER_SELF_HOSTED !== true;

export const assertDeferredMailDeliveryEnabled = (
  feature: DeferredMailFeature,
  options?: { sendNotStarted?: boolean }
) => {
  if (isDeferredMailDeliveryEnabled()) {
    return;
  }
  throw new ORPCError("FORBIDDEN", {
    data: {
      feature,
      featureDisabled: true,
      ...(options?.sendNotStarted === true ? { sendNotStarted: true } : {}),
    },
    message: DEFERRED_FEATURE_MESSAGES[feature],
  });
};

export const assertSupportedComposeProvider = (
  provider: "gmail" | "managed",
  options?: { sendNotStarted?: boolean }
) => {
  if (
    serverEnv.QUIETER_SELF_HOSTED !== true ||
    provider ===
      (serverEnv.QUIETER_SELF_HOST_MANAGED === true ? "managed" : "gmail")
  ) {
    return;
  }
  throw new ORPCError("FORBIDDEN", {
    data: {
      feature: provider === "gmail" ? "gmail" : "managed-mail",
      featureDisabled: true,
      ...(options?.sendNotStarted === true ? { sendNotStarted: true } : {}),
    },
    message:
      provider === "gmail"
        ? "Gmail is unavailable on this installation."
        : "Only Gmail mailboxes are available on this deployment.",
  });
};
