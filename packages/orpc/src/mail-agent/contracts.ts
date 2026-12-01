import { z } from "zod";

const versionSchema = z.number().int().nonnegative();
const mailboxInput = z.strictObject({ mailboxId: z.string().trim().min(1) });
export const mailAgentInputs = {
  activate: mailboxInput.extend({
    acknowledgeAssumptions: z.boolean(),
    revisionId: z.string().min(1),
    version: z.number().int().nonnegative(),
  }),
  discardReview: mailboxInput.extend({ version: versionSchema }),
  get: mailboxInput,
  history: mailboxInput,
  pause: mailboxInput.extend({ version: z.number().int().nonnegative() }),
  remove: mailboxInput.extend({ version: versionSchema }),
  review: mailboxInput.extend({
    refresh: z.boolean().optional(),
    sourceText: z.string().trim().min(1).max(16_384),
    version: z.number().int().nonnegative(),
  }),
  run: mailboxInput.extend({
    invocationId: z.uuid(),
    messageId: z.string().min(1),
    repeatRunId: z.string().min(1).optional(),
    revisionId: z.string().min(1),
    threadId: z.string().min(1),
  }),
  threadResults: mailboxInput.extend({
    messageId: z.string().min(1).optional(),
    threadId: z.string().min(1),
  }),
};

export const connectorMentionPattern =
  /@\[connection:(?<connectionId>[^\]\s]+)\]/gu;

export type MailAgentIncomingMessage = {
  mailboxId: string;
  messageId: string;
  receivedAt: Date;
  threadId: string;
};
