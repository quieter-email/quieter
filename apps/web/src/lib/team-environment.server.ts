import { serverEnv } from "@quieter/env/server";
import type { BetterAuthPlugin } from "better-auth";
import {
  APIError,
  createAuthMiddleware,
  getSessionFromCtx,
} from "better-auth/api";
import { z } from "zod";

const teamTarget = z.object({
  id: z.string().optional(),
  invitationId: z.string().optional(),
  keyId: z.string().optional(),
  organizationId: z.string().nullish(),
  organizationSlug: z.string().optional(),
});

export const teamEnvironmentPlugin = {
  hooks: {
    before: [
      {
        handler: createAuthMiddleware(async (ctx) => {
          if (
            serverEnv.QUIETER_DEPLOYMENT_ENV === "local" ||
            ctx.path === "/organization/list" ||
            ctx.path === "/organization/create" ||
            ctx.path === "/organization/list-user-invitations"
          ) {
            return;
          }
          const session = await getSessionFromCtx(ctx, {
            disableCookieCache: true,
          });
          if (!session) {
            return;
          }
          const target = teamTarget.parse({ ...ctx.query, ...ctx.body });
          if (
            ctx.path === "/organization/set-active" &&
            target.organizationId === null &&
            !target.organizationSlug
          ) {
            return;
          }
          if (ctx.path === "/api-key/get") {
            target.keyId = target.id;
          }
          const activeId: unknown = session.session.activeOrganizationId;
          const { isAuthTeamActive } =
            await import("@quieter/orpc/gmail-live/team");
          if (
            !(await isAuthTeamActive(
              target,
              typeof activeId === "string" ? activeId : null
            ))
          ) {
            throw new APIError("FORBIDDEN", {
              message: "This team is active on the other site.",
            });
          }
        }),
        matcher: ({ path }) =>
          path?.startsWith("/organization/") === true ||
          path?.startsWith("/api-key/") === true,
      },
    ],
  },
  id: "team-environment",
} satisfies BetterAuthPlugin;
