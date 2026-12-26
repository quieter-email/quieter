import { serverEnv } from "@quieter/env/server";
import { z } from "zod";

import { getRequestHeaders } from "../context";
import { hasPlatformOperationsAccess } from "../operations-access";
import { getOperationsOverview } from "../operations-metrics";
import { operationsRangeSchema } from "../operations-range";
import {
  changeWaitlistSettings,
  getWaitlistSettings,
  listWaitlistApplicants,
  listWaitlistHistory,
  updateWaitlistNotice,
  waitlistReviewStatuses,
  waitlistRevisionId,
  waitlistSettingsSchema,
} from "../waitlist";
import { protectedProcedure } from "./base";

const operationsProcedure = protectedProcedure.use(
  async ({ context, next }) => {
    context.resHeaders?.set("cache-control", "private, no-store");
    return await next();
  }
);

const platformAdminProcedure = operationsProcedure.use(
  async ({ context, errors, next }) => {
    if (!(await hasPlatformOperationsAccess(context.userId))) {
      throw errors.FORBIDDEN({
        message: "Your access to Operations has changed.",
      });
    }
    return await next();
  }
);

const platformAdminWriteProcedure = platformAdminProcedure
  .route({ method: "POST" })
  .errors({ CONFLICT: {}, UNSUPPORTED_MEDIA_TYPE: {} })
  .use(async ({ context, errors, next }) => {
    const [contentType] =
      getRequestHeaders(context).get("content-type")?.split(";", 1) ?? [];
    if (contentType?.trim().toLowerCase() !== "application/json") {
      throw errors.UNSUPPORTED_MEDIA_TYPE();
    }
    return await next();
  });

export const operationsRouter = {
  access: operationsProcedure
    .route({ method: "GET" })
    .handler(async ({ context }) => {
      const allowed = await hasPlatformOperationsAccess(context.userId);
      const env = serverEnv.QUIETER_DEPLOYMENT_ENV;
      return {
        allowed,
        gmailLiveVisible:
          env === "staging" || (env === "production" && allowed),
      };
    }),
  overview: platformAdminProcedure
    .route({ method: "GET" })
    .input(operationsRangeSchema)
    .handler(
      async ({ context, input }) =>
        await getOperationsOverview({ db: context.db, range: input })
    ),
  setWaitlistOpen: platformAdminWriteProcedure
    .input(waitlistSettingsSchema)
    .handler(async ({ context, errors, input }) => {
      const settings = await changeWaitlistSettings({
        ...input,
        actor: context.user,
        database: context.db,
      });
      if (settings === null) {
        throw errors.CONFLICT({
          message:
            "Another operator changed intake. Review the current setting before trying again.",
        });
      }
      return settings;
    }),
  settings: platformAdminProcedure
    .route({ method: "GET" })
    .handler(async ({ context }) => await getWaitlistSettings(context.db)),
  updateWaitlistNotice: platformAdminWriteProcedure
    .input(
      z.object({ action: z.enum(["approve", "record-sent"]), email: z.email() })
    )
    .handler(async ({ context, errors, input }) => {
      const status = await updateWaitlistNotice({
        ...input,
        actor: context.user,
        database: context.db,
      });
      if (status === "claimed") {
        throw errors.CONFLICT({
          message:
            "Another operator approved this address and owns the follow-up.",
        });
      }
      if (status === "missing") {
        throw errors.NOT_FOUND({
          message:
            "This waitlist entry or its approval is no longer available.",
        });
      }
      return { status };
    }),
  waitlistApplicants: platformAdminProcedure
    .route({ method: "POST" })
    .input(
      z.object({
        after: z.object({ createdAt: z.date(), email: z.email() }).optional(),
        filter: z.enum(waitlistReviewStatuses),
        search: z.string().trim().max(254),
      })
    )
    .handler(
      async ({ context, input }) =>
        await listWaitlistApplicants({
          ...input,
          after: input.after,
          database: context.db,
          operatorId: context.userId,
        })
    ),
  waitlistHistory: platformAdminProcedure
    .route({ method: "GET" })
    .input(z.object({ before: waitlistRevisionId.optional() }))
    .handler(
      async ({ context, input }) =>
        await listWaitlistHistory(context.db, input.before)
    ),
};
