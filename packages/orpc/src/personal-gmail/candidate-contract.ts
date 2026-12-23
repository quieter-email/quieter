import { reviewedActionSpecificationSchema } from "@quieter/ai/action-specification";
import { autoLabelSettingsSchema } from "@quieter/mail/auto-label";
import { z } from "zod";

export const candidateOrigin = "https://personal-gmail.internal";
export const maxDecisionBytes = 4 * 1024 * 1024;

const field = z.string().nullish();
const message = z.strictObject({
  bodyText: field,
  from: field,
  subject: field,
});
const epoch = z.int().nonnegative();

export const decisionRequest = z.discriminatedUnion("kind", [
  z.strictObject({
    eligibility: reviewedActionSpecificationSchema.shape.eligibility,
    epoch,
    kind: z.literal("action"),
    message,
  }),
  z.strictObject({
    epoch,
    kind: z.literal("labels"),
    labels: z.array(autoLabelSettingsSchema.nullable()),
    message: message.extend({
      bcc: field,
      bodyHtml: field,
      cc: field,
      snippet: field,
      to: field,
    }),
  }),
]);

export const decisionResponse = z.discriminatedUnion("kind", [
  z.strictObject({
    eligible: z.boolean(),
    epoch,
    kind: z.literal("action"),
  }),
  z.strictObject({
    ai: z.array(z.string()),
    deterministic: z.array(z.string()),
    epoch,
    kind: z.literal("labels"),
  }),
]);
