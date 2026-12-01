import type { OrganizationMailDomain } from "@quieter/app/features/settings/components/organization-settings/mail-domains";

export type OnboardingMailDomain = Pick<
  OrganizationMailDomain,
  "domain" | "id" | "inboundStatus" | "outboundStatus"
>;

export type MailDomainPartitions = {
  pendingReceiving: OnboardingMailDomain[];
  pendingSending: OnboardingMailDomain[];
  verifiedReceiving: OnboardingMailDomain[];
  verifiedSending: OnboardingMailDomain[];
};

export const partitionMailDomains = (
  domains: OnboardingMailDomain[]
): MailDomainPartitions => ({
  pendingReceiving: domains.filter(
    (domain) =>
      domain.inboundStatus !== null && domain.inboundStatus !== "verified"
  ),
  pendingSending: domains.filter(
    (domain) => domain.outboundStatus !== "verified"
  ),
  verifiedReceiving: domains.filter(
    (domain) => domain.inboundStatus === "verified"
  ),
  verifiedSending: domains.filter(
    (domain) => domain.outboundStatus === "verified"
  ),
});
