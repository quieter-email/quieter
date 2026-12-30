"use client";

import { mailFeatures } from "@quieter/app/env";
import { AgentInboxesView } from "@quieter/app/features/settings/components/organization-settings/agent-inboxes-view";
import { ApiKeysView } from "@quieter/app/features/settings/components/organization-settings/api-keys-view";
import { DivisionsView } from "@quieter/app/features/settings/components/organization-settings/divisions-view";
import {
  fullOrganizationQueryOptions,
  canUpdateSettingsTeam,
  hasOrganizationPermission,
  membershipRefreshOptions,
  normalizeOrganizationRole,
} from "@quieter/app/features/settings/components/organization-settings/domain";
import type { OrganizationSummary } from "@quieter/app/features/settings/components/organization-settings/domain";
import { DomainDetailView } from "@quieter/app/features/settings/components/organization-settings/domain-detail-view";
import { DomainsView } from "@quieter/app/features/settings/components/organization-settings/domains-view";
import { MailDeliveryView } from "@quieter/app/features/settings/components/organization-settings/mail-delivery-view";
import { MailSuppressionsView } from "@quieter/app/features/settings/components/organization-settings/mail-suppressions-view";
import { MailboxDefaultsView } from "@quieter/app/features/settings/components/organization-settings/mailbox-defaults-view";
import { MembersView } from "@quieter/app/features/settings/components/organization-settings/members-view";
import { OrganizationBillingView } from "@quieter/app/features/settings/components/organization-settings/organization-billing-view";
import { OrganizationDangerView } from "@quieter/app/features/settings/components/organization-settings/organization-danger-view";
import { OrganizationFormDialog } from "@quieter/app/features/settings/components/organization-settings/organization-form-dialog";
import {
  SettingsCard,
  SettingsErrorState,
  SettingsPageHeader,
  SettingsRow,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import { SettingsPageLoading } from "@quieter/app/features/settings/components/settings-page-loading";
import {
  getTeamBilling,
  hasOrganizationAiAccess,
  userBillingQueryOptions,
} from "@quieter/app/features/settings/domain/billing";
import type { OrganizationSettingsView } from "@quieter/app/features/settings/domain/organization-settings-view";
import { getBlockingQueryError } from "@quieter/app/lib/orpc-errors";
import { useQuery } from "@tanstack/react-query";

import { PictureSettingsRow } from "../picture-settings-row";
import { TeamEnvironmentRow } from "./team-environment";
import type { TeamEnvironment } from "./team-environment";

export const OrganizationDetailView = ({
  consoleMode = false,
  domainId,
  environment,
  onBackToList,
  onBackToOrganization,
  onOpenDomains,
  onOpenDomain,
  organization,
  userId,
  view,
}: {
  consoleMode?: boolean;
  domainId: string;
  environment?: TeamEnvironment;
  onBackToList: () => void;
  onBackToOrganization: () => void;
  onOpenDomains: () => void;
  onOpenDomain: (domainId: string) => void;
  organization: OrganizationSummary;
  userId: string;
  view: OrganizationSettingsView;
}) => {
  const details = useQuery({
    ...fullOrganizationQueryOptions(organization.id),
    ...(view === "members" ? membershipRefreshOptions : {}),
  });
  const fullOrganization = details.data;
  const fullOrganizationError = getBlockingQueryError(details);
  const billingQuery = useQuery({
    ...userBillingQueryOptions(),
    enabled: mailFeatures.managed,
  });
  const { data: billing, isPending: isBillingPending } = billingQuery;
  const { isError: isBillingError, isSuccess: isBillingSuccess } = billingQuery;
  const activeMember =
    fullOrganization?.members.find((member) => member.userId === userId) ??
    null;
  const activeRole =
    activeMember && normalizeOrganizationRole(activeMember.role);
  const canCancelInvitations = hasOrganizationPermission(activeRole, {
    invitation: ["cancel"],
  });
  const canDeleteOrganization = hasOrganizationPermission(activeRole, {
    organization: ["delete"],
  });
  const canInviteMembers =
    mailFeatures.authMail &&
    hasOrganizationPermission(activeRole, {
      invitation: ["create"],
    });
  const canRemoveMembers = hasOrganizationPermission(activeRole, {
    member: ["delete"],
  });
  const canUpdateMemberRole = hasOrganizationPermission(activeRole, {
    member: ["update"],
  });
  const canUpdateOrganization = canUpdateSettingsTeam(activeMember?.role);
  const teamBilling = getTeamBilling(billing, organization.id);
  const billingAccessUnknown =
    isBillingError || teamBilling?.isAvailable === false;
  const canUseTeamFeatures =
    isBillingSuccess && teamBilling?.hasAccess === true;

  if (details.isPending) {
    return <SettingsPageLoading label="Loading team" />;
  }

  if (fullOrganizationError) {
    return (
      <SettingsErrorState
        message={fullOrganizationError.message ?? "Could not load team."}
        onRetry={() => {
          void details.refetch();
        }}
      />
    );
  }

  if (!fullOrganization) {
    return <p className="text-body text-muted-fg">Team not found.</p>;
  }

  if (view === "members") {
    return (
      <MembersView
        activeMember={activeMember}
        permissions={{
          canCancelInvitations,
          canInviteMembers,
          canRemoveMembers,
          canUpdateMemberRole,
        }}
        onBack={onBackToOrganization}
        organization={fullOrganization}
      />
    );
  }

  if (view === "mailbox-defaults") {
    return (
      <MailboxDefaultsView
        canManage={canUpdateOrganization}
        hasAutomationAccess={
          isBillingSuccess && hasOrganizationAiAccess(billing, organization.id)
        }
        organizationId={organization.id}
      />
    );
  }

  if (view === "domains") {
    if (domainId) {
      return (
        <DomainDetailView
          billingAccessUnknown={billingAccessUnknown}
          billingPending={isBillingPending}
          canManageDomains={canUpdateOrganization}
          canUseOrganizationDomains={canUseTeamFeatures}
          domainId={domainId}
          onBack={onOpenDomains}
          organization={fullOrganization}
        />
      );
    }
    return (
      <DomainsView
        billingAccessUnknown={billingAccessUnknown}
        billingPending={isBillingPending}
        canManageDomains={canUpdateOrganization}
        canUseOrganizationDomains={canUseTeamFeatures}
        onBack={onBackToOrganization}
        onOpenDomain={onOpenDomain}
        organization={fullOrganization}
      />
    );
  }

  if (view === "divisions") {
    return (
      <DivisionsView
        canManageDivisions={canUpdateOrganization}
        members={fullOrganization.members}
        organization={fullOrganization}
      />
    );
  }

  if (view === "api-keys") {
    const billingError = getBlockingQueryError(billingQuery);
    if (billingError) {
      return (
        <SettingsErrorState
          message="Could not load billing access."
          onRetry={() => {
            void billingQuery.refetch();
          }}
        />
      );
    }
    return (
      <ApiKeysView
        billingAccessUnknown={billingAccessUnknown}
        billingPending={isBillingPending}
        canManageApiKeys={canUpdateOrganization}
        canUseOrganizationApiKeys={canUseTeamFeatures}
        onBack={onBackToOrganization}
        organization={fullOrganization}
      />
    );
  }

  if (view === "agent-inboxes") {
    return canUpdateOrganization ? (
      <AgentInboxesView
        key={organization.id}
        organizationId={organization.id}
      />
    ) : (
      <p className="text-body text-muted-fg">
        Only admins and owners can manage agent inboxes.
      </p>
    );
  }

  if (view === "suppressions") {
    return (
      <MailSuppressionsView
        canViewSuppressions={canUpdateOrganization}
        onBack={onBackToOrganization}
        organization={fullOrganization}
      />
    );
  }

  if (view === "delivery") {
    return (
      <MailDeliveryView
        canManage={canUpdateOrganization}
        key={fullOrganization.id}
        onBack={onBackToOrganization}
        organization={fullOrganization}
        transactionalOnly={consoleMode}
      />
    );
  }

  if (view === "billing") {
    return (
      <OrganizationBillingView
        billing={teamBilling}
        billingAccessUnknown={billingAccessUnknown}
        billingPending={isBillingPending}
        canManageOrganizationMailUsage={canUpdateOrganization}
        canUseOrganizationMail={canUseTeamFeatures}
        onBack={onBackToOrganization}
        organizationId={organization.id}
        organizationName={fullOrganization.name}
      />
    );
  }

  return (
    <div className={settingsSurfaceVariants({ variant: "page" })}>
      <SettingsPageHeader
        action={
          canUpdateOrganization ? (
            <OrganizationFormDialog organization={fullOrganization} />
          ) : null
        }
        title="General"
      />
      <SettingsCard>
        {mailFeatures.objectStorage && canUpdateOrganization && (
          <PictureSettingsRow
            key={fullOrganization.id}
            name={fullOrganization.name}
            target={{ kind: "team", organizationId: fullOrganization.id }}
          />
        )}
        <SettingsRow title="Team name">
          <div className="wrap-anywhere">{fullOrganization.name}</div>
        </SettingsRow>
        <SettingsRow title="Team address">
          <div className="wrap-anywhere">{fullOrganization.slug}</div>
        </SettingsRow>
        {environment && (
          <TeamEnvironmentRow
            organizationId={organization.id}
            status={environment}
          />
        )}
      </SettingsCard>
      <OrganizationDangerView
        activeRole={activeRole}
        canDeleteOrganization={canDeleteOrganization}
        fullOrganization={fullOrganization}
        onBack={onBackToOrganization}
        onLeftOrDeleted={onBackToList}
      />
    </div>
  );
};
