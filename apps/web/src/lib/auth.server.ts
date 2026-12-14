import "@tanstack/react-start/server-only";
import type { SessionUser } from "@quieter/app/session-user";
import {
  getSessionWithOrganization,
  hasCompletedOnboarding,
} from "@quieter/auth/session";

export const getSessionUserForRequest = async (
  request: Request
): Promise<SessionUser | null> => {
  const session = await getSessionWithOrganization(
    new Headers(request.headers)
  );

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
