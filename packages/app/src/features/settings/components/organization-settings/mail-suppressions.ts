import { rpc } from "@quieter/app/lib/orpc";
import { queryOptions } from "@tanstack/react-query";

const MAIL_SUPPRESSIONS_LIMIT = 100;

export const getOrganizationMailSuppressionsQueryKey = (
  organizationId: string
) => ["organization", organizationId, "mail-suppressions"] as const;

export const getOrganizationMailSuppressionAuditQueryKey = (
  organizationId: string
) => ["organization", organizationId, "mail-suppression-audit"] as const;

export const organizationMailSuppressionsQueryOptions = (
  organizationId: string,
  recipient?: string
) =>
  queryOptions({
    queryFn: async ({ signal }) =>
      await rpc.organization.listMailRecipientSuppressions(
        { limit: MAIL_SUPPRESSIONS_LIMIT, organizationId, recipient },
        { signal }
      ),
    queryKey: [
      ...getOrganizationMailSuppressionsQueryKey(organizationId),
      recipient ?? null,
    ],
    staleTime: 30_000,
  });

export const organizationMailSuppressionAuditQueryOptions = (
  organizationId: string
) =>
  queryOptions({
    queryFn: async ({ signal }) =>
      await rpc.organization.listMailSuppressionAudit(
        { limit: MAIL_SUPPRESSIONS_LIMIT, organizationId },
        { signal }
      ),
    queryKey: getOrganizationMailSuppressionAuditQueryKey(organizationId),
    staleTime: 30_000,
  });
