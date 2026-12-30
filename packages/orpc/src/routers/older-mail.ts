import { z } from "zod";

import {
  changeOlderMail,
  olderMailStatus,
  prepareOlderMail,
  startOlderMail,
} from "../mail-history";
import { browserSessionProcedure, mailboxIdSchema } from "./base";

const scope = z.object({ mailboxId: mailboxIdSchema });
const range = scope.extend({
  days: z.union([z.literal(7), z.literal(30), z.literal(90)]),
});
const selection = range.extend({
  features: z
    .array(z.enum(["search", "importance", "autoLabel"]))
    .min(1)
    .max(3)
    .refine((values) => new Set(values).size === values.length),
});
const amount = z.number().min(0.01).max(2).multipleOf(0.01);
export const olderMailProcedures = {
  changeOlderMail: browserSessionProcedure
    .input(
      scope.extend({
        action: z.enum(["pause", "resume", "stop", "extend"]),
        additional: amount.optional(),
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
    .input(selection.extend({ max: amount, previewToken: z.string().max(100) }))
    .handler(async ({ input, context }) => {
      await startOlderMail({ ...input, userId: context.userId });
    }),
};
