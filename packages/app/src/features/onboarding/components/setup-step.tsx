import { CheckmarkCircle02Icon } from "@hugeicons/core-free-icons";
import { GoogleLogo } from "@quieter/app/components/google-logo";
import { mailFeatures } from "@quieter/app/env";
import type { OnboardingIntentId } from "@quieter/app/features/onboarding/domain/onboarding-intents";
import { partitionMailDomains } from "@quieter/app/features/onboarding/domain/onboarding-playbooks";
import type { OnboardingMailDomain } from "@quieter/app/features/onboarding/domain/onboarding-playbooks";
import { RegisterDomainForm } from "@quieter/app/features/settings/components/organization-settings/register-domain-dialog";
import { BILLING_FEATURES } from "@quieter/billing/plans";
import type { RouterOutputs } from "@quieter/orpc";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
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
import { TextFieldInput } from "@quieter/ui/text-field";
import { useState } from "react";

import { StepReveal } from "./step-reveal";

type OnboardingState = NonNullable<RouterOutputs["onboarding"]["getState"]>;
type DomainPurpose = Exclude<OnboardingIntentId, "gmail">;

export type OnboardingBillingState =
  | "active"
  | "checking"
  | "confirming"
  | "existing"
  | "ready"
  | "unavailable";

const purposeTitles: Record<DomainPurpose, string> = {
  api: mailFeatures.mcp ? "API and MCP sending" : "API sending",
  custom: "Custom inboxes",
};

const addDomainActions = {
  api: { label: "Add sending domain", mode: "send_only" },
  custom: { label: "Add inbox domain", mode: "send_and_receive" },
} as const;

const billingActionLabels: Record<
  Exclude<OnboardingBillingState, "active">,
  string
> = {
  checking: "Checking setup…",
  confirming: "Confirming billing…",
  existing: "Manage billing",
  ready: "Set up billing",
  unavailable: "Retry billing check",
};

// Rules only between sections, whichever of them are present.
const sectionStackClassName =
  "space-y-5 *:not-first:border-t *:not-first:border-border *:not-first:pt-5";

const SetupRow = ({
  action,
  details,
  done = false,
  title,
}: {
  action?: React.ReactNode;
  details?: string[];
  done?: boolean;
  title: string;
}) => (
  <div className="flex min-h-10 items-center gap-3">
    <div className="min-w-0 flex-1">
      <h2 className="flex items-center gap-1.5 text-body font-medium text-fg">
        {title}
        {done ? (
          <>
            <Icon icon={CheckmarkCircle02Icon} size={14} tone="success" />
            <span className="sr-only">Ready</span>
          </>
        ) : null}
      </h2>
      {details?.map((detail) => (
        <p className="text-body-sm wrap-anywhere text-muted-fg" key={detail}>
          {detail}
        </p>
      ))}
    </div>
    {action}
  </div>
);

