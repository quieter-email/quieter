"use client";

import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  CheckmarkCircle02Icon,
  Globe02Icon,
  Key02Icon,
  Mail01Icon,
} from "@hugeicons/core-free-icons";
import { AuthLayout } from "@quieter/app/components/auth-layout";
import { GoogleLogo } from "@quieter/app/components/google-logo";
import { PublicSiteLink } from "@quieter/app/components/public-site-link";
import { getAppFlyInMotion } from "@quieter/app/features/motion/app-motion";
import {
  isOnboardingIntentId,
  loadStoredOnboardingIntents,
  ONBOARDING_INTENT_OPTIONS,
} from "@quieter/app/features/onboarding/domain/onboarding-intents";
import type { OnboardingIntentId } from "@quieter/app/features/onboarding/domain/onboarding-intents";
import { partitionMailDomains } from "@quieter/app/features/onboarding/domain/onboarding-playbooks";
import type { OnboardingMailDomain } from "@quieter/app/features/onboarding/domain/onboarding-playbooks";
import { BillingCheckoutResultNotice } from "@quieter/app/features/settings/components/billing-checkout-result";
import { hasOrganizationRole } from "@quieter/app/features/settings/components/organization-settings/domain";
import { organizationMailDomainsQueryOptions } from "@quieter/app/features/settings/components/organization-settings/mail-domains";
import { RegisterDomainForm } from "@quieter/app/features/settings/components/organization-settings/register-domain-dialog";
import {
  getTeamBilling,
  USER_BILLING_QUERY_KEY,
  userBillingQueryOptions,
} from "@quieter/app/features/settings/domain/billing";
import { signOutSession } from "@quieter/app/lib/auth";
import { toastError } from "@quieter/app/lib/error-toast";
import { openGoogleAccountLink } from "@quieter/app/lib/google-account-link";
import { getMailboxesQueryKey } from "@quieter/app/lib/mailboxes-query";
import { orpc } from "@quieter/app/lib/orpc";
import { isWorkspaceStart } from "@quieter/app/route-search";
import { appRuntime, openExternalUrl } from "@quieter/app/runtime";
import { purgeAuthorizedSessionUser } from "@quieter/app/session-user";
import { BILLING_FEATURES } from "@quieter/billing/plans";
import { DOCS_ORIGIN, TERMS_VERSION } from "@quieter/env/public";
import type { RouterOutputs } from "@quieter/orpc";
import { starterMailActions } from "@quieter/orpc/mail-agent/contracts";
import type { StarterMailActionId } from "@quieter/orpc/mail-agent/contracts";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button, buttonVariants } from "@quieter/ui/button";
import { Checkbox, CheckboxIndicator } from "@quieter/ui/checkbox";
import { cn } from "@quieter/ui/cn";
import { Field, FieldLabel } from "@quieter/ui/field";
import { Icon } from "@quieter/ui/icon";
import { Input } from "@quieter/ui/input";
import { InputAddon, InputGroup } from "@quieter/ui/input-group";
import { Pill } from "@quieter/ui/pill";
import { FlowProgress } from "@quieter/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { TextFieldInput } from "@quieter/ui/text-field";
import { toast } from "@quieter/ui/toast";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, useNavigate, useRouter } from "@tanstack/react-router";
import type { HistoryState } from "@tanstack/react-router";
import { domAnimation, LazyMotion, m, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  loadOnboardingDraft,
  storeOnboardingDraft,
} from "../domain/onboarding-draft";
import type { OnboardingDraft } from "../domain/onboarding-draft";
import { StarterActionsStep } from "./starter-actions-step";

const onboardingRouteApi = getRouteApi("/_app/onboarding");

type OnboardingState = NonNullable<RouterOutputs["onboarding"]["getState"]>;

const onboardingStepNumbers = { about: 1, actions: 3, setup: 2 } as const;
type OnboardingStepId = keyof typeof onboardingStepNumbers;

const ConnectedAddressList = ({
  mailboxes,
}: {
  mailboxes: { emailAddress: string; id: string }[];
}) => (
  <ul className="space-y-1">
    {mailboxes.map((mailbox) => (
      <li
        className="flex min-w-0 items-center gap-2 text-body-sm text-fg"
        key={mailbox.id}
      >
        <Icon
          aria-hidden
          size={14}
          tone="success"

          icon={CheckmarkCircle02Icon}
        />
        <span className="min-w-0 break-all">{mailbox.emailAddress}</span>
      </li>
    ))}
  </ul>
);

const PlaybookCard = ({
  children,
  icon,
  requirement,
  state,
  title,
}: {
  children: React.ReactNode;
  icon: React.ComponentProps<typeof Icon>["icon"];
  requirement?: string;
  state: "done" | "todo";
  title: string;
}) => (
  <section
    className={cn("rounded-lg p-4", {
      "bg-success/15": state === "done",
    })}
  >
    <div className="flex items-center gap-2">
      <Icon
        aria-hidden
        tone={state === "done" ? "success" : "muted"}
        icon={state === "done" ? CheckmarkCircle02Icon : icon}
      />
      <h3 className="text-body font-medium text-fg">{title}</h3>
      {requirement === undefined ? null : (
        <Pill size="xs" tone="neutral">
          {requirement}
        </Pill>
      )}
    </div>
    <div className="mt-3">{children}</div>
  </section>
);

