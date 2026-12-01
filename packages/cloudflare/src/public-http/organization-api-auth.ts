import {
  ORGANIZATION_API_KEY_CONFIG_ID,
  ORGANIZATION_API_KEY_RATE_LIMIT,
} from "@quieter/auth/organization-api-key";
import { consumeRateLimit } from "@quieter/orpc/abuse-protection";
import { tooManyApiRequests } from "@quieter/orpc/http-rate-limits";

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
  const apiKey = /^Bearer +(?<key>\S+)$/iu.exec(
    request.headers.get("authorization")?.trim() ?? ""
  )?.groups?.key;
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
    verifiedApiKey.key.configId !== ORGANIZATION_API_KEY_CONFIG_ID
  ) {
    return unauthorized();
  }

  const policy = ORGANIZATION_API_KEY_RATE_LIMIT;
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
