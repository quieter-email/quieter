import { consumeRateLimit } from "@quieter/database/rate-limit";
import { reportError } from "@quieter/observability";

import { returnReceivedMail } from "../../mail-domain/service";

const DAY_MS = 86_400_000;
const DAILY_RETURNS_PER_INBOX = 100;

/**
 * Tells the sender that an agent inbox does not accept mail at the moment.
 * These inboxes share one domain, so the provider cannot refuse the mail
 * itself. The caller checks that the sender's address is genuine, because a
 * reply to a forged address would reach someone who never wrote.
 */
export const returnStoppedMail = async (input: {
  providerMessageId: string;
  receivedAt: Date;
  recipients: string[];
}) => {
  // The provider only returns mail of the last day.
  if (Date.now() - input.receivedAt.getTime() > DAY_MS) {
    return;
  }
  try {
    const recipients: string[] = [];
    for (const recipient of input.recipients) {
      // A repeated delivery of the same message must not be returned twice.
      // oxlint-disable-next-line no-await-in-loop -- Mail rarely names several inboxes.
      const first = await consumeRateLimit({
        key: `inbound:returned:${input.providerMessageId}:${recipient}`,
        limit: 1,
        windowMs: 2 * DAY_MS,
      });
      if (!first.allowed) {
        continue;
      }
      // oxlint-disable-next-line no-await-in-loop -- Mail rarely names several inboxes.
      const inbox = await consumeRateLimit({
        key: `inbound:returned-inbox:${recipient}`,
        limit: DAILY_RETURNS_PER_INBOX,
        windowMs: DAY_MS,
      });
      if (inbox.allowed) {
        recipients.push(recipient);
      }
    }
    if (recipients.length === 0) {
      return;
    }
    await returnReceivedMail({
      explanation:
        "This address does not accept mail at the moment. Your message was not delivered.",
      providerMessageId: input.providerMessageId,
      recipients,
    });
  } catch (error) {
    // Mail for other people in the same message must still arrive.
    reportError(error, { operation: "managed-mail:return-stopped" });
  }
};
