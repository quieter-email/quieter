import { rpc } from "@quieter/app/lib/orpc";
import type { RouterOutputs } from "@quieter/orpc";
import { queryOptions } from "@tanstack/react-query";

export type OrganizationMailDomain =
  RouterOutputs["mailDomains"]["list"]["domains"][number];
export type OrganizationMailDomainStatus = OrganizationMailDomain["status"];
export type OrganizationMailDomainDnsRecord =
  OrganizationMailDomain["requiredDnsRecords"][number];
export type OrganizationMailDomainDetail = RouterOutputs["mailDomains"]["get"];

export const getOrganizationMailDomainsQueryKey = (organizationId: string) =>
  ["mail-domains", organizationId] as const;

export const organizationMailDomainsQueryOptions = (organizationId: string) =>
  queryOptions({
    queryFn: async () => await rpc.mailDomains.list({ organizationId }),
    queryKey: getOrganizationMailDomainsQueryKey(organizationId),
    staleTime: 30_000,
  });

export const getOrganizationMailDomainQueryKey = (
  organizationId: string,
  domainId: string
) => ["mail-domains", organizationId, domainId] as const;

export const getOrganizationDomainConnectQueryKey = (
  organizationId: string,
  domainId: string
) => ["mail-domains", organizationId, domainId, "domain-connect"] as const;

export const organizationMailDomainQueryOptions = (
  organizationId: string,
  domainId: string
) =>
  queryOptions({
    queryFn: async () =>
      await rpc.mailDomains.get({ domainId, organizationId }),
    queryKey: getOrganizationMailDomainQueryKey(organizationId, domainId),
    staleTime: 15_000,
  });

export const organizationDomainConnectQueryOptions = (
  organizationId: string,
  domainId: string
) =>
  queryOptions({
    queryFn: async () =>
      await rpc.mailDomains.getDomainConnectAvailability({
        domainId,
        organizationId,
      }),
    queryKey: getOrganizationDomainConnectQueryKey(organizationId, domainId),
    staleTime: 60_000,
  });

export const formatMailDomainStatus = (
  status: OrganizationMailDomainStatus
) => {
  if (status === "verified") {
    return "Verified";
  }
  if (status === "pending_dns") {
    return "Needs DNS";
  }
  return "Check failed";
};

export const isProviderLagCheck = (purpose: string) =>
  purpose === "ses_identity" || purpose === "ses_mail_from";

export const isOptionalDnsPurpose = (purpose: string) => purpose === "dmarc";

export const resolveMailDomainVerified = (
  domain: Pick<OrganizationMailDomain, "inboundStatus" | "outboundStatus">
) =>
  domain.outboundStatus === "verified" &&
  (domain.inboundStatus === null || domain.inboundStatus === "verified");
