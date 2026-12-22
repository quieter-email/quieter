import { getRequestHeaders } from "../context";
import { getOperationsAccess, getSessionUser } from "../session";
import { publicProcedure } from "./base";

const sessionProcedure = publicProcedure
  .route({ method: "POST" })
  .use(async ({ context, next }) => {
    context.resHeaders?.set("cache-control", "private, no-store");
    return await next();
  });

export const sessionRouter = {
  operationsAccess: sessionProcedure.handler(
    async ({ context }) => await getOperationsAccess(getRequestHeaders(context))
  ),
  user: sessionProcedure.handler(
    async ({ context }) => await getSessionUser(getRequestHeaders(context))
  ),
};