const TermsConsent = ({
  accepted,
  onAcceptedChange,
}: {
  accepted: boolean;
  onAcceptedChange: (next: boolean) => void;
}) => (
  <label
    className="flex items-start gap-3 text-body-sm text-muted-fg"
    htmlFor="onboarding-terms"
  >
    <Checkbox
      checked={accepted}
      className="mt-0.5"
      id="onboarding-terms"
      onCheckedChange={onAcceptedChange}
    >
      <CheckboxIndicator />
    </Checkbox>
    <span>
      I agree to the{" "}
      <PublicSiteLink
        className="text-fg underline"
        href="/terms"
        target="_blank"
      >
        Terms of Service
      </PublicSiteLink>{" "}
      and{" "}
      <PublicSiteLink
        className="text-fg underline"
        href="/privacy"
        target="_blank"
      >
        Privacy Policy
      </PublicSiteLink>
      .
      <span className="mt-1 block text-caption">
        AI providers may keep inputs and replies to prevent abuse. You can opt
        out in Settings.
      </span>
    </span>
  </label>
);

type OnboardingBillingState = "checking" | "existing" | "ready" | "unavailable";

const billingActionLabel: Record<OnboardingBillingState, string> = {
  checking: "Checking billing…",
  existing: "Manage billing",
  ready: `Set up ${BILLING_FEATURES.organizationDomains.requirementLabel} account billing`,
  unavailable: "Retry billing check",
};

const PlaybookBillingAction = ({
  billingState,
  fixedMode,
  hasManagedBilling,
  isUpgrading,
  onUpgrade,
  organizationId,
}: {
  billingState: OnboardingBillingState;
  fixedMode: "send_and_receive" | "send_only";
  hasManagedBilling: boolean;
  isUpgrading: boolean;
  onUpgrade: () => void;
  organizationId: string | null;
}) => {
  const [registering, setRegistering] = useState(false);
  if (organizationId === null) {
    return (
      <p className="text-micro text-muted-fg">
        Finish setup first, then add a domain in Console.
      </p>
    );
  }

  if (!hasManagedBilling) {
    return (
      <>
        {billingState === "ready" && (
          <p className="text-body-sm text-muted-fg">
            Managed mail uses monthly credits. Sending pauses when they run out
            unless you enable overage within your spending limits.
          </p>
        )}
        <Button
          disabled={isUpgrading || billingState === "checking"}
          onClick={onUpgrade}
          pending={isUpgrading}
          pendingLabel="Opening checkout…"
          size="sm"
          type="button"
          variant="secondary"
        >
          {billingActionLabel[billingState]}
        </Button>
      </>
    );
  }

  if (registering) {
    return (
      <RegisterDomainForm
        fixedMode={fixedMode}
        onCancel={() => {
          setRegistering(false);
        }}
        onCreated={() => {
          setRegistering(false);
        }}
        organizationId={organizationId}
      />
    );
  }
  return (
    <Button
      onClick={() => {
        setRegistering(true);
      }}
      size="sm"
      type="button"
    >
      <Icon aria-hidden icon={Globe02Icon} />
      Add a domain
    </Button>
  );
};

const DomainStatusNote = ({
  count,
  onContinue,
  canFinish,
}: {
  count: number;
  onContinue: () => void;
  canFinish: boolean;
}) => (
  <div className="space-y-2">
    <p className="flex items-center gap-2 text-body-sm text-muted-fg">
      <Icon aria-hidden size={14} tone="muted" icon={Globe02Icon} />
      DNS setup in progress for {count} {count === 1 ? "domain" : "domains"}.
    </p>
    <Button
      disabled={!canFinish}
      onClick={onContinue}
      size="sm"
      variant="secondary"
    >
      Finish and verify domains
    </Button>
  </div>
);

const GmailPlaybook = ({
  gmailMailboxes,
  googleEmail,
  isConnecting,
  onConnect,
}: {
  gmailMailboxes: OnboardingState["gmailMailboxes"];
  googleEmail: string | null;
  isConnecting: boolean;
  onConnect: () => void;
}) => {
  const isConnected = gmailMailboxes.length > 0;

  const body = () => {
    if (isConnected) {
      return (
        <div className="space-y-2">
          <ConnectedAddressList mailboxes={gmailMailboxes} />
          <Button
            disabled={isConnecting}
            fullWidth
            onClick={onConnect}
            size="sm"
            type="button"
            variant="secondary"
          >
            <GoogleLogo className="size-4" />
            Add another Gmail mailbox
          </Button>
        </div>
      );
    }

    return (
      <div className="space-y-2">
        <p className="text-body-sm text-muted-fg">
          Connect a Gmail account to sync your mail and send replies. Optional
          AI learning uses credits and can be turned on in Settings after setup.
        </p>
        <Button
          disabled={isConnecting}
          fullWidth
          onClick={onConnect}
          size="sm"
          type="button"
          variant="secondary"
        >
          <GoogleLogo className="size-4" />
          <span className="min-w-0 truncate">
            {googleEmail?.trim() ? `Add ${googleEmail}` : "Add a Gmail mailbox"}
          </span>
        </Button>
        {googleEmail?.trim() ? (
          <p className="text-micro text-muted-fg">
            Signing in only proved who you are. Google asks separately before
            quieter can read this mailbox.
          </p>
        ) : null}
      </div>
    );
  };

  return (
    <PlaybookCard
      icon={Mail01Icon}
      state={isConnected ? "done" : "todo"}
      title="Gmail"
    >
      {body()}
    </PlaybookCard>
  );
};

