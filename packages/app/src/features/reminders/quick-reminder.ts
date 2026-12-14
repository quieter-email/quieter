import { toastError } from "@quieter/app/lib/error-toast";
import type { MessageListItem } from "@quieter/app/lib/mail";
import {
  isGmailSandboxMailboxId,
  isManagedSandboxMailboxId,
} from "@quieter/app/lib/sandbox-mailbox";
import { getMessageReminderTitle } from "@quieter/mail/reminders";
import type { CreateReminder } from "@quieter/mail/reminders";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";

import { cacheReminder } from "./reminder-mutations";
import { createUiReminder } from "./reminder-query";
import { getReminderPresetTime } from "./reminder-time";

export type QuickReminderPreset = "tomorrow" | "week" | "reply";

export const useQuickReminder = ({
  mailboxId,
  message,
}: {
  mailboxId: string;
  message: Pick<MessageListItem, "id" | "threadId" | "subject"> | null;
}) => {
  const queryClient = useQueryClient();
  const demo =
    isGmailSandboxMailboxId(mailboxId) || isManagedSandboxMailboxId(mailboxId);
  const attempts = useRef(new Map<string, CreateReminder>());
  return useMutation({
    mutationFn: async (preset: QuickReminderPreset) => {
      if (message === null) {
        throw new Error("The reminder message is unavailable.");
      }
      const key = JSON.stringify([demo, mailboxId, message.id, preset]);
      let input = attempts.current.get(key);
      if (input === undefined) {
        const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
        input = {
          dueAt: getReminderPresetTime({
            days: preset === "tomorrow" ? 1 : 7,
            timeZone,
          }),
          ifNoActiveThreadReminder: true,
          mailboxId,
          requestId: crypto.randomUUID(),
          target: {
            anchorMessageId: message.id,
            condition:
              preset === "reply"
                ? "A participant other than me gives a substantive reply to this conversation after this message"
                : null,
            kind: "thread",
            threadId: message.threadId,
          },
          timeZone,
          title: getMessageReminderTitle(message.subject ?? ""),
        };
        attempts.current.set(key, input);
      }
      const reminder = await createUiReminder(queryClient, input, demo);
      return { key, reminder };
    },
    onError: (error) => {
      toastError(error, {
        boundary: "quick-reminder",
        fallback: "Could not set the reminder. Please try again.",
      });
    },
    onSuccess: async ({ key, reminder }) => {
      attempts.current.delete(key);
      cacheReminder({ client: queryClient, demo, reminder });
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["reminders", reminder.mailboxId],
        }),
        queryClient.invalidateQueries({
          queryKey: ["reminder-suggestion", reminder.mailboxId],
        }),
      ]);
    },
  });
};
