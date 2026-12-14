"use client";

import {
  Add01Icon,
  ArrowLeft01Icon,
  CheckmarkCircle01Icon,
  Globe02Icon,
  Loading03Icon,
  Mail01Icon,
  Wallet02Icon,
} from "@hugeicons/core-free-icons";
import { BillingProductCard } from "@quieter/app/features/settings/components/billing-product-card";
import { organizationMailDomainsQueryOptions } from "@quieter/app/features/settings/components/organization-settings/mail-domains";
import type { OrganizationMailDomain } from "@quieter/app/features/settings/components/organization-settings/mail-domains";
import { RegisterDomainDialog } from "@quieter/app/features/settings/components/organization-settings/register-domain-dialog";
import {
  getTeamBilling,
  normalizeBillingProduct,
  USER_BILLING_QUERY_KEY,
  userBillingQueryOptions,
} from "@quieter/app/features/settings/domain/billing";
import { authClient } from "@quieter/app/lib/auth";
import { toastError } from "@quieter/app/lib/error-toast";
import { getMailboxesQueryKey } from "@quieter/app/lib/mailboxes-query";
import { orpc } from "@quieter/app/lib/orpc";
import { openExternalUrl } from "@quieter/app/runtime";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { InputAddon, InputGroup } from "@quieter/ui/input-group";
import { Pill } from "@quieter/ui/pill";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { Text } from "@quieter/ui/text";
import { TextFieldInput } from "@quieter/ui/text-field";
import { toast } from "@quieter/ui/toast";
import { WorkspaceSection } from "@quieter/ui/workspace-section";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

type FirstRunOrganization = {
  id: string;
  mailboxes: { provider: "gmail" | "managed" }[];
  name: string;
};

const setupSteps = [
  { icon: Wallet02Icon, id: "billing", label: "Billing" },
  { icon: Globe02Icon, id: "domain", label: "Domain" },
  { icon: Mail01Icon, id: "mailbox", label: "Mailbox" },
] as const;

const getOrganizationName = (
  organizations: FirstRunOrganization[],
  organizationId: string
) =>
  organizations.find((organization) => organization.id === organizationId)
    ?.name ?? "Organization";

type BillingProduct = ReturnType<typeof normalizeBillingProduct>;

