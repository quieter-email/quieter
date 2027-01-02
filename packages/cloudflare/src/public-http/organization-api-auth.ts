import { hasOrganizationDeploymentAccess } from "@quieter/auth/deployment-access";
import {
  ORGANIZATION_API_KEY_CONFIG_ID,
  ORGANIZATION_API_KEY_RATE_LIMIT,
} from "@quieter/auth/organization-api-key";
import { serverEnv } from "@quieter/env/server";
import { readApiBearerToken } from "@quieter/mail/public-api";
import { consumeRateLimit } from "@quieter/orpc/abuse-protection";
import { isTeamActive } from "@quieter/orpc/gmail-live/team";
import {
  isSystemMailRequest,
  SYSTEM_MAIL_RATE_LIMIT,
  tooManyApiRequests,
} from "@quieter/orpc/http-rate-limits";

const unauthorized = () =>
  Response.json(
    { code: "invalid_api_key", error: "Unauthorized" },
    {
      headers: {
        "www-authenticate": 'Bearer realm="quieter-transactional-mail"',
      },
      status: 401,
    }
  );

export const authorizeOrganizationApiKey = async (
  request: Request,
  options: { checkBilling?: boolean } = {}
): Promise<{ organizationId: string } | Response> => {
  if (
    serverEnv.QUIETER_SELF_HOSTED === true &&
    serverEnv.QUIETER_SELF_HOST_MANAGED !== true
  ) {
    return Response.json(
      {
        code: "api_access_inactive",
        error: "Transactional mail API is not enabled on this deployment.",
      },
      { status: 403 }
    );
  }
  const apiKey = readApiBearerToken(request.headers);
  if (apiKey === undefined) {
    return unauthorized();
  }

  const [{ auth }, { organizationHasBillingFeature }] = await Promise.all([
    import("@quieter/auth"),
    import("@quieter/orpc/organization-mail"),
  ]);
  const verifiedApiKey = await auth.api.verifyApiKey({
    body: {
      configId: ORGANIZATION_API_KEY_CONFIG_ID,
      key: apiKey,
    },
  });

  if (
    !verifiedApiKey.valid ||
    verifiedApiKey.key === null ||
    verifiedApiKey.key === undefined ||
    verifiedApiKey.key.configId !== ORGANIZATION_API_KEY_CONFIG_ID ||
    !(await hasOrganizationDeploymentAccess(verifiedApiKey.key.referenceId)) ||
    !(await isTeamActive(verifiedApiKey.key.referenceId))
  ) {
    return unauthorized();
  }

  const policy = isSystemMailRequest(request.headers)
    ? SYSTEM_MAIL_RATE_LIMIT
    : ORGANIZATION_API_KEY_RATE_LIMIT;
  const result = await consumeRateLimit({
    ...policy,
    key: `transactional-api-key:${verifiedApiKey.key.id}`,
  });
  if (!result.allowed) {
    return tooManyApiRequests({ policy, result });
  }

  if (options.checkBilling === false) {
    return { organizationId: verifiedApiKey.key.referenceId };
  }
  const hasAccess = await organizationHasBillingFeature({
    feature: "organizationApiKeys",
    organizationId: verifiedApiKey.key.referenceId,
  });
  if (!hasAccess) {
    return Response.json(
      {
        code: "api_access_inactive",
        error: "This team's plan does not include transactional API access.",
      },
      { status: 403 }
    );
  }

  return { organizationId: verifiedApiKey.key.referenceId };
};
