import { randomBytes } from "node:crypto";

import { getSafeAuthReturnTo } from "@quieter/app/lib/return-to";
import { desktopAuthQuerySchema } from "@quieter/auth/desktop";
import { GOOGLE_MAILBOX_SIGN_IN_CALLBACK } from "@quieter/auth/google-scopes";
import { serverEnv } from "@quieter/env/server";
import type { BetterAuthPlugin } from "better-auth";
import {
  APIError,
  createAuthEndpoint,
  formCsrfMiddleware,
  generateGenericState,
  isAPIError,
  parseGenericState,
} from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { handleOAuthUserInfo } from "better-auth/oauth2";
import { z } from "zod";

import { reportGmailCallbackError } from "./gmail-callback.server";
import { reportServerError } from "./server-error-reporting";

export const GOOGLE_MAILBOX_STATE_PREFIX = "sign-in.";
const stateCookie = { cookieName: "google_mailbox_state" };

export const googleMailboxSignInPlugin = {
  endpoints: {
    finishGoogleMailboxSignIn: createAuthEndpoint(
      GOOGLE_MAILBOX_SIGN_IN_CALLBACK,
      {
        method: "GET",
        query: z.object({
          code: z.string().optional(),
          error: z.string().optional(),
          state: z.string().optional(),
        }),
      },
      async (ctx) => {
        const rawState = ctx.query.state;
        const state =
          rawState?.startsWith(GOOGLE_MAILBOX_STATE_PREFIX) === true
            ? await parseGenericState(
                ctx,
                rawState.slice(GOOGLE_MAILBOX_STATE_PREFIX.length),
                stateCookie
              ).catch(() => null)
            : null;
        const failure = new URL("/auth", ctx.context.baseURL);
        failure.searchParams.set("error", "google_sign_in_failed");
        if (state === null || state.idTokenNonce === undefined) {
          throw ctx.redirect(failure.toString());
        }
        if (state.callbackURL !== "/") {
          failure.searchParams.set("returnTo", state.callbackURL);
        }
        if (ctx.query.code === undefined || ctx.query.error !== undefined) {
          throw ctx.redirect(failure.toString());
        }

        const { connectGmailOAuthGrant, exchangeGmailOAuthGrant } =
          await import("@quieter/orpc/mailbox");
        const grant = await exchangeGmailOAuthGrant({
          code: ctx.query.code,
          codeVerifier: state.codeVerifier,
          nonce: state.idTokenNonce,
        }).catch((error: unknown) => {
          reportServerError(error, "google-mailbox-sign-in");
          return null;
        });
        if (grant === null) {
          throw ctx.redirect(failure.toString());
        }

        const { tokenInfo } = grant;
        const result = await handleOAuthUserInfo(ctx, {
          account: { accountId: tokenInfo.sub, providerId: "google" },
          callbackURL: state.callbackURL,
          requireExactAccountBinding: true,
          userInfo: {
            email: tokenInfo.email,
            emailVerified: tokenInfo.email_verified,
            id: tokenInfo.sub,
            image: tokenInfo.picture,
            name: tokenInfo.name ?? "",
          },
        }).catch((error: unknown) => {
          if (
            isAPIError(error) &&
            error.body?.code === "GOOGLE_ACCOUNT_MISMATCH"
          ) {
            failure.searchParams.set("error", "google_account_mismatch");
          } else {
            reportServerError(error, "google-mailbox-sign-in");
          }
          return null;
        });
        if (result === null || result.data === null) {
          throw ctx.redirect(failure.toString());
        }

        await setSessionCookie(ctx, result.data);
        const { user } = result.data;
        const destination = new URL(state.callbackURL, ctx.context.baseURL);
        const canShowMailboxError =
          (destination.pathname === "/" ||
            destination.pathname === "/settings") &&
          "onboardingCompletedAt" in user &&
          user.onboardingCompletedAt instanceof Date &&
          "termsAcceptedAt" in user &&
          user.termsAcceptedAt instanceof Date;
        await connectGmailOAuthGrant({
          ...grant,
          target: { kind: "sign-in" },
          userId: user.id,
        }).catch((error: unknown) => {
          if (canShowMailboxError) {
            destination.searchParams.set("gmail", "error");
          }
          reportGmailCallbackError(
            error,
            canShowMailboxError ? destination.href : undefined
          );
        });
        throw ctx.redirect(destination.href);
      }
    ),
    startGoogleMailboxSignIn: createAuthEndpoint(
      "/sign-in/google-mailbox",
      {
        body: z.object({ callbackURL: z.string() }),
        method: "POST",
        query: desktopAuthQuerySchema.partial().optional(),
        use: [formCsrfMiddleware],
      },
      async (ctx) => {
        if (
          !(
            serverEnv.BETTER_AUTH_URL &&
            serverEnv.GOOGLE_GMAIL_CLIENT_ID &&
            serverEnv.GOOGLE_GMAIL_CLIENT_SECRET &&
            serverEnv.GMAIL_TOKEN_ENCRYPTION_KEY
          )
        ) {
          throw new APIError("SERVICE_UNAVAILABLE", {
            code: "GOOGLE_MAILBOX_UNAVAILABLE",
            message: "Gmail authorization is unavailable.",
          });
        }
        const { getGmailAuthorizationUrl } =
          await import("@quieter/orpc/mailbox");
        const callbackURL = getSafeAuthReturnTo(ctx.body.callbackURL) ?? "/";
        const nonce = randomBytes(32).toString("base64url");
        const { codeVerifier, state } = await generateGenericState(
          ctx,
          {
            callbackURL,
            codeVerifier: randomBytes(48).toString("base64url"),
            expiresAt: Date.now() + 5 * 60 * 1000,
            idTokenNonce: nonce,
          },
          stateCookie
        );
        return await ctx.json({
          url: getGmailAuthorizationUrl({
            codeVerifier,
            nonce,
            state: `${GOOGLE_MAILBOX_STATE_PREFIX}${state}`,
          }),
        });
      }
    ),
  },
  id: "google-mailbox-sign-in",
} satisfies BetterAuthPlugin;