const FirstRunSetupHeader = ({
  onBack,
  onOrganizationChange,
  organizationId,
  organizations,
}: {
  onBack: () => void;
  onOrganizationChange: (organizationId: string) => void;
  organizationId: string;
  organizations: FirstRunOrganization[];
}) => (
  <div className="flex flex-col gap-4 border-b border-border p-5 @3xl:flex-row @3xl:items-start @3xl:justify-between">
    <div>
      <Button className="mb-3 -ml-2" onClick={onBack} size="sm" variant="ghost">
        <Icon aria-hidden icon={ArrowLeft01Icon} />
        Back
      </Button>
      <Text as="h1" size="lg" weight="medium">
        Create a mailbox
      </Text>
      <Text className="mt-1 max-w-2xl" size="sm" tone="muted">
        Use your own domain to send and receive email.
      </Text>
    </div>
    <Select
      items={organizations.map((organization) => ({
        label: organization.name,
        value: organization.id,
      }))}
      onValueChange={(value) => {
        onOrganizationChange(value ?? "");
      }}
      value={organizationId}
    >
      <SelectTrigger aria-label="Organization" className="w-full @3xl:w-60">
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        {organizations.map((organization) => (
          <SelectItem key={organization.id} value={organization.id}>
            {organization.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  </div>
);

const FirstRunSetupNavigation = ({
  stepStatus,
}: {
  stepStatus: Record<(typeof setupSteps)[number]["id"], boolean>;
}) => (
  <nav className="border-b border-border p-4 @3xl:border-r @3xl:border-b-0">
    <div className="grid grid-cols-2 gap-2 @3xl:grid-cols-1">
      {setupSteps.map((step) => (
        <div
          className={cn(
            "flex items-center gap-2 rounded-md px-3 py-2 text-body",
            {
              "bg-muted text-muted-fg": !stepStatus[step.id],
              "bg-success/15 text-success": stepStatus[step.id],
            }
          )}
          key={step.id}
        >
          <Icon
            aria-hidden

            icon={stepStatus[step.id] ? CheckmarkCircle01Icon : step.icon}
          />
          <span>{step.label}</span>
        </div>
      ))}
    </div>
  </nav>
);

const FirstRunBillingStep = ({
  canManageBilling,
  currentProduct,
  hasManagedAccess,
  isBillingPending,
  isCheckoutPending,
  isStartingCheckout,
  needsAccountBilling,
  onCheckout,
  organizationName,
}: {
  canManageBilling: boolean;
  currentProduct: BillingProduct;
  hasManagedAccess: boolean;
  isBillingPending: boolean;
  isCheckoutPending: boolean;
  isStartingCheckout: (product: "managed" | "pro") => boolean;
  needsAccountBilling: boolean;
  onCheckout: (product: "managed" | "pro") => void;
  organizationName: string;
}) => {
  let accessContent = (
    <div className="grid gap-3 @5xl:grid-cols-2">
      {(["managed", "pro"] as const).map((product) => (
        <BillingProductCard
          canChoose={canManageBilling}
          currentProduct={currentProduct}
          isAnyCheckoutPending={isCheckoutPending}
          isStartingCheckout={isStartingCheckout(product)}
          key={product}
          onCheckout={() => {
            onCheckout(product);
          }}
          productId={product}
        />
      ))}
    </div>
  );
  if (hasManagedAccess) {
    accessContent = (
      <p className="inline-flex items-center gap-2 text-body text-success">
        <Icon aria-hidden icon={CheckmarkCircle01Icon} />
        Managed mail is active for this team.
      </p>
    );
  } else if (!canManageBilling) {
    accessContent = (
      <p className="text-body text-muted-fg">
        Ask the team billing owner to set up their account plan.
      </p>
    );
  } else if (needsAccountBilling) {
    accessContent = (
      <Button
        nativeButton={false}
        render={<Link to="/settings" search={{ tab: "billing" }} />}
        size="sm"
      >
        Open personal billing
      </Button>
    );
  }
  const content = isBillingPending ? (
    <p className="inline-flex items-center gap-2 text-body text-muted-fg">
      <Icon aria-hidden animation="spin" icon={Loading03Icon} />
      Loading billing…
    </p>
  ) : (
    accessContent
  );

  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-body font-medium text-fg">
          1. Choose managed access
        </h2>
        <p className="mt-1 text-body text-muted-fg">
          Managed mail for {organizationName} uses a Managed or Pro plan from
          the team billing account. One plan and usage balance cover the teams
          that account pays for.
        </p>
      </div>
      {content}
    </section>
  );
};

const FirstRunDomainStep = ({
  hasManagedAccess,
  onCreated,
  organizationId,
  verifiedDomains,
}: {
  hasManagedAccess: boolean;
  onCreated: (domainId: string) => void;
  organizationId: string;
  verifiedDomains: OrganizationMailDomain[];
}) => {
  const content =
    verifiedDomains.length > 0 ? (
      <div className="flex flex-wrap items-center gap-2">
        {verifiedDomains.map((verifiedDomain) => (
          <Pill key={verifiedDomain.id} tone="success">
            {verifiedDomain.domain}
          </Pill>
        ))}
        <RegisterDomainDialog
          forMailbox
          onCreated={onCreated}
          organizationId={organizationId}
        >
          <Icon aria-hidden icon={Add01Icon} />
          Add another
        </RegisterDomainDialog>
      </div>
    ) : (
      <RegisterDomainDialog
        forMailbox
        onCreated={onCreated}
        organizationId={organizationId}
      >
        <Icon aria-hidden icon={Globe02Icon} />
        Register domain
      </RegisterDomainDialog>
    );

  return (
    <section className="space-y-3 border-t border-border pt-5">
      <div>
        <h2 className="text-body font-medium text-fg">2. Verify your domain</h2>
        <p className="mt-1 text-body text-muted-fg">
          Add a domain so quieter can create managed mailboxes for your
          addresses.
        </p>
      </div>
      {hasManagedAccess ? (
        content
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled size="sm" type="button">
            <Icon aria-hidden icon={Globe02Icon} />
            Register domain
          </Button>
          <p className="text-body text-muted-fg">
            Choose billing before verifying a domain.
          </p>
        </div>
      )}
    </section>
  );
};

const FirstRunMailboxStep = ({
  createPending,
  domain,
  hasManagedAccess,
  hasManagedMailbox,
  isDomainsPending,
  localPart,
  onCreate,
  onLocalPartChange,
  onSelectedDomainChange,
  selectedDomain,
  verifiedDomains,
}: {
  createPending: boolean;
  domain: string;
  hasManagedAccess: boolean;
  hasManagedMailbox: boolean;
  isDomainsPending: boolean;
  localPart: string;
  onCreate: () => void;
  onLocalPartChange: (value: string) => void;
  onSelectedDomainChange: (value: string | undefined) => void;
  selectedDomain: string;
  verifiedDomains: OrganizationMailDomain[];
}) => (
  <section className="space-y-3 border-t border-border pt-5">
    <div>
      <h2 className="text-body font-medium text-fg">
        3. Create a managed mailbox
      </h2>
      <p className="mt-1 text-body text-muted-fg">
        Start with an address like support@yourdomain.com.
      </p>
    </div>
    {hasManagedMailbox ? (
      <p className="inline-flex items-center gap-2 text-body text-success">
        <Icon aria-hidden icon={CheckmarkCircle01Icon} />
        This organization already has a managed mailbox.
      </p>
    ) : (
      <div className="flex flex-wrap items-center gap-3">
        <InputGroup className="w-full max-w-md" surface="page">
          <TextFieldInput
            aria-label="Managed mailbox local part"
            chrome="attached"
            onChange={(event) => {
              onLocalPartChange(
                event.currentTarget.value.replaceAll(/[@\s]/gu, "")
              );
            }}
            placeholder="support"
            value={localPart}
          />
          <InputAddon aria-hidden>@</InputAddon>
          {verifiedDomains.length > 0 ? (
            <Select
              items={verifiedDomains.map((verifiedDomain) => ({
                label: verifiedDomain.domain,
                value: verifiedDomain.domain,
              }))}
              onValueChange={(value) => {
                onSelectedDomainChange(value ?? undefined);
              }}
              value={selectedDomain}
            >
              <SelectTrigger
                aria-label="Managed mailbox domain"
                size="sm"
                variant="attached"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                {verifiedDomains.map((verifiedDomain) => (
                  <SelectItem
                    key={verifiedDomain.id}
                    value={verifiedDomain.domain}
                  >
                    {verifiedDomain.domain}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <span className="px-2.5 text-body text-muted-fg">
              {isDomainsPending ? "loading…" : "verified domain"}
            </span>
          )}
        </InputGroup>
        <Button
          disabled={
            !hasManagedAccess ||
            localPart.trim() === "" ||
            domain === "" ||
            createPending
          }
          onClick={onCreate}
          size="sm"
          type="button"
        >
          {createPending && (
            <Icon aria-hidden animation="spin" icon={Loading03Icon} />
          )}
          Create mailbox
        </Button>
      </div>
    )}
  </section>
);

export const FirstRunManagedMailSetup = ({
  onBack,
  organizations,
}: {
  onBack: () => void;
  organizations: FirstRunOrganization[];
}) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const authOrganizations = authClient.useListOrganizations().data;
  const organizationNames = new Map(
    (authOrganizations ?? []).map((organization) => [
      organization.id,
      organization.name,
    ])
  );
  const selectableOrganizations = organizations.map((organization) => ({
    ...organization,
    name: organizationNames.get(organization.id) ?? organization.name,
  }));
  const [organizationId, setOrganizationId] = useState(
    selectableOrganizations[0]?.id ?? ""
  );
  const [localPart, setLocalPart] = useState("");
  const selectedOrganization = selectableOrganizations.find(
    (organization) => organization.id === organizationId
  );
  const organizationName = getOrganizationName(
    selectableOrganizations,
    organizationId
  );
  const { data: billing, isPending: isBillingPending } = useQuery(
    userBillingQueryOptions()
  );
  const teamBilling = getTeamBilling(billing, organizationId);
  const currentProduct = normalizeBillingProduct(teamBilling?.product);
  const hasManagedAccess = teamBilling?.hasAccess === true;
  const canManageBilling = teamBilling?.canManageBilling === true;
  const { data: domainsData, isPending: isDomainsPending } = useQuery({
    ...organizationMailDomainsQueryOptions(organizationId),
    enabled: organizationId.length > 0,
  });
  const verifiedDomains = (domainsData?.domains ?? []).filter(
    (domain) => domain.inboundStatus === "verified"
  );
  const [selectedDomain, setSelectedDomain] = useState<string | undefined>();
  const domain = selectedDomain ?? verifiedDomains[0]?.domain ?? "";
  const hasManagedMailbox =
    selectedOrganization?.mailboxes.some(
      (mailbox) => mailbox.provider === "managed"
    ) === true;
  const trimmedLocalPart = localPart.trim();
  const returnTo = useLocation({ select: (location) => location.href });
  const openRegisteredDomain = (domainId: string) => {
    void navigate({
      search: {
        domainId,
        from: returnTo,
        organizationId,
        organizationView: "domains",
        tab: "organization",
      },
      to: "/settings",
    });
  };
  const checkoutMutation = useMutation({
    ...orpc.billing.createCheckout.mutationOptions(),
    onError: (error) => {
      toastError(error, {
        boundary: "billing",
        fallback: "Could not start checkout.",
      });
    },
    onSuccess: async (result) => {
      void queryClient.invalidateQueries({ queryKey: USER_BILLING_QUERY_KEY });
      await openExternalUrl(result.checkoutUrl);
    },
  });
  const createMailboxMutation = useMutation({
    ...orpc.mail.createManagedMailbox.mutationOptions(),
    mutationKey: ["first-run", "managed-mailbox", organizationId],
    onSuccess: async () => {
      setLocalPart("");
      await queryClient.invalidateQueries({ queryKey: getMailboxesQueryKey() });
      toast.success("Managed mailbox created.");
    },
  });
  const stepStatus = {
    billing: hasManagedAccess,
    domain: verifiedDomains.length > 0,
    mailbox: hasManagedMailbox,
  } satisfies Record<(typeof setupSteps)[number]["id"], boolean>;

  return (
    <WorkspaceSection
      className="@container mx-auto h-full w-full max-w-5xl lg:max-h-[calc(100dvh-4rem)]"
      layout="surface"
    >
      <FirstRunSetupHeader
        onBack={onBack}
        onOrganizationChange={(nextOrganizationId) => {
          setOrganizationId(nextOrganizationId);
          setSelectedDomain(undefined);
        }}
        organizationId={organizationId}
        organizations={selectableOrganizations}
      />

      <div className="grid min-h-0 flex-1 overflow-hidden @3xl:grid-cols-[15rem_minmax(0,1fr)]">
        <FirstRunSetupNavigation stepStatus={stepStatus} />

        <div className="min-h-0 space-y-6 overflow-y-auto p-5">
          <FirstRunBillingStep
            canManageBilling={canManageBilling}
            currentProduct={currentProduct}
            hasManagedAccess={hasManagedAccess}
            isBillingPending={isBillingPending}
            isCheckoutPending={checkoutMutation.isPending}
            isStartingCheckout={(product) =>
              checkoutMutation.isPending &&
              checkoutMutation.variables?.product === product
            }
            needsAccountBilling={
              (billing?.account.subscription ?? null) !== null ||
              (teamBilling?.subscription ?? null) !== null
            }
            onCheckout={(product) => {
              checkoutMutation.mutate({
                organizationId,
                product,
              });
            }}
            organizationName={organizationName}
          />

          <FirstRunDomainStep
            hasManagedAccess={hasManagedAccess}
            onCreated={openRegisteredDomain}
            organizationId={organizationId}
            verifiedDomains={verifiedDomains}
          />

          <FirstRunMailboxStep
            createPending={createMailboxMutation.isPending}
            domain={domain}
            hasManagedAccess={hasManagedAccess}
            hasManagedMailbox={hasManagedMailbox}
            isDomainsPending={isDomainsPending}
            localPart={localPart}
            onCreate={() => {
              createMailboxMutation.mutate(
                {
                  emailAddress: `${trimmedLocalPart}@${domain}`,
                  grants: [],
                  organizationId,
                },
                {
                  onError: (error) => {
                    toastError(error, {
                      boundary: "onboarding",
                      fallback: "Could not create managed mailbox.",
                    });
                  },
                }
              );
            }}
            onLocalPartChange={setLocalPart}
            onSelectedDomainChange={setSelectedDomain}
            selectedDomain={domain}
            verifiedDomains={verifiedDomains}
          />
        </div>
      </div>
    </WorkspaceSection>
  );
};
