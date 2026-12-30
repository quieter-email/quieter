import { apiKey } from "@better-auth/api-key";
import { electron } from "@better-auth/electron";
import { passkey } from "@better-auth/passkey";
import { takeOverOrganizationBilling } from "@quieter/billing/account-settings";
import { getOrganizationBillingEntitlement } from "@quieter/billing/entitlements";
import {
  assertApiKeyCanBeActivated,
  assertCanAddTeam,
  assertPlanHasRoom,
  consumeInvitationEmail,
  readPlanError,
  removeExcessApiKey,
} from "@quieter/billing/plan-capacity";
import { BILLING_FEATURES } from "@quieter/billing/plans";
import { db } from "@quieter/database/client";
import { refundRateLimit } from "@quieter/database/rate-limit";
import {
  account,
  invitation,
  organization as organizationTable,
  user as userTable,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { notifyMailboxAccess } from "@quieter/mail/publish-update";
import { reportError } from "@quieter/observability";
import { betterAuth } from "better-auth";
import {
  APIError,
  createAuthMiddleware,
  getSessionFromCtx,
} from "better-auth/api";
import {
  createAccessControl,
  magicLink,
  organization,
  lastLoginMethod,
} from "better-auth/plugins";
import {
  adminAc,
  defaultStatements,
  memberAc,
  ownerAc,
} from "better-auth/plugins/organization/access";
import { and, eq, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";

import { createAuthDatabase } from "./auth-database";
import { getWebAuthPluginRevision, getWebAuthPlugins } from "./cookie-plugin";
import {
  deploymentAccessError,
  hasDeploymentAccess,
  isDeploymentEmailApproved,
} from "./deployment-access";
import {
  DESKTOP_AUTH_CLIENT_ID,
  DESKTOP_AUTH_CODE_LIFETIME_SECONDS,
  DESKTOP_AUTH_PROTOCOL_SCHEME,
} from "./desktop";
import { consumeAuthEmail } from "./email-limits";
import {
  GOOGLE_AUTH_SCOPES,
  GOOGLE_MAILBOX_SIGN_IN_CALLBACK,
} from "./google-scopes";
import { lazyAuth } from "./lazy-auth";
import {
  applyMcpAccountPrincipal,
  clearMcpAccountCookies,
} from "./mcp-account-principal";
import {
  assertCanChangeFundingMembership,
  assertCanDeleteOrganization,
  assertCanInviteToOrganization,
  assertCanLeaveOrganization,
  assertCanRemoveOrganizationMember,
  assertOrganizationLifecycleOpen,
  cleanupMailboxesForDeletedOrganization,
  cleanupOrganizationsForDeletedUser,
  deleteUnfundedOrganization,
  detachGmailAfterTeamExit,
  ensureUserOrganizationState,
  prepareAccountDeletion,
  releaseDeletedGmailConnections,
} from "./organization";
import {
  ORGANIZATION_API_KEY_CONFIG_ID,
  ORGANIZATION_API_KEY_MAX_EXPIRATION_DAYS,
  ORGANIZATION_API_KEY_MIN_EXPIRATION_DAYS,
} from "./organization-api-key";
import {
  expectedSessionHeader,
  findExpectedSessionToken,
  sessionRetirement,
} from "./session-retirement";

const throwPlanRequiredError = (plan: string, description: string) => {
  throw new APIError("FORBIDDEN", {
    message: `${description} requires ${plan} billing.`,
  });
};

/** Better Auth only forwards its own errors to the client. */
const withPlanErrors = async (check: () => Promise<unknown>) => {
  try {
    await check();
  } catch (error) {
    const planError = readPlanError(error);
    if (planError === null) {
      throw error;
    }
    throw new APIError(planError.code, { message: planError.message });
  }
};

const getOrganizationIdFromBody = (body: unknown) => {
  if (
    body !== null &&
    body !== undefined &&
    typeof body === "object" &&
    "organizationId" in body &&
    typeof body.organizationId === "string"
  ) {
    return body.organizationId;
  }

  return null;
};

const handleOrganizationMembershipGuard = async (
  path: string,
  currentUser: { email: string; id: string; name: string },
  organizationId: string
) => {
  if (path === "/organization/leave") {
    await assertCanLeaveOrganization(currentUser, organizationId);
    return;
  }

  await assertCanDeleteOrganization(currentUser, organizationId);
};

const handleApiKeyCreateGuard = async (body: unknown) => {
  const requirement = BILLING_FEATURES.organizationApiKeys;
  const organizationId = getOrganizationIdFromBody(body);
  const entitlement =
    organizationId === null || organizationId === undefined
      ? null
      : await getOrganizationBillingEntitlement({
          feature: "organizationApiKeys",
          organizationId,
        });

  if (entitlement?.hasAccess !== true) {
    throwPlanRequiredError(
      requirement.requirementLabel,
      requirement.description
    );
  }
  if (organizationId !== null) {
    await withPlanErrors(async () => {
      await assertPlanHasRoom(organizationId, "apiKeys", db);
    });
  }
};

// These changes can bring back a key that no longer counts toward the plan.
const apiKeyActivation = z.union([
  z.looseObject({ enabled: z.literal(true), keyId: z.string() }),
  z.looseObject({ expiresIn: z.number().nullable(), keyId: z.string() }),
]);

const appName = serverEnv.BETTER_AUTH_APP_NAME;
const googleIdentityScopes = new Set<string>([
  ...GOOGLE_AUTH_SCOPES,
  "email",
  "profile",
]);
const googleIdentityOAuthRequest = z.object({
  additionalParams: z
    .object({ include_granted_scopes: z.string().optional() })
    .optional(),
  provider: z.literal("google"),
  scopes: z.array(z.string()).optional(),
});
// Google can retain a verification claim for a third-party address even after
// it changes hands. Require Gmail or a Google Workspace hosted domain.
const selfHostGoogleIdentity = z
  .object({
    email: z.email().toLowerCase(),
    email_verified: z.literal(true),
    hd: z.hostname().optional(),
  })
  .refine(({ email, hd }) => email.endsWith("@gmail.com") || hd !== undefined);
const organizationAccessControl = createAccessControl({
  ...defaultStatements,
  apiKey: ["create", "read", "update", "delete"],
});
const ownerRole = organizationAccessControl.newRole({
  ...ownerAc.statements,
  apiKey: ["create", "read", "update", "delete"],
});
const adminRole = organizationAccessControl.newRole({
  ...adminAc.statements,
  apiKey: ["create", "read", "update", "delete"],
});
const memberRole = organizationAccessControl.newRole({
  ...memberAc.statements,
  apiKey: ["read"],
});

const baseURL = serverEnv.BETTER_AUTH_URL ?? "http://localhost:3000";
const desktopEnabled =
  serverEnv.QUIETER_SELF_HOSTED !== true ||
  (serverEnv.QUIETER_SELF_HOST_BUSINESS === true &&
    serverEnv.QUIETER_SELF_HOST_DESKTOP === true);
const trustedOrigins = [
  baseURL,
  ...(desktopEnabled ? [`${DESKTOP_AUTH_PROTOCOL_SCHEME}:/`] : []),
  ...(serverEnv.BETTER_AUTH_TRUSTED_ORIGINS?.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean) ?? []),
];
const organizationApiKeyPlugin = apiKey({
  configId: ORGANIZATION_API_KEY_CONFIG_ID,
  defaultPrefix: "quieter_",
  keyExpiration: {
    defaultExpiresIn: null,
    maxExpiresIn: ORGANIZATION_API_KEY_MAX_EXPIRATION_DAYS,
    minExpiresIn: ORGANIZATION_API_KEY_MIN_EXPIRATION_DAYS,
  },
  maximumNameLength: 64,
  rateLimit: { enabled: false },
  references: "organization",
  startingCharactersConfig: {
    charactersLength: 12,
    shouldStore: true,
  },
});

// Only a request that used up an invitation email can give it back.
const countedInvitations = new WeakMap<Request, string>();

// Better Auth passes the same user object to both deletion hooks.
const deletingGmailConnections = new WeakMap<object, string[]>();

export const auth = lazyAuth(
  () =>
    betterAuth({
      account: {
        updateAccountOnSignIn: true,
      },
      advanced: {
        ipAddress: {
          ipAddressHeaders: ["cf-connecting-ip"],
        },
      },
      appName,
      baseURL,
      database: createAuthDatabase(),
      databaseHooks: {
        account: {
          create: {
            before: async (incoming) => {
              if (incoming.providerId !== "google") {
                return;
              }
              const [existingGoogleAccount] = await db
                .select({ id: account.id })
                .from(account)
                .where(
                  and(
                    eq(account.userId, incoming.userId),
                    eq(account.providerId, "google"),
                    ne(account.accountId, incoming.accountId)
                  )
                )
                .limit(1);
              if (existingGoogleAccount !== undefined) {
                throw new APIError("CONFLICT", {
                  code: "GOOGLE_ACCOUNT_MISMATCH",
                  message: `Use the Google account already linked to ${appName}.`,
                });
              }
            },
          },
        },
        session: {
          create: {
            before: async (created) => {
              if (!(await hasDeploymentAccess(created.userId))) {
                throw new APIError("FORBIDDEN", deploymentAccessError());
              }
            },
          },
        },
        user: {
          create: {
            after: async (createdUser) => {
              await ensureUserOrganizationState(createdUser);
            },
            before: async (createdUser) => {
              if (
                (serverEnv.QUIETER_SELF_HOSTED === true &&
                  !createdUser.emailVerified) ||
                !(await isDeploymentEmailApproved(createdUser.email))
              ) {
                throw new APIError("FORBIDDEN", deploymentAccessError());
              }
              return {
                data: {
                  ...createdUser,
                  timeFormat: "24h",
                  weekStartsOn: 1,
                },
              };
            },
          },
          delete: {
            before: async (deletedUser) => {
              await cleanupOrganizationsForDeletedUser(deletedUser.id);
            },
          },
        },
      },
      emailVerification: {
        sendVerificationEmail: async ({ user, url }) => {
          const { sendVerificationEmail } = await import("./email");
          await sendVerificationEmail({
            email: user.email,
            url,
          });
        },
      },
      hooks: {
        after: createAuthMiddleware(async (ctx) => {
          await clearMcpAccountCookies(ctx);
          if (
            ctx.path === "/delete-user" &&
            ctx.headers?.has(expectedSessionHeader) === true
          ) {
            ctx.context.responseHeaders?.delete("set-cookie");
          }
          if (ctx.path === "/organization/leave") {
            const membership = z
              .object({
                organizationId: z.string(),
                userId: z.string(),
              })
              .safeParse(ctx.context.returned);
            if (membership.success) {
              await detachGmailAfterTeamExit(membership.data);
              await notifyMailboxAccess({}, [membership.data.userId]);
            }
            return;
          }
          if (ctx.path === "/api-key/create") {
            const createdKey = z
              .looseObject({ id: z.string(), referenceId: z.string() })
              .safeParse(ctx.context.returned);
            if (createdKey.success) {
              await withPlanErrors(async () => {
                await removeExcessApiKey(createdKey.data);
              });
            }
            return;
          }
          if (ctx.path !== "/organization/invite-member") {
            return;
          }
          const created = z
            .looseObject({
              email: z.email(),
              id: z.string(),
              organizationId: z.string(),
              status: z.literal("pending"),
            })
            .safeParse(ctx.context.returned);
          if (!created.success) {
            const refunded =
              ctx.request === undefined ||
              !(ctx.context.returned instanceof Error)
                ? undefined
                : countedInvitations.get(ctx.request);
            if (refunded !== undefined) {
              await refundRateLimit(refunded);
            }
            return;
          }

          // The plugin's delivery callback logs and swallows errors. Send after
          // the endpoint commits so the inviter gets the actual delivery result.
          const { email, id, organizationId } = created.data;
          const [team] = await db
            .select({ name: organizationTable.name })
            .from(organizationTable)
            .where(eq(organizationTable.id, organizationId));
          if (team === undefined) {
            throw new APIError("NOT_FOUND", { message: "Team unavailable." });
          }
          await db
            .update(invitation)
            .set({ status: "canceled" })
            .where(
              and(
                eq(invitation.organizationId, organizationId),
                eq(invitation.email, email),
                eq(invitation.status, "pending"),
                ne(invitation.id, id),
                lte(invitation.expiresAt, new Date())
              )
            );
          const url = new URL("/settings", baseURL);
          url.searchParams.set("tab", "organization");
          url.searchParams.set("invitationId", id);
          let delivery: "sent" | "logged" | "failed" = "failed";
          try {
            const { sendOrganizationInvitationEmail } = await import("./email");
            delivery = await sendOrganizationInvitationEmail({
              email,
              organizationName: team.name,
              url: url.toString(),
            });
          } catch (error) {
            reportError(error, {
              boundary: "organization-invitation-delivery",
            });
          }
          ctx.context.returned = { ...created.data, delivery };
        }),
        before: createAuthMiddleware(async (ctx) => {
          if (
            serverEnv.QUIETER_SELF_HOSTED === true &&
            (ctx.path === "/send-verification-email" ||
              ctx.path === "/verify-email" ||
              ctx.path === "/change-email" ||
              ((!serverEnv.QUIETER_MAIL_API_URL ||
                !serverEnv.QUIETER_MAIL_API_KEY) &&
                (ctx.path === "/sign-in/magic-link" ||
                  ctx.path === "/magic-link/verify" ||
                  ctx.path === "/organization/invite-member")))
          ) {
            throw new APIError("FORBIDDEN", deploymentAccessError());
          }
          await applyMcpAccountPrincipal(ctx);
          const expectedSessionId = ctx.headers?.get(expectedSessionHeader);
          if (
            ctx.path === "/delete-user" &&
            expectedSessionId !== null &&
            expectedSessionId !== undefined &&
            !(await findExpectedSessionToken(ctx, expectedSessionId))
          ) {
            throw new APIError("UNAUTHORIZED", {
              message: "Sign in again before deleting your account.",
            });
          }
          if (
            ctx.path === "/electron/transfer-user" &&
            expectedSessionId !== null &&
            expectedSessionId !== undefined &&
            !(await findExpectedSessionToken(ctx, expectedSessionId))
          ) {
            throw new APIError("UNAUTHORIZED", {
              message: `Sign in again before opening ${appName} desktop.`,
            });
          }
          if (ctx.path === "/sign-in/magic-link") {
            const link = z.object({ email: z.email() }).safeParse(ctx.body);
            if (
              link.success &&
              !(await isDeploymentEmailApproved(link.data.email))
            ) {
              throw new APIError("FORBIDDEN", deploymentAccessError());
            }
          }
          if (
            ctx.path !== "/change-email" ||
            (await getSessionFromCtx(ctx).catch(() => null)) !== null
          ) {
            await consumeAuthEmail(ctx.path, ctx.body, ctx.headers);
          }
          if (ctx.path === "/sign-in/social" || ctx.path === "/link-social") {
            const googleRequest = googleIdentityOAuthRequest.safeParse(
              ctx.body
            );
            if (
              googleRequest.success &&
              (googleRequest.data.scopes?.some(
                (scope) => !googleIdentityScopes.has(scope)
              ) === true ||
                googleRequest.data.additionalParams?.include_granted_scopes !==
                  undefined)
            ) {
              throw new APIError("BAD_REQUEST", {
                message: "Use the Gmail connection to request mailbox access.",
              });
            }
          }
          const requiresSession =
            ctx.path === "/get-session" ||
            ctx.path.startsWith("/organization") ||
            ctx.path === "/api-key/create" ||
            ctx.path === "/api-key/update";

          if (!requiresSession) {
            return;
          }

          const currentSession = await getSessionFromCtx(ctx, {
            disableCookieCache: true,
          }).catch(() => null);

          if (
            currentSession?.user === null ||
            currentSession?.user === undefined ||
            currentSession.session === null ||
            currentSession.session === undefined
          ) {
            return;
          }

          const organizationId = getOrganizationIdFromBody(ctx.body);
          if (
            (ctx.path === "/organization/leave" ||
              ctx.path === "/organization/delete") &&
            organizationId !== null &&
            organizationId !== undefined
          ) {
            await handleOrganizationMembershipGuard(
              ctx.path,
              currentSession.user,
              organizationId
            );
          }

          if (ctx.path === "/api-key/create") {
            await handleApiKeyCreateGuard(ctx.body);
          }

          if (ctx.path === "/api-key/update") {
            const update = apiKeyActivation.safeParse(ctx.body);
            if (update.success) {
              await withPlanErrors(async () => {
                await assertApiKeyCanBeActivated(update.data.keyId, db);
              });
            }
          }

          if (ctx.path === "/organization/invite-member") {
            if (serverEnv.QUIETER_SELF_HOSTED === true) {
              const invite = z.object({ email: z.email() }).safeParse(ctx.body);
              if (
                !invite.success ||
                !(await isDeploymentEmailApproved(invite.data.email))
              ) {
                throw new APIError("FORBIDDEN", deploymentAccessError());
              }
            }
            const invitedOrganizationId =
              organizationId ??
              z
                .object({ activeOrganizationId: z.string() })
                .safeParse(currentSession.session).data?.activeOrganizationId;
            if (invitedOrganizationId !== undefined) {
              await assertCanInviteToOrganization({
                organizationId: invitedOrganizationId,
                userId: currentSession.user.id,
              });
              await withPlanErrors(async () => {
                const counted = await consumeInvitationEmail(
                  invitedOrganizationId,
                  db
                );
                if (ctx.request !== undefined) {
                  countedInvitations.set(ctx.request, counted);
                }
              });
            }
          }

          if (ctx.path === "/get-session") {
            Object.assign(ctx, {
              query: {
                ...ctx.query,
                disableCookieCache: true,
              },
            });
          }
        }),
      },
      onAPIError:
        serverEnv.QUIETER_DEPLOYMENT_ENV === "local"
          ? undefined
          : {
              onError(error) {
                if (error instanceof APIError && error.statusCode < 500) {
                  return;
                }
                reportError(error, { boundary: "auth" });
              },
            },
      plugins: [
        ...(desktopEnabled
          ? [
              electron({
                clientID: DESKTOP_AUTH_CLIENT_ID,
                codeExpiresIn: DESKTOP_AUTH_CODE_LIFETIME_SECONDS,
              }),
            ]
          : []),
        passkey(),
        sessionRetirement,
        organization({
          ac: organizationAccessControl,
          organizationHooks: {
            afterCreateOrganization: async ({
              organization: createdTeam,
              user: creator,
            }) => {
              await withPlanErrors(async () => {
                try {
                  await takeOverOrganizationBilling({
                    organizationId: createdTeam.id,
                    userId: creator.id,
                  });
                } catch (error) {
                  // Parallel requests can all pass the earlier check. Only the
                  // locked takeover decides, so a team without a payer goes.
                  await deleteUnfundedOrganization(createdTeam.id);
                  throw error;
                }
              });
            },
            afterRemoveMember: async ({ member: removedMember }) => {
              await detachGmailAfterTeamExit(removedMember);
              await notifyMailboxAccess({}, [removedMember.userId]);
            },
            afterUpdateMemberRole: async ({
              member: changed,
              previousRole,
            }) => {
              const managers = new Set(["admin", "owner"]);
              if (
                previousRole.split(",").some((role) => managers.has(role)) !==
                changed.role.split(",").some((role) => managers.has(role))
              ) {
                await notifyMailboxAccess({}, [changed.userId]);
              }
            },
            beforeAcceptInvitation: async ({
              invitation: acceptedInvitation,
              user: joiningUser,
            }) => {
              await assertOrganizationLifecycleOpen({
                organizationId: acceptedInvitation.organizationId,
                userId: joiningUser.id,
              });
            },
            beforeAddMember: async ({ member: addedMember }) => {
              await assertOrganizationLifecycleOpen({
                organizationId: addedMember.organizationId,
                userId: addedMember.userId,
              });
            },
            beforeCreateOrganization: async ({ user: creator }) => {
              await assertOrganizationLifecycleOpen({ userId: creator.id });
              await withPlanErrors(async () => {
                await assertCanAddTeam(creator.id, db);
              });
            },
            beforeDeleteOrganization: async ({
              organization: deletedOrganization,
            }: {
              organization: { id: string };
            }) => {
              await cleanupMailboxesForDeletedOrganization(
                deletedOrganization.id
              );
            },
            beforeRemoveMember: async ({ member: removedMember }) => {
              await assertCanChangeFundingMembership({
                organizationId: removedMember.organizationId,
                userId: removedMember.userId,
              });
              await assertCanRemoveOrganizationMember({
                organizationId: removedMember.organizationId,
                userId: removedMember.userId,
              });
            },
            beforeUpdateMemberRole: async ({
              member: changedMember,
              newRole,
            }) => {
              if (!newRole.split(",").includes("owner")) {
                await assertCanChangeFundingMembership({
                  organizationId: changedMember.organizationId,
                  userId: changedMember.userId,
                });
              }
            },
          },
          requireEmailVerificationOnInvitation: true,
          roles: {
            admin: adminRole,
            member: memberRole,
            owner: ownerRole,
          },
        }),
        organizationApiKeyPlugin,
        magicLink({
          disableSignUp: serverEnv.QUIETER_SELF_HOSTED === true,
          sendMagicLink: async ({ email, url }) => {
            if (serverEnv.QUIETER_SELF_HOSTED === true) {
              const [existing] = await db
                .select({ id: userTable.id })
                .from(userTable)
                .where(
                  and(
                    eq(userTable.emailVerified, true),
                    eq(
                      sql`lower(${userTable.email})`,
                      email.trim().toLowerCase()
                    )
                  )
                )
                .limit(1);
              if (existing === undefined) {
                return;
              }
            }
            const [{ sendMagicLinkEmail }, { createPreviewMagicLinkUrl }] =
              await Promise.all([import("./email"), import("./site-password")]);
            await sendMagicLinkEmail({
              email,
              url: createPreviewMagicLinkUrl(url),
            });
          },
        }),
        lastLoginMethod({
          customResolveMethod: ({ path }) =>
            path === GOOGLE_MAILBOX_SIGN_IN_CALLBACK ? "google" : null,
        }),
        // Install last so the adapter forwards cookies set by other plugins.
        ...getWebAuthPlugins(),
      ] as const,
      secret: serverEnv.BETTER_AUTH_SECRET,
      socialProviders: {
        google: {
          clientId: serverEnv.GOOGLE_AUTH_CLIENT_ID ?? "",
          clientSecret: serverEnv.GOOGLE_AUTH_CLIENT_SECRET ?? "",
          disableIdTokenSignIn: true,
          disableImplicitSignUp: true,
          includeGrantedScopes: false,
          mapProfileToUser: async (profile) => {
            if (
              serverEnv.QUIETER_SELF_HOSTED === true &&
              (!selfHostGoogleIdentity.safeParse(profile).success ||
                !(await isDeploymentEmailApproved(profile.email)))
            ) {
              throw new APIError("FORBIDDEN", deploymentAccessError());
            }
            return {};
          },
          scope: [...GOOGLE_AUTH_SCOPES],
        },
      },
      trustedOrigins,
      user: {
        additionalFields: {
          defaultOrganizationProvisioned: {
            input: false,
            required: false,
            type: "boolean",
          },
          onboardingCompletedAt: {
            input: false,
            required: false,
            type: "date",
          },
          termsAcceptedAt: {
            input: false,
            required: false,
            type: "date",
          },
          timeFormat: { input: false, required: false, type: "string" },
          weekStartsOn: {
            defaultValue: 1,
            input: false,
            required: false,
            type: "number",
          },
        },
        changeEmail: {
          enabled: true,
        },
        deleteUser: {
          afterDelete: async (deletedUser) => {
            const subjects = deletingGmailConnections.get(deletedUser);
            if (subjects) {
              deletingGmailConnections.delete(deletedUser);
              await releaseDeletedGmailConnections(subjects);
            }
          },
          beforeDelete: async (deletedUser) => {
            const subjects = await prepareAccountDeletion(deletedUser.id);
            if (subjects.length > 0) {
              deletingGmailConnections.set(deletedUser, subjects);
            }
          },
          enabled: true,
        },
      },
    }),
  getWebAuthPluginRevision
);
const organizationApiKeyApi = {
  verifyApiKey: organizationApiKeyPlugin.endpoints.verifyApiKey,
};
export { organizationApiKeyApi };

export { GOOGLE_AUTH_SCOPES } from "./google-scopes";