const SendingPlaybook = ({
  billingState,
  canFinish,
  domains,
  hasManagedBilling,
  isUpgrading,
  onContinueInConsole,
  onUpgrade,
  organizationId,
}: {
  billingState: OnboardingBillingState;
  canFinish: boolean;
  domains: OnboardingMailDomain[];
  hasManagedBilling: boolean;
  isUpgrading: boolean;
  onContinueInConsole: (view: "domains" | "api-keys") => void;
  onUpgrade: () => void;
  organizationId: string | null;
}) => {
  const { pendingSending, verifiedSending } = partitionMailDomains(domains);
  const isDone = verifiedSending.length > 0;

  const body = () => {
    if (isDone) {
      return (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {verifiedSending.map((domain) => (
              <Pill key={domain.id} size="xs" tone="success">
                {domain.domain}
              </Pill>
            ))}
          </div>
          <p className="text-body-sm text-muted-fg">
            Next steps to start sending:
          </p>
          <ul className="space-y-1 text-body-sm">
            <li>
              <Button
                disabled={!canFinish}
                onClick={() => {
                  onContinueInConsole("api-keys");
                }}
                size="sm"
                variant="secondary"
              >
                Finish and create an API key
              </Button>
            </li>
            <li>
              <a
                className={cn(
                  buttonVariants({ size: "text", variant: "subtle-link" })
                )}
                href={`${DOCS_ORIGIN}/send`}
                rel="noreferrer"
                target="_blank"
              >
                Open the API reference
              </a>
            </li>
          </ul>
        </div>
      );
    }

    if (pendingSending.length > 0) {
      return (
        <DomainStatusNote
          canFinish={canFinish}
          count={pendingSending.length}
          onContinue={() => {
            onContinueInConsole("domains");
          }}
        />
      );
    }

    return (
      <div className="space-y-2">
        <p className="text-body-sm text-muted-fg">
          Verify a domain to authorize sending from it.
        </p>
        <PlaybookBillingAction
          billingState={billingState}
          fixedMode="send_only"
          hasManagedBilling={hasManagedBilling}
          isUpgrading={isUpgrading}
          onUpgrade={onUpgrade}
          organizationId={organizationId}
        />
      </div>
    );
  };

  return (
    <PlaybookCard
      icon={Key02Icon}
      requirement={BILLING_FEATURES.organizationDomains.requirementLabel}
      state={isDone ? "done" : "todo"}
      title="API and MCP sending"
    >
      {body()}
    </PlaybookCard>
  );
};

