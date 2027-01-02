"use client";

import { Loading03Icon, Refresh01Icon } from "@hugeicons/core-free-icons";
import { clientEnv } from "@quieter/app/env";
import { BillingAccessNotice } from "@quieter/app/features/settings/components/organization-settings/billing-access-notice";
import type { FullOrganization } from "@quieter/app/features/settings/components/organization-settings/domain";
import { DomainDangerSection } from "@quieter/app/features/settings/components/organization-settings/domain-danger-section";
import {
  DomainStatusSummary,
  DomainDnsSetupSection,
} from "@quieter/app/features/settings/components/organization-settings/domain-dns-setup";
import {
  DomainMailModeSection,
  DomainCatchAllSection,
  DomainDeliverySection,
} from "@quieter/app/features/settings/components/organization-settings/domain-mail-routing";
import { getDomainVerificationStatus } from "@quieter/app/features/settings/components/organization-settings/domain-status";
import type { DomainDetail } from "@quieter/app/features/settings/components/organization-settings/domain-status";
import {
  getOrganizationDomainConnectQueryKey,
  getOrganizationMailDomainsQueryKey,
  isOptionalDnsPurpose,
  isProviderLagCheck,
  organizationDomainConnectQueryOptions,
  organizationMailDomainQueryOptions,
} from "@quieter/app/features/settings/components/organization-settings/mail-domains";
import { MutedActionButton } from "@quieter/app/features/settings/components/organization-settings/settings-row";
import {
  SettingsCard,
  SettingsLoadingState,
  SettingsPageHeader,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import { toastError } from "@quieter/app/lib/error-toast";
import { getMailboxesQueryKey } from "@quieter/app/lib/mailboxes-query";
import { orpc } from "@quieter/app/lib/orpc";
import { openExternalUrl } from "@quieter/app/runtime";
import { BILLING_FEATURES } from "@quieter/billing/plans";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { Surface } from "@quieter/ui/surface";
import { toast } from "@quieter/ui/toast";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useState } from "react";

const dateFormatter = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
});

