import { serverEnv } from "@quieter/env/server";
import { reportError } from "@quieter/observability";

import { MAILBOX_ACCESS_UPDATE_SCOPE, signMailPayload } from "./updates";
import type { MailUpdate } from "./updates";

// Delivery is a hint. A committed mail operation remains successful if broadcasting fails.
export const publishMailUpdate = async (
  input: Omit<MailUpdate, "eventId">,
  options?: {
    recipientUserIds: readonly string[];
    eventId?: string;
    reliable?: boolean;
  }
): Promise<void> => {
  if (input.type === "reminders.changed" && options === undefined) {
    throw new Error("Personal reminder updates require explicit recipients.");
  }
  const base = serverEnv.MAIL_UPDATES_URL ?? serverEnv.GMAIL_LIVE_SYNC_URL;
  const secret = serverEnv.GMAIL_LIVE_SYNC_TOKEN_SECRET;
  if (!base || !secret) {
    if (options?.reliable === true) {
      throw new Error("Mail update transport is not configured.");
    }
    return;
  }
  try {
    const url = new URL(base);
    url.protocol = url.protocol === "wss:" ? "https:" : "http:";
    url.pathname = "/mail/events";
    url.search = "";
    const event = {
      ...input,
      eventId: options?.eventId ?? crypto.randomUUID(),
    };
    const recipients =
      options === undefined
        ? undefined
        : [...new Set(options.recipientUserIds)];
    for (let offset = 0; offset < (recipients?.length ?? 1); offset += 100) {
      try {
        const body = JSON.stringify({
          deferDelivery: options?.reliable === true ? undefined : true,
          event,
          expiresAt: Date.now() + 30_000,
          purpose: "mail-event",
          recipientUserIds: recipients?.slice(offset, offset + 100),
        });
        const response = await fetch(url, {
          body,
          headers: {
            "content-type": "application/json",
            "x-mail-signature": await signMailPayload(body, secret),
          },
          method: "POST",
          signal: AbortSignal.timeout(3000),
        });
        if (!response.ok) {
          throw new Error(
            `Mail update delivery failed (HTTP ${response.status}).`
          );
        }
      } catch (error) {
        if (options?.reliable === true) {
          throw error;
        }
        reportError(error, { boundary: "mail-updates" });
      }
    }
  } catch (error) {
    if (options?.reliable === true) {
      throw error;
    }
    reportError(error, { boundary: "mail-updates" });
  }
};

export const notifyMailboxAccess = async (
  context: { scheduleBackgroundTask?: (task: Promise<unknown>) => void },
  recipientUserIds: readonly string[]
): Promise<void> => {
  if (recipientUserIds.length === 0) {
    return;
  }
  const notification = publishMailUpdate(
    { mailboxId: MAILBOX_ACCESS_UPDATE_SCOPE, type: "details.changed" },
    { recipientUserIds }
  );
  if (context.scheduleBackgroundTask) {
    context.scheduleBackgroundTask(notification);
  } else {
    await notification;
  }
};
