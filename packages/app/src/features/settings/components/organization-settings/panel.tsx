"use client";

import { OrganizationDetailView } from "@quieter/app/features/settings/components/organization-settings/organization-detail-view";
import { OrganizationsListView } from "@quieter/app/features/settings/components/organization-settings/organizations-list-view";
import {
  SettingsLoadingState,
  SettingsPageHeader,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import { authClient } from "@quieter/app/lib/auth";
import { settingsRouteApi } from "@quieter/app/lib/route-apis";
import { useOrderedOrganizations } from "@quieter/app/lib/use-ordered-organizations";
import { Button } from "@quieter/ui/button";
import { Surface } from "@quieter/ui/surface";
import { Text } from "@quieter/ui/text";
import { TooltipGroup } from "@quieter/ui/tooltip";
import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";

export const OrganizationSettingsPanel = () => {
  const navigate = useNavigate({
    from: "/settings",
  });
  const {
    domainConnect,
    domainId,
    invitationId,
    organizationId,
    organizationView,
  } = settingsRouteApi.useSearch();
  const sessionState = authClient.useSession();
  const organizationsState = useOrderedOrganizations();
  const organizations = organizationsState.data ?? [];
  const userId = sessionState.data?.user.id ?? "";
  const loadError = organizationsState.error ?? sessionState.error;
  const selectedOrganization = organizations.find(
    (organization) => organization.id === organizationId
  );

  const navigateToOrganizationsList = () => {
    void navigate({
      search: (previous) => ({
        ...previous,
        domainId: "",
        invitationId: undefined,
        organizationId: "",
        organizationView: "overview",
      }),
      to: ".",
    });
  };

  const navigateToOrganization = (nextOrganizationId: string) => {
    void navigate({
      search: (previous) => ({
        ...previous,
        domainId: "",
        invitationId: undefined,
        organizationId: nextOrganizationId,
        organizationView: "overview",
        tab: "organization",
      }),
      to: ".",
    });
  };

  const navigateToDomains = () => {
    void navigate({
      search: (previous) => ({
        ...previous,
        domainId: "",
        organizationView: "domains",
      }),
      to: ".",
    });
  };

  const navigateToDomain = (nextDomainId: string) => {
    void navigate({
      search: (previous) => ({
        ...previous,
        domainId: nextDomainId,
        organizationView: "domains",
      }),
      to: ".",
    });
  };

  const navigateToOrganizationOverview = () => {
    void navigate({
      search: (previous) => ({
        ...previous,
        domainId: "",
        organizationView: "overview",
      }),
      to: ".",
    });
  };

  let panelContent: ReactNode = null;
  if (organizationId === undefined || organizationId === "") {
    panelContent = (
      <OrganizationsListView
        error={
          loadError?.message ??
          (loadError ? "Could not load teams." : undefined)
        }
        invitationId={invitationId}
        isPending={organizationsState.isPending || sessionState.isPending}
        onSelectOrganization={navigateToOrganization}
        organizations={organizations}
      />
    );
  } else if (organizationsState.isPending || sessionState.isPending) {
    panelContent = (
      <SettingsLoadingState className="min-h-48" label="Loading teams" />
    );
  } else if (loadError) {
    panelContent = (
      <Text tone="destructive">
        {loadError.message ?? "Could not load teams."}
      </Text>
    );
  } else if (selectedOrganization) {
    panelContent = (
      <OrganizationDetailView
        key={`${selectedOrganization.id}:${organizationView}`}
        domainId={domainId}
        onBackToList={navigateToOrganizationsList}
        onBackToOrganization={navigateToOrganizationOverview}
        onOpenDomains={navigateToDomains}
        onOpenDomain={navigateToDomain}
        organization={selectedOrganization}
        userId={userId}
        view={organizationView}
      />
    );
  } else {
    panelContent = (
      <div className={settingsSurfaceVariants({ variant: "page" })}>
        <SettingsPageHeader title="Team unavailable">
          This team has been removed or your account no longer has access.
        </SettingsPageHeader>
        <Button
          onClick={navigateToOrganizationsList}
          size="sm"
          variant="outline"
        >
          Back to Teams &amp; invitations
        </Button>
      </div>
    );
  }

  return (
    <TooltipGroup>
      <div className="space-y-6">
        {domainConnect === "error" &&
        (!domainId ||
          (!selectedOrganization && !organizationsState.isPending)) ? (
          <Surface>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Text tone="destructive">
                One-click DNS setup could not be completed. Open the domain in
                team settings to try again or add the records manually.
              </Text>
              <Button
                onClick={() => {
                  void navigate({
                    replace: true,
                    search: (previous) => ({
                      ...previous,
                      domainConnect: undefined,
                    }),
                    to: ".",
                  });
                }}
                size="sm"
                variant="secondary"
              >
                Dismiss
              </Button>
            </div>
          </Surface>
        ) : null}
        {panelContent}
      </div>
    </TooltipGroup>
  );
};