const formatDate = (value: Date | string | null) => {
  if (value === null || value === undefined) {
    return "Not yet";
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : dateFormatter.format(date);
};

const getManageReason = ({
  billingAccessUnknown,
  billingPending,
  canManageDomains,
  canUseOrganizationDomains,
}: {
  billingAccessUnknown: boolean;
  billingPending: boolean;
  canManageDomains: boolean;
  canUseOrganizationDomains: boolean;
}) => {
  if (billingPending) {
    return "Loading billing access…";
  }
  if (billingAccessUnknown) {
    return "Could not load billing access.";
  }
  if (!canUseOrganizationDomains) {
    return `Managing domains requires ${BILLING_FEATURES.organizationDomains.requirementLabel} billing.`;
  }
  if (!canManageDomains) {
    return "Only admins and owners can manage team domains.";
  }
  return null;
};

const getDomainConnectBannerClass = (domainConnect: string) => {
  if (domainConnect === "verified") {
    return "text-success";
  }
  if (domainConnect === "needs_dns") {
    return "text-fg";
  }
  return "text-destructive";
};

const getDomainConnectMessage = (domainConnect: string) => {
  if (domainConnect === "verified") {
    return "One-click setup completed and DNS is verified.";
  }
  if (domainConnect === "needs_dns") {
    return "The provider flow returned. DNS still needs time or manual correction.";
  }
  if (domainConnect === "canceled") {
    return "One-click setup was canceled. You can retry safely.";
  }
  return "One-click setup could not be completed. Manual setup remains available.";
};

const configureIncomingMail = (domain: DomainDetail) =>
  clientEnv.VITE_QUIETER_SELF_HOST_MANAGED === "true" &&
  domain.mode === "send_and_receive";

const DomainHeader = ({
  domain,
  domainConnect,
  manageReason,
  onDismissDomainConnect,
  onVerify,
  verifyPending,
}: {
  domain: DomainDetail;
  domainConnect: string | undefined;
  manageReason: string | null;
  onDismissDomainConnect: () => void;
  onVerify: () => void;
  verifyPending: boolean;
}) => (
  <>
    <SettingsPageHeader
      action={
        manageReason === null ? (
          <Button
            disabled={verifyPending}
            onClick={onVerify}
            size="sm"
            variant="outline"
          >
            <Icon
              aria-hidden
              animation={verifyPending ? "spin" : undefined}
              icon={verifyPending ? Loading03Icon : Refresh01Icon}
            />
            {configureIncomingMail(domain)
              ? "Verify and set up routing"
              : "Verify now"}
          </Button>
        ) : (
          <MutedActionButton
            icon={<Icon aria-hidden icon={Refresh01Icon} />}
            label="Verify"
            reason={manageReason}
          />
        )
      }
      title={domain.domain}
    >
      Registered {formatDate(domain.createdAt)}
    </SettingsPageHeader>

    {domainConnect === undefined ? null : (
      <Surface>
        <div
          className={cn(
            "@container flex flex-col gap-3 text-body @sm:flex-row @sm:items-center @sm:justify-between",
            getDomainConnectBannerClass(domainConnect)
          )}
        >
          <span>{getDomainConnectMessage(domainConnect)}</span>
          <Button
            className="self-start @sm:self-auto"
            onClick={onDismissDomainConnect}
            size="sm"
            variant="secondary"
          >
            Dismiss
          </Button>
        </div>
      </Surface>
    )}
  </>
);

export const DomainDetailView = ({
  onBack,
  billingAccessUnknown,
  billingPending,
  canManageDomains,
  canUseOrganizationDomains,
  domainId,
  organization,
}: {
  billingAccessUnknown: boolean;
  billingPending: boolean;
  canManageDomains: boolean;
  canUseOrganizationDomains: boolean;
  domainId: string;
  onBack: () => void;
  organization: FullOrganization;
}) => {
  const navigate = useNavigate({ from: "/console" });
  const domainConnect = useSearch({
    from: "/_app/console",
    select: (search) => search.domainConnect,
  });
  const queryClient = useQueryClient();
  const [removeOpen, setRemoveOpen] = useState(false);
  const { data, error, isError, isPending } = useQuery(
    organizationMailDomainQueryOptions(organization.id, domainId)
  );
  const domain = data?.domain;
  const { data: domainConnectAvailability, isPending: isDomainConnectPending } =
    useQuery({
      ...organizationDomainConnectQueryOptions(organization.id, domainId),
      enabled: !!domain && clientEnv.VITE_QUIETER_SELF_HOST_MANAGED !== "true",
    });
  const domainQueries = {
    queryKey: getOrganizationMailDomainsQueryKey(organization.id),
  };
  const verifyMutation = useMutation({
    ...orpc.mailDomains.checkSetup.mutationOptions(),
    mutationKey: ["mail-domains", organization.id, domainId, "verify"],
    onSuccess: async (result) => {
      await queryClient.invalidateQueries(domainQueries);
      if (result.status === "verified") {
        toast.success("Domain checks passed.");
      } else {
        toast.info("Review the domain checks for details.");
      }
    },
  });
  const updateModeMutation = useMutation({
    ...orpc.mailDomains.updateMode.mutationOptions(),
    mutationKey: ["mail-domains", organization.id, domainId, "mode"],
    onSuccess: async ({ mode }) => {
      await queryClient.invalidateQueries(domainQueries);
      toast.success(
        mode === "send_and_receive"
          ? "Mail mode updated. Add and verify the incoming MX record."
          : "Incoming mail disabled."
      );
    },
  });
  const invalidateCatchAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: orpc.mail.listDomainCatchAllTargets.queryOptions({
          input: { domainId, organizationId: organization.id },
        }).queryKey,
      }),
      queryClient.invalidateQueries({
        queryKey: orpc.mail.listManagedMailboxAdministration.queryOptions({
          input: { organizationId: organization.id },
        }).queryKey,
      }),
      queryClient.invalidateQueries({
        queryKey: ["mail", "managed-mailbox-details"],
      }),
      queryClient.invalidateQueries(domainQueries),
    ]);
  };
  const setCatchAllMutation = useMutation({
    ...orpc.mailDomains.setCatchAll.mutationOptions(),
    mutationKey: ["mail-domains", organization.id, domainId, "catch-all"],
    onSuccess: async () => {
      await invalidateCatchAll();
      toast.success("Whole-domain inbox updated.");
    },
  });
  const createCatchAllMutation = useMutation({
    ...orpc.mail.createManagedMailbox.mutationOptions(),
    onError: (mutationError) => {
      toastError(mutationError, {
        boundary: "domain-settings",
        fallback: "Could not create a mailbox.",
      });
    },
    onSuccess: async () => {
      await Promise.all([
        invalidateCatchAll(),
        queryClient.invalidateQueries({ queryKey: getMailboxesQueryKey() }),
      ]);
      toast.success("Whole-domain mailbox created.");
    },
  });
  const startDomainConnectMutation = useMutation({
    ...orpc.mailDomains.startDomainConnect.mutationOptions(),
    mutationKey: getOrganizationDomainConnectQueryKey(
      organization.id,
      domainId
    ),
    onSuccess: async ({ authorizationUrl }) => {
      await openExternalUrl(authorizationUrl);
    },
  });
  const removeMutation = useMutation({
    ...orpc.mailDomains.remove.mutationOptions(),
    mutationKey: ["mail-domains", organization.id, domainId, "remove"],
    onSuccess: async () => {
      await queryClient.invalidateQueries(domainQueries);
      setRemoveOpen(false);
      toast.success("Domain removed.");
      onBack();
    },
  });

  if (isPending) {
    return <SettingsLoadingState className="min-h-48" label="Loading domain" />;
  }
  if (isError || !domain) {
    return (
      <SettingsCard>
        <div
          className={cn(
            settingsSurfaceVariants({ variant: "body" }),
            "text-body text-destructive"
          )}
        >
          {error?.message ?? "Domain not found."}
        </div>
      </SettingsCard>
    );
  }

  const dnsChecks =
    domain.lastCheckResult?.checks.filter(
      (check) => (check.recordName ?? "") !== ""
    ) ?? [];
  const requiredDnsRecords = domain.requiredDnsRecords.filter(
    (record) => record.required && !isOptionalDnsPurpose(record.purpose)
  );
  const requiredDnsChecks = dnsChecks.filter((check) =>
    requiredDnsRecords.some(
      (record) =>
        record.name === check.recordName && record.purpose === check.purpose
    )
  );
  const passingRecords = requiredDnsChecks.filter((check) => check.ok).length;
  const totalRecords = requiredDnsRecords.length;
  const remainingRecords = Math.max(0, totalRecords - passingRecords);
  const sendingChecks =
    domain.lastCheckResult?.checks.filter((check) =>
      isProviderLagCheck(check.purpose)
    ) ?? [];
  const verifiedSendingChecks = sendingChecks.filter(
    (check) => check.ok
  ).length;
  const sendingReady =
    domain.outboundStatus === "verified" &&
    (sendingChecks.length === 0 ||
      verifiedSendingChecks === sendingChecks.length);
  const status = getDomainVerificationStatus({
    domain,
    passingRecords,
    remainingRecords,
    sendingReady,
    totalRecords,
  });
  const manageReason = getManageReason({
    billingAccessUnknown,
    billingPending,
    canManageDomains,
    canUseOrganizationDomains,
  });

  const handleVerifyDomain = () => {
    verifyMutation.mutate(
      {
        configureReceiving: configureIncomingMail(domain),
        domainId,
        organizationId: organization.id,
      },
      {
        onError: (mutationError) => {
          toastError(mutationError, {
            boundary: "domain-settings",
            fallback: "Could not verify domain.",
          });
        },
      }
    );
  };

  const handleStartDomainConnect = () => {
    startDomainConnectMutation.mutate(
      { domainId, organizationId: organization.id },
      {
        onError: (mutationError) => {
          toastError(mutationError, {
            boundary: "domain-settings",
            fallback: "Could not start one-click setup.",
          });
        },
      }
    );
  };

  const handleDismissDomainConnect = async () => {
    try {
      await navigate({
        replace: true,
        search: (previous) => ({
          ...previous,
          domainConnect: undefined,
        }),
        to: ".",
      });
    } catch {
      /* navigation errors are surfaced elsewhere */
    }
  };

  const handleRemoveDomain = () => {
    removeMutation.mutate(
      { domainId, organizationId: organization.id },
      {
        onError: (mutationError) => {
          toastError(mutationError, {
            boundary: "domain-settings",
            fallback: "Could not remove domain.",
          });
        },
      }
    );
  };

  return (
    <div className={settingsSurfaceVariants({ variant: "page" })}>
      {!billingPending &&
        !billingAccessUnknown &&
        !canUseOrganizationDomains && (
          <BillingAccessNotice organizationId={organization.id} />
        )}
      <DomainHeader
        domain={domain}
        domainConnect={domainConnect}
        manageReason={manageReason}
        onDismissDomainConnect={() => {
          void handleDismissDomainConnect();
        }}
        onVerify={handleVerifyDomain}
        verifyPending={verifyMutation.isPending}
      />
      <DomainStatusSummary
        domain={domain}
        passingRecords={passingRecords}
        sendingReady={sendingReady}
        status={status}
        totalRecords={totalRecords}
      />
      <DomainDnsSetupSection
        availability={domainConnectAvailability}
        dnsChecks={dnsChecks}
        domain={domain}
        isDomainConnectPending={isDomainConnectPending}
        manageReason={manageReason}
        onStartDomainConnect={handleStartDomainConnect}
        startDomainConnectPending={startDomainConnectMutation.isPending}
      />
      <DomainMailModeSection
        blockedReason={data.modeChangeBlockedReason}
        domain={domain}
        domainId={domainId}
        manageReason={manageReason}
        organizationId={organization.id}
        updateModeMutation={updateModeMutation}
      />
      <DomainCatchAllSection
        catchAll={data.catchAll}
        createCatchAllMutation={createCatchAllMutation}
        domainId={domainId}
        domainName={domain.domain}
        incomingReady={domain.inboundStatus === "verified"}
        canDisable={canManageDomains}
        manageReason={manageReason}
        organizationId={organization.id}
        setCatchAllMutation={setCatchAllMutation}
      />
      <DomainDeliverySection dnsChecks={dnsChecks} />
      <DomainDangerSection
        data={data}
        domain={domain}
        manageReason={
          canManageDomains
            ? null
            : "Only admins and owners can remove team domains."
        }
        onRemove={handleRemoveDomain}
        removeMutation={removeMutation}
        removeOpen={removeOpen}
        setRemoveOpen={setRemoveOpen}
      />
    </div>
  );
};
