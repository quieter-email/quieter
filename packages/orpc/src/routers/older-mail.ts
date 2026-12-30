import { olderMailRangeSchema } from "@quieter/mail/search";
import { z } from "zod";

import {
  changeOlderMail,
  olderMailStatus,
  olderMailFunding,
  prepareOlderMail,
  startOlderMail,
} from "../mail-history";
import { browserSessionProcedure, mailboxIdSchema } from "./base";

const scope = z.object({ mailboxId: mailboxIdSchema });
const range = scope.extend({
  range: olderMailRangeSchema,
});
const selection = range.extend({
  features: z
    .array(z.enum(["search", "importance", "autoLabel"]))
    .min(1)
    .max(3)
    .refine((values) => new Set(values).size === values.length),
});
const amount = z
  .number()
  .min(0.01)
  .multipleOf(0.01)
  .max(Number.MAX_SAFE_INTEGER / 100_000_000);
const funding = z.object({
  added: z.int().nonnegative(),
  auto: z
    .object({ amount: amount.nullable(), threshold: amount.nullable() })
    .nullable(),
});
export const olderMailProcedures = {
  changeOlderMail: browserSessionProcedure
    .input(
      scope.extend({
        action: z.enum(["pause", "resume", "stop", "extend"]),
        additional: amount.optional(),
        funding: funding.optional(),
        reviewedMax: z.number().positive().multipleOf(0.01),
        runId: z.uuid(),
      })
    )
    .handler(async ({ input, context }) => {
      await changeOlderMail({ ...input, userId: context.userId });
    }),
  olderMail: browserSessionProcedure
    .input(scope)
    .handler(
      async ({ input, context }) =>
        await olderMailStatus({ ...input, userId: context.userId })
    ),
  olderMailFunding: browserSessionProcedure
    .input(scope.extend({ amountMicroCents: z.int().positive() }))
    .handler(
      async ({ input, context }) =>
        await olderMailFunding({ ...input, userId: context.userId })
    ),
  previewOlderMail: browserSessionProcedure
    .input(range)
    .handler(async ({ input, context }) => {
      const { preview } = await prepareOlderMail(
        { ...input, userId: context.userId },
        new Date()
      );
      return preview;
    }),
  startOlderMail: browserSessionProcedure
    .input(
      selection.extend({
        funding,
        max: amount,
        previewToken: z.string().max(100),
      })
    )
    .handler(async ({ input, context }) => {
      await startOlderMail({ ...input, userId: context.userId });
    }),
};
