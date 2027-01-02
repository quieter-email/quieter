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

export const starterMailActions = [
  {
    description: "Get a reply draft to review when a customer asks for help.",
    id: "support-replies",
    instruction:
      "Draft a short, friendly reply that acknowledges the support request and answers what you can from the conversation. Ask for any details needed to help.",
    mode: "draft",
    semantic:
      "A customer support request reporting a problem or asking for help.",
    title: "Draft replies to support requests",
  },
  {
    description:
      "Get the main point and anything you need to do in a few bullets.",
    id: "important-long-mail",
    instruction:
      "Summarize this email in up to three bullets. Explain why it matters and include any decisions, deadlines, or things I need to do.",
    mode: "summarize",
    semantic:
      "A long or complex email with important decisions, requests, deadlines, or updates a busy reader should know about.",
    title: "Summarize long, important emails",
  },
  {
    description: "Find the proposed time, location, and anything to prepare.",
    id: "meeting-details",
    instruction:
      "Extract the proposed meeting times, time zone, location or call link, and anything I need to prepare. Include only details stated in the email.",
    mode: "summarize",
    semantic:
      "An email proposing or confirming a meeting or changing its details.",
    title: "Extract meeting details",
  },
] as const;

const starterMailActionIdSchema = z.enum(
  starterMailActions.map(({ id }) => id)
);
export type StarterMailActionId = z.infer<typeof starterMailActionIdSchema>;
export const starterMailActionSelectionSchema = mailboxInput.extend({
  presetIds: z
    .array(starterMailActionIdSchema)
    .min(1)
    .max(starterMailActions.length),
});
export type StarterMailActionSelection = z.infer<
  typeof starterMailActionSelectionSchema
>;

export const quickActionInputs = {
  create: mailboxInput.extend({
    instruction: instructionSchema,
    requestId: z.uuid().optional(),
    restrictions: quickActionRestrictionsSchema
      .extend({
        bodyIncludes: quickActionRestrictionsSchema.shape.bodyIncludes.default(
          []
        ),
        semantic: quickActionRestrictionsSchema.shape.semantic.default(""),
        senderAddresses:
          quickActionRestrictionsSchema.shape.senderAddresses.default([]),
        subjectIncludes:
          quickActionRestrictionsSchema.shape.subjectIncludes.default([]),
      })
      .optional(),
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
