import { authClient } from "@quieter/app/lib/auth";
import {
  ORGANIZATION_API_KEY_CONFIG_ID,
  ORGANIZATION_API_KEY_MIN_EXPIRATION_DAYS,
} from "@quieter/auth/organization-api-key";
import { rethrowClassified } from "@quieter/orpc-client/client-errors";
import { queryOptions } from "@tanstack/react-query";

export const getOrganizationApiKeysQueryKey = (organizationId: string) =>
  ["organization-api-keys", organizationId] as const;

export const organizationApiKeysQueryOptions = (organizationId: string) =>
  queryOptions({
    meta: { clearOnAccessLoss: true },
    queryFn: async () => {
      const response = await authClient.apiKey.list({
        query: {
          configId: ORGANIZATION_API_KEY_CONFIG_ID,
          organizationId,
          sortBy: "createdAt",
          sortDirection: "desc",
        },
      });

      if (response.error) {
        return rethrowClassified(response.error, "Could not load API keys.");
      }

      return response.data;
    },
    queryKey: getOrganizationApiKeysQueryKey(organizationId),
    staleTime: 30_000,
  });

export type OrganizationApiKey = {
  createdAt: Date;
  enabled: boolean;
  expiresAt: Date | null;
  id: string;
  lastRequest: Date | null;
  name: string | null;
  prefix: string | null;
  start: string | null;
};

export const getKeyResetOptions = (apiKey: OrganizationApiKey) => {
  if (!apiKey.enabled) {
    return { reason: "This key is disabled. Create a new key instead." };
  }
  if (apiKey.expiresAt === null) {
    return { expiresIn: null, reason: null };
  }
  const expiresIn = Math.floor(
    (new Date(apiKey.expiresAt).getTime() - Date.now()) / 1000
  );
  if (
    !Number.isFinite(expiresIn) ||
    expiresIn < ORGANIZATION_API_KEY_MIN_EXPIRATION_DAYS * 86_400
  ) {
    return {
      reason:
        "Reset requires at least one day remaining. Create a new key instead.",
    };
  }
  return { expiresIn, reason: null };
};