const CustomInboxPlaybook = ({
  billingState,
  canFinish,
  domains,
  hasManagedBilling,
  isUpgrading,
  managedMailboxes,
  onCreateMailbox,
  onContinueInConsole,
  onUpgrade,
  organizationId,
  isCreating,
}: {
  billingState: OnboardingBillingState;
  canFinish: boolean;
  domains: OnboardingMailDomain[];
  hasManagedBilling: boolean;
  isUpgrading: boolean;
  managedMailboxes: OnboardingState["managedMailboxes"];
  onCreateMailbox: (emailAddress: string) => void;
  onContinueInConsole: (view: "domains" | "api-keys") => void;
  onUpgrade: () => void;
  organizationId: string | null;
  isCreating: boolean;
}) => {
  const { pendingReceiving, verifiedReceiving } = partitionMailDomains(domains);
  const isDone = managedMailboxes.length > 0;
  const [localPart, setLocalPart] = useState("");
  const [selectedDomain, setSelectedDomain] = useState<string>();
  const domain = selectedDomain ?? verifiedReceiving[0]?.domain ?? "";
  const trimmedLocalPart = localPart.trim();

  const body = () => {
    if (verifiedReceiving.length > 0) {
      return (
        <div className="space-y-3">
          {managedMailboxes.length > 0 ? (
            <ConnectedAddressList mailboxes={managedMailboxes} />
          ) : null}
          <InputGroup className="w-full max-w-md" surface="page">
            <TextFieldInput
              aria-label="Mailbox address"
              chrome="attached"
              onChange={(event) => {
                setLocalPart(
                  event.currentTarget.value.replaceAll(/[@\s]/gu, "")
                );
              }}
              placeholder="support"
              value={localPart}
            />
            <InputAddon aria-hidden>@</InputAddon>
            <Select
              items={verifiedReceiving.map((item) => ({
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
                {verifiedReceiving.map((item) => (
                  <SelectItem key={item.id} value={item.domain}>
                    {item.domain}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </InputGroup>
          <Button
            disabled={trimmedLocalPart === "" || domain === "" || isCreating}
            onClick={() => {
              onCreateMailbox(`${trimmedLocalPart}@${domain}`);
            }}
            size="sm"
            type="button"
          >
            Create a mailbox
          </Button>
        </div>
      );
    }

    if (pendingReceiving.length > 0) {
      return (
        <DomainStatusNote
          canFinish={canFinish}
          count={pendingReceiving.length}
          onContinue={() => {
            onContinueInConsole("domains");
          }}
        />
      );
    }

    return (
      <div className="space-y-2">
        <p className="text-body-sm text-muted-fg">
          Verify a domain that can receive mail, then add mailboxes on it.
        </p>
        <PlaybookBillingAction
          billingState={billingState}
          fixedMode="send_and_receive"
          hasManagedBilling={hasManagedBilling}
          isUpgrading={isUpgrading}
          onUpgrade={onUpgrade}
          organizationId={organizationId}
        />
      </div>
    );
  };

  return (
    <PlaybookCard
      icon={Globe02Icon}
      requirement={BILLING_FEATURES.organizationDomains.requirementLabel}
      state={isDone ? "done" : "todo"}
      title="Custom inboxes"
    >
      {body()}
    </PlaybookCard>
  );
};

export const OnboardingScreen = () => {
  const loaderData = onboardingRouteApi.useLoaderData();
  const { user } = loaderData;
  const gmailError = "gmailError" in loaderData ? loaderData.gmailError : null;
  const {
    billing,
    checkoutId,
    gmail,
    gmailLink,
    intents,
    returnTo,
    step: stepParam,
  } = onboardingRouteApi.useSearch();
  const navigate = useNavigate();
  const router = useRouter();
  const routeNavigate = onboardingRouteApi.useNavigate();
  const queryClient = useQueryClient();
  const [savedDraft, setSavedDraft] = useState<OnboardingDraft>(() => {
    const saved = loadOnboardingDraft(user.id);
    let initialIntents = saved?.intents ?? [];
    if (saved === undefined && intents !== undefined) {
      initialIntents = intents.split(",").filter(isOnboardingIntentId);
    } else if (saved === undefined) {
      try {
        initialIntents = loadStoredOnboardingIntents(
          globalThis.localStorage,
          user.email
        );
      } catch {
        // Storage can be blocked in a browser profile.
      }
    }
    return {
      ...saved,
      intents: [...new Set(initialIntents)],
      returnTo: returnTo ?? saved?.returnTo,
      step: saved?.step ?? 1,
      teamName: saved?.teamName ?? "",
    };
  });
  const draft = useMemo(
    () => ({
      ...savedDraft,
      returnTo: returnTo ?? savedDraft.returnTo,
      step: stepParam ?? savedDraft.step,
    }),
    [returnTo, savedDraft, stepParam]
  );
  const originalDestination = draft.returnTo;
  const updateDraft = (patch: Partial<OnboardingDraft>) => {
    const next = { ...draft, ...patch };
    setSavedDraft(next);
    storeOnboardingDraft(user.id, next);
  };
  useEffect(() => {
    storeOnboardingDraft(user.id, draft);
  }, [draft, user.id]);

  const reducedMotion = useReducedMotion();
  // oxlint-disable-next-line react-doctor/query-mutation-missing-invalidation -- Sign-out clears only the captured session's queries.
  const signOutMutation = useMutation({
    mutationFn: signOutSession,
    mutationKey: ["auth", "sign-out"],
    onSuccess: async (deviceCleanup) => {
      storeOnboardingDraft(user.id, null);
      const destination = appRuntime.platform === "desktop" ? "/auth" : "/home";
      await navigate({
        href:
          deviceCleanup === "unavailable"
            ? "/auth?deviceCleanup=unavailable"
            : destination,
        reloadDocument: appRuntime.platform !== "desktop",
      });
    },
  });
  const [isConnectingGmail, setIsConnectingGmail] = useState(false);
  const autoStartedGmailRef = useRef(false);
  const handledGmail = useRef<typeof gmail>(undefined);
  const stateQuery = useQuery(
    orpc.onboarding.getState.queryOptions({
      input: { organizationId: draft.organizationId },
    })
  );
  const state = stateQuery.data;
  const name = draft.name ?? state?.name ?? "";
  const { intents: selectedIntents, teamName } = draft;
  const starterMailboxes = state?.starterActionMailboxes ?? [];
  const steps: OnboardingStepId[] = [
    "about",
    ...(selectedIntents.length > 0 ? (["setup"] as const) : []),
    ...(starterMailboxes.length > 0 ? (["actions"] as const) : []),
  ];
  const termsAccepted = draft.termsVersion === TERMS_VERSION;
  const hasTerms = state?.hasAcceptedTerms === true || termsAccepted;
  let step: OnboardingStepId = "about";
  if (name.trim() !== "" && draft.step > 1) {
    const requested = draft.step === 3 ? "actions" : "setup";
    // Before the state loads, keep the saved step instead of falling back.
    // The starter step has no terms consent, so its predecessor collects it.
    step =
      state === undefined ||
      (steps.includes(requested) && (requested === "setup" || hasTerms))
        ? requested
        : (steps.findLast((candidate) => candidate !== "actions") ?? "about");
  }
  const stepIndex = steps.indexOf(step);
  const stepNumber = onboardingStepNumbers[step];
  const nextStep = steps[stepIndex + 1];
  const previousStep = steps[stepIndex - 1];
  useEffect(() => {
    if (
      state &&
      stepParam !== stepNumber &&
      gmail === undefined &&
      gmailLink === undefined
    ) {
      void routeNavigate({
        replace: true,
        search: (previous) => ({ ...previous, step: stepNumber }),
        to: ".",
      });
    }
  }, [gmail, gmailLink, routeNavigate, state, stepNumber, stepParam]);
  const setTermsAccepted = (accepted: boolean) => {
    updateDraft({ termsVersion: accepted ? TERMS_VERSION : undefined });
  };
  const organizationId = state?.organizationId ?? null;
  const team = state?.organizations.find(({ id }) => id === organizationId);
  const canManageTeam =
    team !== undefined &&
    (hasOrganizationRole(team.role, "owner") ||
      hasOrganizationRole(team.role, "admin"));
  const domainsQuery = useQuery({
    ...organizationMailDomainsQueryOptions(organizationId ?? ""),
    enabled:
      canManageTeam &&
      organizationId !== null &&
      step === "setup" &&
      (selectedIntents.includes("api") || selectedIntents.includes("custom")),
  });
  const domains = domainsQuery.data?.domains ?? [];
  const finishDestination = useRef<string | undefined>(undefined);
  const onDismissCheckout = useCallback(() => {
    void routeNavigate({
      replace: true,
      search: (previous) => ({
        ...previous,
        billing: undefined,
        checkoutId: undefined,
      }),
      to: ".",
    });
  }, [routeNavigate]);

  useEffect(() => {
    if (handledGmail.current === gmail) {
      return;
    }
    handledGmail.current = gmail;
    if (gmail === undefined) {
      return;
    }
    if (gmail === "error") {
      toastError(gmailError, {
        boundary: "gmail-connect",
        fallback: "Gmail connection didn't finish. Try connecting again.",
        report: false,
      });
    } else {
      const messages = {
        already_connected: "Gmail is already connected.",
        calendar_connected: "Google Calendar connected.",
        calendar_permission_required:
          "Gmail connected. Calendar access is still optional.",
        connected: "Gmail connected.",
      };
      toast.success(messages[gmail]);
      void queryClient.invalidateQueries({
        queryKey: orpc.onboarding.getState.key(),
      });
      void queryClient.invalidateQueries({ queryKey: getMailboxesQueryKey() });
    }
    void routeNavigate({
      replace: true,
      search: (previous) => ({ ...previous, gmail: undefined }),
      to: ".",
    });
  }, [gmail, gmailError, queryClient, routeNavigate]);

  const completeMutation = useMutation({
    ...orpc.onboarding.complete.mutationOptions(),
    onError: (error) => {
      toastError(error, {
        boundary: "onboarding",
        fallback: "Could not finish setting up your account.",
      });
    },
    onSuccess: async () => {
      purgeAuthorizedSessionUser();
      queryClient.clear();
      storeOnboardingDraft(user.id, null);
      await navigate({
        href: finishDestination.current ?? originalDestination ?? "/",
      });
    },
  });
  const createMailboxMutation = useMutation({
    ...orpc.mail.createManagedMailbox.mutationOptions(),
    onError: (error) => {
      toastError(error, {
        boundary: "onboarding",
        fallback: "Could not create the mailbox.",
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: orpc.onboarding.getState.key(),
      });
      await queryClient.invalidateQueries({
        queryKey: getMailboxesQueryKey(),
      });
      toast.success("Mailbox created.");
    },
  });

  const googleEmail = state?.googleEmail ?? null;
  const billingQuery = useQuery(userBillingQueryOptions());
  const billingOverview = billingQuery.data;
  const teamBilling =
    organizationId === null
      ? null
      : getTeamBilling(billingOverview, organizationId);
  const hasManagedBilling = teamBilling?.hasAccess === true;
  let billingState: OnboardingBillingState = "unavailable";
  if (billingQuery.isPending || billingQuery.isFetching) {
    billingState = "checking";
  } else if (
    !billingQuery.isError &&
    billingOverview?.account.isAvailable === true &&
    teamBilling?.isAvailable === true
  ) {
    const hasExistingPlan = [
      billingOverview.account.subscription,
      teamBilling.subscription,
    ].some(
      (subscription) =>
        subscription !== null &&
        subscription.status !== "canceled" &&
        subscription.status !== "expired"
    );
    billingState = hasExistingPlan ? "existing" : "ready";
  }
  const checkoutMutation = useMutation({
    ...orpc.billing.createCheckout.mutationOptions(),
    onError: (error) => {
      toastError(error, {
        boundary: "billing",
        fallback: "Could not start checkout.",
      });
      void queryClient.invalidateQueries({ queryKey: USER_BILLING_QUERY_KEY });
    },
    onSuccess: async (result) => {
      void queryClient.invalidateQueries({ queryKey: USER_BILLING_QUERY_KEY });
      await openExternalUrl(result.checkoutUrl);
    },
  });
  const portalMutation = useMutation({
    ...orpc.billing.createPortal.mutationOptions(),
    onError: (error) => {
      toastError(error, {
        boundary: "billing",
        fallback: "Could not open billing.",
      });
    },
    onSuccess: async (result) => {
      await openExternalUrl(result.portalUrl);
    },
  });
  const startManagedUpgrade = () => {
    if (organizationId === null) {
      return;
    }
    if (billingState === "unavailable") {
      void billingQuery.refetch();
    } else if (billingState === "existing") {
      portalMutation.mutate({});
    } else if (billingState === "ready") {
      checkoutMutation.mutate({ organizationId, product: "managed" });
    }
  };
  const isGmailConnected = (state?.gmailMailboxes.length ?? 0) > 0;

  const connectGmail = useCallback(async () => {
    setIsConnectingGmail(true);
    const saved = storeOnboardingDraft(user.id, draft);
    const search = new URLSearchParams({ step: String(draft.step) });
    if (!saved) {
      search.set("intents", selectedIntents.join(","));
      if (originalDestination !== undefined) {
        search.set("returnTo", originalDestination);
      }
    }
    try {
      await openGoogleAccountLink({
        loginHint: isGmailConnected ? undefined : (googleEmail ?? undefined),
        organizationId: organizationId ?? undefined,
        queryClient,
        returnTo: `/onboarding?${search}`,
      });
      if (appRuntime.platform === "desktop") {
        setIsConnectingGmail(false);
      }
    } catch (error) {
      setIsConnectingGmail(false);
      toastError(error, {
        boundary: "gmail-connect",
        fallback: "Could not start the Gmail connection.",
      });
    }
  }, [
    draft,
    googleEmail,
    isGmailConnected,
    organizationId,
    originalDestination,
    queryClient,
    selectedIntents,
    user.id,
  ]);

  useEffect(() => {
    if (
      gmailLink !== "start" ||
      autoStartedGmailRef.current ||
      isGmailConnected ||
      !state ||
      (state.organizations.length > 1 && organizationId === null)
    ) {
      return;
    }
    autoStartedGmailRef.current = true;
    const run = async () => {
      await routeNavigate({
        replace: true,
        search: (previous) => ({ ...previous, gmailLink: undefined }),
        to: ".",
      });
      await connectGmail();
    };
    void run();
  }, [
    connectGmail,
    gmailLink,
    isGmailConnected,
    organizationId,
    routeNavigate,
    state,
  ]);

  const toggleIntent = (intent: OnboardingIntentId) => {
    updateDraft({
      intents: selectedIntents.includes(intent)
        ? selectedIntents.filter((value) => value !== intent)
        : [...selectedIntents, intent],
    });
  };

  const canContinue = name.trim().length > 0;
  const canFinish =
    state !== undefined &&
    state !== null &&
    canContinue &&
    (state.hasAcceptedTerms || termsAccepted) &&
    !completeMutation.isPending;
  const starterMailbox =
    starterMailboxes.find(({ id }) => id === draft.starterActions?.mailboxId) ??
    starterMailboxes[0];
  const starterPresetIds =
    starterMailbox === undefined
      ? []
      : starterMailActions
          .filter(
            ({ id, mode }) =>
              draft.starterActions?.presetIds.includes(id) === true &&
              (mode !== "draft" || starterMailbox.canDraft)
          )
          .map(({ id }) => id);
  const toggleStarterPreset = (presetId: StarterMailActionId) => {
    updateDraft({
      starterActions: {
        mailboxId: starterMailbox?.id,
        presetIds: starterPresetIds.includes(presetId)
          ? starterPresetIds.filter((id) => id !== presetId)
          : [...starterPresetIds, presetId],
      },
    });
  };
  const prefersConsole =
    selectedIntents.length === 1 && selectedIntents.includes("api");
  let setupHint = "You can add more mailboxes later.";
  if (prefersConsole) {
    setupHint = canManageTeam
      ? "You can finish setting up your domain and API key in Console."
      : "You can view sent emails in Console.";
  }
  const finishSetup = ({
    destination,
    withStarterActions = false,
  }: { destination?: string; withStarterActions?: boolean } = {}) => {
    if (!canFinish) {
      return;
    }
    const returnUrl = new URL(
      originalDestination ?? "/",
      "https://quieter.local"
    );
    const startInConsole =
      prefersConsole &&
      returnUrl.pathname === "/" &&
      isWorkspaceStart(returnUrl.search);
    finishDestination.current = destination ?? originalDestination;
    if (destination === undefined && startInConsole) {
      const params = new URLSearchParams();
      if (organizationId) {
        params.set("organizationId", organizationId);
      }
      if (canManageTeam) {
        params.set("view", "setup");
      }
      finishDestination.current = params.size
        ? `/console?${params}`
        : "/console";
    }
    completeMutation.mutate({
      acceptedTerms: true,
      defaultWorkspace: prefersConsole ? "console" : "mail",
      name: name.trim(),
      starterActions:
        withStarterActions &&
        starterMailbox !== undefined &&
        starterPresetIds.length > 0
          ? { mailboxId: starterMailbox.id, presetIds: starterPresetIds }
          : undefined,
      team:
        canManageTeam && teamName.trim() !== ""
          ? { id: team.id, name: teamName.trim() }
          : undefined,
      termsVersion: TERMS_VERSION,
    });
  };
  const continueInConsole = (view: "domains" | "api-keys") => {
    if (organizationId !== null) {
      finishSetup({
        destination: `/console?${new URLSearchParams({ organizationId, view })}`,
      });
    }
  };
  const hasAnySetup =
    isGmailConnected ||
    domains.length > 0 ||
    (state?.managedMailboxes.length ?? 0) > 0;

  const renderIntentPlaybooks = () =>
    ONBOARDING_INTENT_OPTIONS.filter((option) =>
      selectedIntents.includes(option.id)
    ).map((option) => {
      if (option.id === "gmail") {
        return (
          <GmailPlaybook
            gmailMailboxes={state?.gmailMailboxes ?? []}
            googleEmail={googleEmail}
            isConnecting={
              isConnectingGmail ||
              ((state?.organizations.length ?? 0) > 1 &&
                organizationId === null)
            }
            key={option.id}
            onConnect={() => {
              void connectGmail();
            }}
          />
        );
      }
      if (domainsQuery.isError) {
        return (
          <div className="space-y-2" key={option.id}>
            <p className="text-body-sm text-destructive" role="alert">
              Could not load team domains.
            </p>
            <Button
              onClick={() => {
                void domainsQuery.refetch();
              }}
              size="sm"
              variant="secondary"
            >
              Retry
            </Button>
          </div>
        );
      }
      if (domainsQuery.isLoading) {
        return (
          <output className="block text-body-sm text-muted-fg" key={option.id}>
            Loading team domains…
          </output>
        );
      }
      if (team !== undefined && !canManageTeam) {
        return (
          <p className="text-body-sm text-muted-fg" key={option.id}>
            Ask an admin of {team.name} to set up domains and inboxes.
          </p>
        );
      }
      if (option.id === "api") {
        return (
          <SendingPlaybook
            billingState={billingState}
            canFinish={canFinish}
            domains={domains}
            hasManagedBilling={hasManagedBilling}
            isUpgrading={checkoutMutation.isPending || portalMutation.isPending}
            key={option.id}
            onContinueInConsole={continueInConsole}
            onUpgrade={startManagedUpgrade}
            organizationId={organizationId}
          />
        );
      }
      return (
        <CustomInboxPlaybook
          billingState={billingState}
          canFinish={canFinish}
          domains={domains}
          hasManagedBilling={hasManagedBilling}
          isCreating={createMailboxMutation.isPending}
          isUpgrading={checkoutMutation.isPending || portalMutation.isPending}
          key={option.id}
          managedMailboxes={state?.managedMailboxes ?? []}
          onCreateMailbox={(emailAddress) => {
            if (organizationId !== null) {
              createMailboxMutation.mutate({
                emailAddress,
                grants: [],
                organizationId,
              });
            }
          }}
          onContinueInConsole={continueInConsole}
          onUpgrade={startManagedUpgrade}
          organizationId={organizationId}
        />
      );
    });

  const goToStep = (target: OnboardingStepId) => {
    const back = target === previousStep;
    const entry = router.history.location.state;
    if (back && "onboardingFrom" in entry && entry.onboardingFrom === target) {
      router.history.back();
      return;
    }
    const historyState: HistoryState & { onboardingFrom?: OnboardingStepId } =
      back ? {} : { onboardingFrom: step };
    void routeNavigate({
      replace: back,
      search: (previous) => ({
        ...previous,
        step: onboardingStepNumbers[target],
      }),
      state: historyState,
      to: ".",
    });
  };
  const finishingWithStarterActions =
    completeMutation.isPending &&
    completeMutation.variables?.starterActions !== undefined;

  if (!state || stateQuery.isError) {
    return (
      <AuthLayout title="Welcome to quieter">
        <div className="mt-6 space-y-3">
          {stateQuery.isPending ? (
            <output className="block text-body-sm text-muted-fg">
              Loading your setup…
            </output>
          ) : (
            <>
              <p className="text-body-sm text-destructive" role="alert">
                Could not load your setup.
              </p>
              <Button
                onClick={() => {
                  void stateQuery.refetch();
                }}
                fullWidth
              >
                Retry
              </Button>
            </>
          )}
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      align="start"
      title={
        {
          about: "Welcome to quieter",
          actions: "Start with an action",
          setup: "Set up what you need",
        }[step]
      }
    >
      <BillingCheckoutResultNotice
        billing={billing}
        checkoutId={checkoutId}
        onDismiss={onDismissCheckout}
      />
      <div className="mt-4 flex items-center justify-center gap-3">
        <span className="text-caption text-muted-fg tabular-nums">
          Step {stepIndex + 1} of {steps.length}
        </span>
        <div className="hidden sm:block">
          <FlowProgress
            label="Onboarding progress"
            max={steps.length}
            value={stepIndex + 1}
          />
        </div>
      </div>
      <LazyMotion features={domAnimation}>
        <m.div
          key={step}
          {...getAppFlyInMotion({ animate: true, reducedMotion })}
        >
          {step === "about" ? (
            <div>
              <m.div
                className="mt-6 space-y-4"
                {...getAppFlyInMotion({
                  animate: true,
                  index: 1,
                  reducedMotion,
                })}
              >
                <Field>
                  <FieldLabel htmlFor="onboarding-name">Name</FieldLabel>
                  <Input
                    autoComplete="name"
                    id="onboarding-name"
                    maxLength={120}
                    onChange={(event) => {
                      updateDraft({ name: event.target.value });
                    }}
                    placeholder="Your name"
                    value={name}
                  />
                </Field>
                {(state?.organizations.length ?? 0) > 1 ? (
                  <Field>
                    <FieldLabel htmlFor="onboarding-team">
                      Team for setup
                    </FieldLabel>
                    <Select
                      items={state?.organizations.map(
                        ({ id, name: label }) => ({ label, value: id })
                      )}
                      onValueChange={(id) => {
                        updateDraft({
                          organizationId: id ?? undefined,
                          teamName: "",
                        });
                      }}
                      value={organizationId}
                    >
                      <SelectTrigger id="onboarding-team">
                        <SelectValue placeholder="Choose a team" />
                      </SelectTrigger>
                      <SelectContent>
                        {state?.organizations.map(({ id, name: label }) => (
                          <SelectItem key={id} value={id}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                ) : null}
                {canManageTeam ? (
                  <Field>
                    <FieldLabel htmlFor="onboarding-team-name">
                      Team name{" "}
                      <span className="text-micro font-normal text-muted-fg">
                        Optional
                      </span>
                    </FieldLabel>
                    <Input
                      id="onboarding-team-name"
                      maxLength={120}
                      onChange={(event) => {
                        updateDraft({ teamName: event.target.value });
                      }}
                      placeholder={team.name}
                      value={teamName}
                    />
                  </Field>
                ) : null}
              </m.div>

              <m.fieldset
                className="mt-6"
                {...getAppFlyInMotion({
                  animate: true,
                  index: 2,
                  reducedMotion,
                })}
              >
                <legend className="w-full text-center text-body font-medium text-fg">
                  What brings you here?
                </legend>
                <p className="mt-1 text-center text-body-sm text-muted-fg">
                  Choose any, or skip for now.
                </p>
                <div className="mt-4 space-y-1">
                  {ONBOARDING_INTENT_OPTIONS.map((option) => {
                    const checked = selectedIntents.includes(option.id);
                    const inputId = `onboarding-intent-${option.id}`;
                    return (
                      <label
                        className={cn(
                          "flex cursor-default items-center gap-3 py-1.5 text-body transition-colors",
                          {
                            "text-fg": checked,
                            "text-muted-fg hover:text-fg": !checked,
                          }
                        )}
                        htmlFor={inputId}
                        key={option.id}
                      >
                        <Checkbox
                          checked={checked}
                          id={inputId}
                          onCheckedChange={() => {
                            toggleIntent(option.id);
                          }}
                        >
                          <CheckboxIndicator />
                        </Checkbox>
                        <span className="min-w-0 flex-1">{option.title}</span>
                        {"requiresManagedBilling" in option ? (
                          <span className="shrink-0 text-micro text-muted-fg">
                            {
                              BILLING_FEATURES.organizationDomains
                                .requirementLabel
                            }
                          </span>
                        ) : null}
                      </label>
                    );
                  })}
                </div>
              </m.fieldset>

              <m.div
                className="mt-6 space-y-4"
                {...getAppFlyInMotion({
                  animate: true,
                  index: 3,
                  reducedMotion,
                })}
              >
                {(nextStep === undefined || nextStep === "actions") &&
                !state.hasAcceptedTerms ? (
                  <TermsConsent
                    accepted={termsAccepted}
                    onAcceptedChange={setTermsAccepted}
                  />
                ) : null}
                <div>
                  {nextStep === undefined ? (
                    <Button
                      disabled={!canFinish}
                      fullWidth
                      onClick={() => {
                        finishSetup();
                      }}
                      pending={completeMutation.isPending}
                      pendingLabel="Setting up…"
                    >
                      Finish
                    </Button>
                  ) : (
                    <Button
                      disabled={
                        nextStep === "actions" ? !canFinish : !canContinue
                      }
                      fullWidth
                      onClick={() => {
                        goToStep(nextStep);
                      }}
                    >
                      Continue
                      <Icon aria-hidden icon={ArrowRight01Icon} />
                    </Button>
                  )}
                </div>
              </m.div>
            </div>
          ) : (
            <div>
              {step === "actions" && starterMailbox !== undefined ? (
                <StarterActionsStep
                  mailbox={starterMailbox}
                  mailboxes={starterMailboxes}
                  onMailboxChange={(mailboxId) => {
                    updateDraft({
                      starterActions: {
                        mailboxId,
                        presetIds: draft.starterActions?.presetIds ?? [],
                      },
                    });
                  }}
                  onTogglePreset={toggleStarterPreset}
                  presetIds={starterPresetIds}
                />
              ) : (
                <div className="mt-6 space-y-4">
                  {state.hasAcceptedTerms ? null : (
                    <TermsConsent
                      accepted={termsAccepted}
                      onAcceptedChange={setTermsAccepted}
                    />
                  )}
                  {team !== undefined && state.organizations.length > 1 ? (
                    <p className="text-body-sm text-muted-fg">
                      Setting up {team.name}.
                    </p>
                  ) : null}
                  {organizationId === null && state.organizations.length > 1 ? (
                    <p className="text-body-sm text-muted-fg">
                      Choose a team on the About you step to connect a mailbox
                      or set up domains.
                    </p>
                  ) : null}
                  {renderIntentPlaybooks()}
                </div>
              )}

              <div className="mt-6 space-y-4">
                {step === "setup" ? (
                  <p
                    className={cn("text-center text-micro text-muted-fg", {
                      invisible: hasAnySetup,
                    })}
                  >
                    {setupHint}
                  </p>
                ) : null}
                {nextStep === undefined ? null : (
                  <Button
                    disabled={!canFinish}
                    fullWidth
                    onClick={() => {
                      goToStep(nextStep);
                    }}
                  >
                    Continue
                    <Icon aria-hidden icon={ArrowRight01Icon} />
                  </Button>
                )}
                {nextStep === undefined && step === "actions" ? (
                  <ActionFooter>
                    <Button
                      disabled={!canFinish}
                      onClick={() => {
                        finishSetup();
                      }}
                      pending={
                        completeMutation.isPending &&
                        !finishingWithStarterActions
                      }
                      pendingLabel="Setting up…"
                      variant="secondary"
                    >
                      Skip
                    </Button>
                    <Button
                      disabled={!canFinish || starterPresetIds.length === 0}
                      onClick={() => {
                        finishSetup({ withStarterActions: true });
                      }}
                      pending={finishingWithStarterActions}
                      pendingLabel="Setting up…"
                    >
                      Finish
                    </Button>
                  </ActionFooter>
                ) : null}
                {nextStep === undefined && step === "setup" ? (
                  <Button
                    disabled={!canFinish}
                    fullWidth
                    onClick={() => {
                      finishSetup();
                    }}
                    pending={completeMutation.isPending}
                    pendingLabel="Setting up…"
                  >
                    Finish setup
                  </Button>
                ) : null}
                {previousStep === undefined ? null : (
                  <div className="flex justify-center">
                    <Button
                      onClick={() => {
                        goToStep(previousStep);
                      }}
                      size="sm"
                      variant="subtle-link"
                    >
                      <Icon aria-hidden icon={ArrowLeft01Icon} />
                      {previousStep === "about" ? "About you" : "Your setup"}
                    </Button>
                  </div>
                )}
              </div>
            </div>
          )}
        </m.div>
      </LazyMotion>
      <div className="mt-auto flex justify-center pt-4">
        <Button
          disabled={signOutMutation.isPending}
          onClick={() => {
            signOutMutation.mutate(user.sessionId, {
              onError: (error) => {
                toastError(error, {
                  boundary: "onboarding-sign-out",
                  fallback: "Could not sign out.",
                });
              },
            });
          }}
          size="sm"
          variant="ghost"
        >
          Sign out
        </Button>
      </div>
    </AuthLayout>
  );
};
