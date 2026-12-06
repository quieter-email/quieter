import {
  bulkMailControlSchema,
  bulkMailJobKeySchema,
  bulkMailListSchema,
  bulkMailPreparePlacementSchema,
  bulkMailPrepareSchema,
} from "@quieter/mail/bulk-jobs";

import {
  controlBulkMailJob,
  getBulkMailJob,
  listBulkMailJobs,
  prepareBulkMailJob,
} from "../../mail/bulk-job-service";
import { browserSessionProcedure } from "../base";

export const bulkMailJobProcedures = {
  control: browserSessionProcedure
    .input(bulkMailControlSchema)
    .handler(
      async ({ context, input }) =>
        await controlBulkMailJob({ ...input, userId: context.userId })
    ),
  get: browserSessionProcedure
    .route({ method: "GET" })
    .input(bulkMailJobKeySchema)
    .handler(
      async ({ context, input }) =>
        await getBulkMailJob({ ...input, userId: context.userId })
    ),
  list: browserSessionProcedure
    .route({ method: "GET" })
    .input(bulkMailListSchema)
    .handler(async ({ context, input }) => {
      context.resHeaders?.set("Cache-Control", "private, no-store");
      return await listBulkMailJobs({ ...input, userId: context.userId });
    }),
  prepare: browserSessionProcedure
    .input(bulkMailPrepareSchema)
    .handler(
      async ({ context, input }) =>
        await prepareBulkMailJob({ ...input, userId: context.userId })
    ),
  preparePlacement: browserSessionProcedure
    .input(bulkMailPreparePlacementSchema)
    .handler(
      async ({ context, input }) =>
        await prepareBulkMailJob({
          action: {
            kind: input.placement === "done" ? "done" : "return-to-inbox",
          },
          autoStart: true,
          mailboxId: input.mailboxId,
          requestId: input.requestId,
          scope: { excludedMessageIds: [], folder: "all", query: "" },
          selectedThreads: input.targets,
          userId: context.userId,
        })
    ),
};
