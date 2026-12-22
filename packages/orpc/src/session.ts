import {
  getSessionWithOrganization,
  hasCompletedOnboarding,
} from "@quieter/auth/session";

import { hasPlatformOperationsAccess } from "./operations-access";

export const getSessionUser = async (headers: Headers) => {
  const session = await getSessionWithOrganization(headers);

  if (!session?.user || !session.session?.id) {
    return null;
  }

  return {
    defaultWorkspace: session.user.defaultWorkspace,
    email: session.user.email,
    emailVerified: session.user.emailVerified,
    id: session.user.id,
    image: session.user.image ?? null,
    name: session.user.name,
    needsOnboarding: !hasCompletedOnboarding(session.user),
    sessionId: session.session.id,
  };
};

export const getOperationsAccess = async (
  headers: Headers
): Promise<"signed-out" | "onboarding" | "allowed" | "denied"> => {
  const user = await getSessionUser(headers);
  if (!user) {
    return "signed-out";
  }
  if (user.needsOnboarding) {
    return "onboarding";
  }
  const allowed = await hasPlatformOperationsAccess(user.id);
  return allowed ? "allowed" : "denied";
};
