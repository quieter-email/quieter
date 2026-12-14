import { authClient } from "@quieter/app/lib/auth";
import { rethrowClassified } from "@quieter/app/lib/orpc-errors";
import { ORGANIZATION_API_KEY_CONFIG_ID } from "@quieter/auth/organization-api-key";
import { queryOptions } from "@tanstack/react-query";

export const getOrganizationApiKeysQueryKey = (organizationId: string) =>
  ["organization-api-keys", organizationId] as const;

export const organizationApiKeysQueryOptions = (organizationId: string) =>
  queryOptions({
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
