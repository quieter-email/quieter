import "@tanstack/react-start/server-only";
import {
  getMcpConsentRequest,
  resumeMcpAuthorization,
} from "@quieter/auth/mcp-oauth";
import { getSessionWithOrganization } from "@quieter/auth/session";

import { getSessionUserForRequest } from "./auth.server";

export const getMcpLoginForRequest = async (
  request: Request,
  authorizationRequest: string
) => {
  const session = await getSessionWithOrganization(
    new Headers(request.headers)
  );
  return {
    continueTo: await resumeMcpAuthorization(
      authorizationRequest,
      session?.session ?? null
    ),
  };
};

export const listMcpConsentMailboxes = async (userId: string) => {
  const { listAccessibleMailboxState } = await import("@quieter/orpc/mailbox");
  const { groups } = await listAccessibleMailboxState({ userId });
  return groups.flatMap(({ mailboxes }) =>
    mailboxes.map(({ displayName, emailAddress, id }) => ({
      email: emailAddress,
      id,
      name: displayName,
    }))
  );
};

export const getMcpConsentForRequest = async (
  request: Request,
  authorizationRequest: string
) => {
  const user = await getSessionUserForRequest(request);
  return {
    consent:
      user === null || user.needsOnboarding
        ? null
        : await getMcpConsentRequest(
            authorizationRequest,
            user.id,
            listMcpConsentMailboxes
          ),
    user,
  };
};
