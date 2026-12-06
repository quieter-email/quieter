import type { MailPlacementUndoEffect } from "@quieter/database/schema";
import { getGmailMessageThreadAssociations } from "@quieter/gmail";
import { reportError } from "@quieter/observability";

const GMAIL_PLACEMENT_LABELS = ["INBOX", "SPAM", "TRASH"] as const;

export const getGmailUndoLabels = (labelIds: readonly string[] | undefined) =>
  GMAIL_PLACEMENT_LABELS.filter((id) => labelIds?.includes(id) === true);

export const confirmGmailUndoEffects = async (input: {
  accessToken: string;
  effects: MailPlacementUndoEffect[] | undefined;
  signal?: AbortSignal;
}) => {
  const { accessToken, effects, signal } = input;
  if (effects === undefined || effects.length === 0 || effects.length > 1000) {
    return [];
  }
  try {
    const messages = await getGmailMessageThreadAssociations(
      accessToken,
      effects.map(({ id }) => id),
      signal
    );
    const byId = new Map(messages.map((message) => [message.id, message]));
    return effects.flatMap((effect): MailPlacementUndoEffect[] => {
      const current = byId.get(effect.id);
      return effect.kind === "gmail" &&
        current?.historyId !== undefined &&
        current.threadId === effect.threadId &&
        getGmailUndoLabels(current.labelIds).join(",") ===
          effect.after.join(",")
        ? [{ ...effect, historyId: current.historyId }]
        : [];
    });
  } catch (error) {
    if (signal?.aborted !== true) {
      reportError(error, { operation: "confirm-gmail-undo" });
    }
    return [];
  }
};
