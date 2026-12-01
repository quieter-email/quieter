import type { GenericEndpointContext } from "@better-auth/core";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { z } from "zod";

export const expectedSessionHeader = "x-quieter-expected-session";

export const findExpectedSessionToken = async (
  ctx: GenericEndpointContext,
  expectedSessionId: string
) => {
  const token = await ctx.getSignedCookie(
    ctx.context.authCookies.sessionToken.name,
    ctx.context.secret
  );
  if (typeof token !== "string" || token === "") {
    return null;
  }
  const current = await ctx.context.internalAdapter.findSession(token);
  if (!current || current.session.expiresAt <= new Date()) {
    return null;
  }
  if (current.session.id !== expectedSessionId) {
    throw new APIError("CONFLICT", {
      message: "Your session changed. Refresh the page and try again.",
    });
  }
  return token;
};

export const sessionRetirement = {
  endpoints: {
    retireSession: createAuthEndpoint(
      "/retire-session",
      {
        body: z.object({ sessionId: z.string().min(1) }),
        method: "POST",
        requireHeaders: true,
      },
      async (ctx) => {
        const token = await findExpectedSessionToken(ctx, ctx.body.sessionId);
        if (token) {
          await ctx.context.internalAdapter.deleteSession(token);
        }
        // Expiring a cookie on this response could undo another tab's newer sign-in.
        return await ctx.json({ success: true });
      }
    ),
  },
  id: "session-retirement",
} satisfies BetterAuthPlugin;
