import { z } from "zod";

const versionSchema = z.number().int().nonnegative();
const mailboxInput = z.strictObject({ mailboxId: z.string().trim().min(1) });
const actionInput = mailboxInput.extend({
  actionId: z.union([z.literal("reviewed"), z.uuid()]),
});
const instructionSchema = z.string().trim().min(1).max(4000);
const phraseSchema = z.string().trim().min(1).max(160);
export const quickActionRestrictionsSchema = z.strictObject({
  bodyIncludes: z.array(phraseSchema).max(8),
  semantic: z.string().trim().max(320),
  senderAddresses: z
    .array(z.string().trim().toLowerCase().pipe(z.email()))
    .max(32),
  subjectIncludes: z.array(phraseSchema).max(8),
});
export type QuickActionRestrictions = z.infer<
  typeof quickActionRestrictionsSchema
>;
export const quickActionInputs = {
  create: mailboxInput.extend({
    instruction: instructionSchema,
    requestId: z.uuid().optional(),
    restrictions: quickActionRestrictionsSchema.optional(),
  }),
  deleteAction: actionInput.extend({ version: versionSchema }),
  list: mailboxInput,
  retry: actionInput.extend({ runId: z.string().min(1) }),
  update: actionInput.extend({
    enabled: z.boolean().optional(),
    instruction: instructionSchema.optional(),
    restrictions: quickActionRestrictionsSchema.optional(),
    version: versionSchema,
  }),
};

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