const CreateMailboxForm = ({
  domains,
  isCreating,
  onCreate,
}: {
  domains: OnboardingMailDomain[];
  isCreating: boolean;
  onCreate: (emailAddress: string, onCreated: () => void) => void;
}) => {
  const [localPart, setLocalPart] = useState("");
  const [selectedDomain, setSelectedDomain] = useState<string>();
  const domain = selectedDomain ?? domains[0]?.domain ?? "";
  const trimmedLocalPart = localPart.trim();
  const canCreate = trimmedLocalPart !== "" && domain !== "" && !isCreating;

  return (
    <form
      action={() => {
        if (canCreate) {
          onCreate(`${trimmedLocalPart}@${domain}`, () => {
            setLocalPart("");
          });
        }
      }}
      className="space-y-2"
    >
      <InputGroup>
        <TextFieldInput
          aria-label="Mailbox address"
          chrome="attached"
          onChange={(event) => {
            setLocalPart(event.currentTarget.value.replaceAll(/[@\s]/gu, ""));
          }}
          placeholder="support"
          value={localPart}
        />
        <InputAddon aria-hidden>@</InputAddon>
        <Select
          items={domains.map((item) => ({
            label: item.domain,
            value: item.domain,
          }))}
          onValueChange={(value) => {
            setSelectedDomain(value ?? undefined);
          }}
          value={domain}
        >
          <SelectTrigger
            aria-label="Mailbox domain"
            size="sm"
            variant="attached"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {domains.map((item) => (
              <SelectItem key={item.id} value={item.domain}>
                {item.domain}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </InputGroup>
      <Button
        disabled={!canCreate}
        fullWidth
        pending={isCreating}
        type="submit"
        variant="secondary"
      >
        Create mailbox
      </Button>
    </form>
  );
};

/**
 * The one place that unlocks or adds a domain. Loading, unpaid, paid and error
 * states share the same button row and note, so resolving them never moves the
 * page.
 */
const AddDomainSection = ({
  billingState,
  domainsStatus,
  isOpeningBilling,
  onBillingAction,
  onRetryDomains,
  organizationId,
  purposes,
}: {
  billingState: OnboardingBillingState;
  domainsStatus: "error" | "loading" | "ready";
  isOpeningBilling: boolean;
  onBillingAction: () => void;
  onRetryDomains: () => void;
  organizationId: string;
  purposes: DomainPurpose[];
}) => {
  const [registeringPurpose, setRegisteringPurpose] =
    useState<DomainPurpose | null>(null);
  const registering =
    registeringPurpose !== null && purposes.includes(registeringPurpose)
      ? registeringPurpose
      : null;

  const renderAction = () => {
    if (domainsStatus === "error") {
      return (
        <Button fullWidth onClick={onRetryDomains} variant="secondary">
          Retry
        </Button>
      );
    }
    const state = domainsStatus === "loading" ? "checking" : billingState;
    if (state !== "active") {
      const label = billingActionLabels[state];
      return (
        <Button
          fullWidth
          onClick={onBillingAction}
          pending={
            state === "checking" || state === "confirming" || isOpeningBilling
          }
          pendingLabel={isOpeningBilling ? "Opening billing…" : label}
          variant="secondary"
        >
          {label}
        </Button>
      );
    }
    if (registering !== null) {
      return (
        <RegisterDomainForm
          fixedMode={addDomainActions[registering].mode}
          key={registering}
          onCancel={() => {
            setRegisteringPurpose(null);
          }}
          onCreated={() => {
            setRegisteringPurpose(null);
          }}
          organizationId={organizationId}
        />
      );
    }
    return (
      <ActionFooter>
        {purposes.map((purpose) => (
          <Button
            key={purpose}
            onClick={() => {
              setRegisteringPurpose(purpose);
            }}
            variant="secondary"
          >
            {purposes.length === 1
              ? "Add a domain"
              : addDomainActions[purpose].label}
          </Button>
        ))}
      </ActionFooter>
    );
  };

  return (
    <div className="space-y-3">
      <SetupRow
        action={
          mailFeatures.billing && (
            <Pill size="xs" tone="neutral">
              {BILLING_FEATURES.organizationDomains.requirementLabel}
            </Pill>
          )
        }
        details={[
          purposes.length === 1
            ? purposeTitles[purposes[0] ?? "api"]
            : `${purposeTitles.api}, custom inboxes`,
        ]}
        title="Your domain"
      />
      {renderAction()}
      {domainsStatus === "error" && (
        <p className="min-h-8 text-caption text-destructive" role="alert">
          Could not load your domains.
        </p>
      )}
      {domainsStatus !== "error" && mailFeatures.billing && (
        <p className="min-h-8 text-caption text-muted-fg">
          Sending pauses when your credits run out. You can add more in Billing.
        </p>
      )}
    </div>
  );
};

const DomainSetup = ({
  canFinish,
  domains,
  isCreatingMailbox,
  managedMailboxes,
  onCreateMailbox,
  onFinishInConsole,
  purposes,
  ...addDomain
}: Omit<
  React.ComponentProps<typeof AddDomainSection>,
  "domainsStatus" | "purposes"
> & {
  canFinish: boolean;
  domains: OnboardingMailDomain[];
  domainsStatus: "error" | "loading" | "ready";
  isCreatingMailbox: boolean;
  managedMailboxes: OnboardingState["managedMailboxes"];
  onCreateMailbox: (emailAddress: string, onCreated: () => void) => void;
  onFinishInConsole: (view: "domains" | "api-keys") => void;
  purposes: DomainPurpose[];
}) => {
  const {
    pendingReceiving,
    pendingSending,
    verifiedReceiving,
    verifiedSending,
  } = partitionMailDomains(domains);
  const matches = {
    api: { pending: pendingSending, verified: verifiedSending },
    custom: { pending: pendingReceiving, verified: verifiedReceiving },
  };
  const pendingPurposes = purposes.filter(
    (purpose) =>
      matches[purpose].verified.length === 0 &&
      matches[purpose].pending.length > 0
  );
  const missingPurposes = purposes.filter(
    (purpose) =>
      matches[purpose].verified.length === 0 &&
      matches[purpose].pending.length === 0
  );
  const pendingNames = [
    ...new Set(
      pendingPurposes.flatMap((purpose) =>
        matches[purpose].pending.map(({ domain }) => domain)
      )
    ),
  ];
  const [firstPending] = pendingPurposes;

  return (
    <>
      {purposes.includes("api") && verifiedSending.length > 0 ? (
        <SetupRow
          action={
            <Button
              disabled={!canFinish}
              onClick={() => {
                onFinishInConsole("api-keys");
              }}
              size="sm"
              variant="secondary"
            >
              Finish and create key
            </Button>
          }
          details={verifiedSending.map(({ domain }) => domain)}
          done
          title={purposeTitles.api}
        />
      ) : null}
      {purposes.includes("custom") && verifiedReceiving.length > 0 ? (
        <div className="space-y-3">
          <SetupRow
            details={managedMailboxes.map(({ emailAddress }) => emailAddress)}
            done={managedMailboxes.length > 0}
            title={purposeTitles.custom}
          />
          <CreateMailboxForm
            domains={verifiedReceiving}
            isCreating={isCreatingMailbox}
            onCreate={onCreateMailbox}
          />
        </div>
      ) : null}
      {firstPending === undefined ? null : (
        <SetupRow
          action={
            <Button
              disabled={!canFinish}
              onClick={() => {
                onFinishInConsole("domains");
              }}
              size="sm"
              variant="secondary"
            >
              Finish and verify
            </Button>
          }
          details={[
            `${pendingNames.join(", ")} ${pendingNames.length === 1 ? "needs" : "need"} DNS`,
          ]}
          title={
            pendingPurposes.length === 1
              ? purposeTitles[firstPending]
              : "Your domain"
          }
        />
      )}
      {missingPurposes.length > 0 ? (
        <AddDomainSection {...addDomain} purposes={missingPurposes} />
      ) : null}
    </>
  );
};

export const SetupStep = ({
  adminTeamName,
  domainSetup,
  gmailMailboxes,
  isConnectingGmail,
  needsTeam,
  onConnectGmail,
  selectedIntents,
  teamName,
}: {
  /** Set when only an admin of this team can manage its domains. */
  adminTeamName: string | undefined;
  domainSetup: Omit<
    React.ComponentProps<typeof DomainSetup>,
    "organizationId" | "purposes"
  > & { organizationId: string | null };
  gmailMailboxes: OnboardingState["gmailMailboxes"];
  isConnectingGmail: boolean;
  needsTeam: boolean;
  onConnectGmail: () => void;
  selectedIntents: OnboardingIntentId[];
  /** Shown when the user belongs to several teams. */
  teamName: string | undefined;
}) => {
  if (needsTeam) {
    return (
      <StepReveal index={2}>
        <p className="text-center text-body-sm text-muted-fg">
          Go back and choose a team first.
        </p>
      </StepReveal>
    );
  }

  const purposes = (["api", "custom"] as const).filter((purpose) =>
    selectedIntents.includes(purpose)
  );
  const { organizationId } = domainSetup;
  const firstSectionIndex = teamName === undefined ? 2 : 3;
  const renderDomains = () => {
    if (organizationId === null) {
      return (
        <SetupRow
          details={["Finish setup, then add a domain in Console."]}
          title="Your domain"
        />
      );
    }
    if (adminTeamName !== undefined) {
      return (
        <SetupRow
          details={[`Ask an admin of ${adminTeamName} to add a domain.`]}
          title="Your domain"
        />
      );
    }
    return (
      <DomainSetup
        {...domainSetup}
        organizationId={organizationId}
        purposes={purposes}
      />
    );
  };

  return (
    <>
      {teamName === undefined ? null : (
        <StepReveal className="mb-5" index={2}>
          <p className="text-center text-body-sm text-muted-fg">{teamName}</p>
        </StepReveal>
      )}
      <div className={sectionStackClassName}>
        {selectedIntents.includes("gmail") ? (
          <StepReveal index={firstSectionIndex}>
            <SetupRow
              action={
                <Button
                  disabled={isConnectingGmail}
                  onClick={onConnectGmail}
                  size="sm"
                  variant="secondary"
                >
                  {gmailMailboxes.length > 0 ? (
                    "Add another"
                  ) : (
                    <>
                      <GoogleLogo className="size-3.5" />
                      Connect
                    </>
                  )}
                </Button>
              }
              details={gmailMailboxes.map(({ emailAddress }) => emailAddress)}
              done={gmailMailboxes.length > 0}
              title="Gmail"
            />
          </StepReveal>
        ) : null}
        {purposes.length > 0 ? (
          <StepReveal
            className={sectionStackClassName}
            index={firstSectionIndex + 1}
          >
            {renderDomains()}
          </StepReveal>
        ) : null}
      </div>
    </>
  );
};
