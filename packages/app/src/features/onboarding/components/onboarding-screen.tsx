"use client";

import { ArrowLeft01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { AuthLayout } from "@quieter/app/components/auth-layout";
import { mailFeatures, appName } from "@quieter/app/env";
import {
  isOnboardingIntentId,
  loadStoredOnboardingIntents,
} from "@quieter/app/features/onboarding/domain/onboarding-intents";
import type { OnboardingIntentId } from "@quieter/app/features/onboarding/domain/onboarding-intents";
import { BillingCheckoutResultNotice } from "@quieter/app/features/settings/components/billing-checkout-result";
import { hasOrganizationRole } from "@quieter/app/features/settings/components/organization-settings/domain";
import { organizationMailDomainsQueryOptions } from "@quieter/app/features/settings/components/organization-settings/mail-domains";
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
import { TERMS_VERSION } from "@quieter/env/public";
import { starterMailActions } from "@quieter/orpc/mail-agent/contracts";
import type { StarterMailActionId } from "@quieter/orpc/mail-agent/contracts";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { FlowProgress } from "@quieter/ui/progress";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import {
  keepPreviousData,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { getRouteApi, useNavigate, useRouter } from "@tanstack/react-router";
import type { HistoryState } from "@tanstack/react-router";
import { domAnimation, LazyMotion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  loadOnboardingDraft,
  storeOnboardingDraft,
} from "../domain/onboarding-draft";
import type {
  OnboardingDraft,
  OnboardingStepId,
} from "../domain/onboarding-draft";
import { AboutStep } from "./about-step";
import { SetupStep } from "./setup-step";
import type { OnboardingBillingState } from "./setup-step";
import { StarterActionsStep } from "./starter-actions-step";
import { FirstStepVisitContext, StepReveal } from "./step-reveal";

const onboardingRouteApi = getRouteApi("/_app/onboarding");

const onboardingStepNumbers = { about: 1, actions: 3, setup: 2 } as const;

// Where the shared footer joins the stagger, right after each step's own rows.
const footerRevealIndexes = { about: 9, actions: 6, setup: 4 } as const;

const onboardingStepTitles = {
  about: `Welcome to ${appName}`,
  actions: "Automate new mail",
  setup: "Set up your mail",
} as const;

// In memory only. It outlives a remount, and a page load starts it empty.
const revealedSteps = new Set<string>();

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
  const reducedMotion = useReducedMotion();
  const [savedDraft, setSavedDraft] = useState<OnboardingDraft>(() => {
    const saved = loadOnboardingDraft(user.id);
    let initialIntents: OnboardingIntentId[] = [];
    if (intents === undefined) {
      try {
        initialIntents = loadStoredOnboardingIntents(
          globalThis.localStorage,
          user.email
        );
      } catch {
        // Storage can be blocked in a browser profile.
      }
    } else {
      initialIntents = intents.split(",").filter(isOnboardingIntentId);
    }
    return {
      ...saved,
      intents:
        saved === undefined && initialIntents.length > 0
          ? [...new Set(initialIntents)]
          : saved?.intents,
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
  // Set from the click until the page unloads, so neither button settles back
  // while the browser is still leaving.
  const [leavingFor, setLeavingFor] = useState<"billing" | "gmail" | null>(
    null
  );
  const autoStartedGmailRef = useRef(false);
  const handledGmail = useRef<typeof gmail>(undefined);
  const stateQuery = useQuery({
    ...orpc.onboarding.getState.queryOptions({
      input: { organizationId: draft.organizationId },
    }),
    // Choosing another team keeps the form in place while its setup loads.
    placeholderData: keepPreviousData,
  });
  const state = stateQuery.data;
  const name = draft.name ?? state?.name ?? "";
  const { teamName } = draft;
  const gmailMailboxes = state?.gmailMailboxes ?? [];
  const isGmailConnected = gmailMailboxes.length > 0;
  const selectedIntents = useMemo<OnboardingIntentId[]>(() => {
    if (!mailFeatures.gmail) {
      return mailFeatures.managed
        ? (draft.intents ?? []).filter((intent) => intent !== "gmail")
        : [];
    }
    if (!mailFeatures.managed) {
      return ["gmail"];
    }
    return draft.intents ?? (isGmailConnected ? ["gmail"] : []);
  }, [draft.intents, isGmailConnected]);
  const needsDomain =
    selectedIntents.includes("api") || selectedIntents.includes("custom");
  // Google sign-in usually connects Gmail already, which leaves nothing to set
  // up. Once reached, setup stays, so connecting there keeps the user on it.
  const needsSetup =
    needsDomain ||
    (selectedIntents.includes("gmail") &&
      (!isGmailConnected || draft.setupReached === true));
  const starterMailboxes = mailFeatures.assistant
    ? (state?.starterActionMailboxes ?? [])
    : [];
  const steps: OnboardingStepId[] = [
    "about",
    ...(needsSetup ? (["setup"] as const) : []),
    ...(starterMailboxes.length > 0 ? (["actions"] as const) : []),
  ];
  const termsAccepted = draft.termsVersion === TERMS_VERSION;
  const canContinue =
    name.trim() !== "" && (state?.hasAcceptedTerms === true || termsAccepted);
  let step: OnboardingStepId = "about";
  if (canContinue && draft.step > 1) {
    const requested = draft.step === 3 ? "actions" : "setup";
    step = steps.includes(requested)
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
  const organizations = state?.organizations ?? [];
  const organizationId =
    organizations.find(({ id }) => id === draft.organizationId)?.id ??
    state?.organizationId ??
    null;
  const team = organizations.find(({ id }) => id === organizationId);
  const canManageTeam =
    team !== undefined &&
    (hasOrganizationRole(team.role, "owner") ||
      hasOrganizationRole(team.role, "admin"));
  const domainsQuery = useQuery({
    ...organizationMailDomainsQueryOptions(organizationId ?? ""),
    // Starts while the user is still choosing, so the next step opens settled.
    enabled: canManageTeam && organizationId !== null && needsDomain,
  });
  const [entrance, setEntrance] = useState<{
    isFirstVisit: boolean;
    step: OnboardingStepId;
  } | null>(null);
  // A return from Polar or Google opens straight on the setup step. Waiting for
  // its domains there avoids swapping rows a moment after they appear.
  const isReady =
    state !== undefined &&
    state !== null &&
    (entrance !== null || step !== "setup" || !domainsQuery.isLoading);
  // Decided once as a step appears, so refetches and Back never replay it.
  if (isReady && entrance?.step !== step) {
    setEntrance({
      isFirstVisit: !revealedSteps.has(`${user.id}:${step}`),
      step,
    });
    if (step === "setup" && draft.setupReached !== true) {
      setSavedDraft({ ...savedDraft, setupReached: true });
    }
  }
  const enteredStep = entrance?.step;
  useEffect(() => {
    if (enteredStep !== undefined) {
      revealedSteps.add(`${user.id}:${enteredStep}`);
    }
  }, [enteredStep, user.id]);
  const domains = domainsQuery.data?.domains ?? [];
  const finishDestination = useRef<string | undefined>(undefined);
  const onDismissCheckout = useCallback(async () => {
    await routeNavigate({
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
  const [checkoutAttempt, setCheckoutAttempt] = useState(0);
  const checkoutCheck = useMutationState({
    filters: { mutationKey: orpc.billing.syncCheckout.mutationKey() },
    select: (mutation) => mutation.state.status,
  }).at(-1);
  const getBillingState = (): OnboardingBillingState => {
    if (teamBilling?.hasAccess === true) {
      return "active";
    }
    if (!mailFeatures.billing) {
      return billingQuery.isFetching ? "checking" : "unavailable";
    }
    if (billing === "success") {
      // Checkout is not offered again until this return is resolved.
      if (checkoutCheck === undefined || checkoutCheck === "pending") {
        return "confirming";
      }
      return billingQuery.isFetching ? "checking" : "unavailable";
    }
    if (
      billingOverview?.account.isAvailable !== true ||
      teamBilling?.isAvailable !== true
    ) {
      return billingQuery.isFetching ? "checking" : "unavailable";
    }
    const hasExistingPlan = [
      billingOverview.account.subscription,
      teamBilling.subscription,
    ].some(
      (subscription) =>
        subscription !== null &&
        subscription.status !== "canceled" &&
        subscription.status !== "expired"
    );
    return hasExistingPlan ? "existing" : "ready";
  };
  const billingState = getBillingState();
  const checkoutMutation = useMutation({
    ...orpc.billing.createCheckout.mutationOptions(),
    onError: (error) => {
      setLeavingFor(null);
      toastError(error, {
        boundary: "billing",
        fallback: "Could not start checkout.",
      });
      void queryClient.invalidateQueries({ queryKey: USER_BILLING_QUERY_KEY });
    },
    onSuccess: async (result) => {
      void queryClient.invalidateQueries({ queryKey: USER_BILLING_QUERY_KEY });
      await openExternalUrl(result.checkoutUrl);
      if (appRuntime.platform === "desktop") {
        setLeavingFor(null);
      }
    },
  });
  const portalMutation = useMutation({
    ...orpc.billing.createPortal.mutationOptions(),
    onError: (error) => {
      setLeavingFor(null);
      toastError(error, {
        boundary: "billing",
        fallback: "Could not open billing.",
      });
    },
    onSuccess: async (result) => {
      await openExternalUrl(result.portalUrl);
      if (appRuntime.platform === "desktop") {
        setLeavingFor(null);
      }
    },
  });
  const startManagedUpgrade = () => {
    if (organizationId === null) {
      return;
    }
    if (billingState === "unavailable") {
      if (billing === "success") {
        // Reloading billing can't find a purchase that was never recorded.
        setCheckoutAttempt((attempt) => attempt + 1);
      } else {
        void billingQuery.refetch();
      }
    } else if (billingState === "existing") {
      setLeavingFor("billing");
      portalMutation.mutate({});
    } else if (billingState === "ready") {
      setLeavingFor("billing");
      checkoutMutation.mutate({ organizationId, product: "managed" });
    }
  };
  useEffect(() => {
    // The browser's own Back button can restore this page exactly as it left.
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        setLeavingFor(null);
        void queryClient.invalidateQueries({
          queryKey: USER_BILLING_QUERY_KEY,
        });
        void queryClient.invalidateQueries({
          queryKey: orpc.onboarding.getState.key(),
        });
      }
    };
    window.addEventListener("pageshow", handlePageShow);
    return () => {
      window.removeEventListener("pageshow", handlePageShow);
    };
  }, [queryClient]);

  const connectGmail = useCallback(async () => {
    setLeavingFor("gmail");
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
        setLeavingFor(null);
      }
    } catch (error) {
      setLeavingFor(null);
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
      !mailFeatures.gmail ||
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

  const canFinish =
    state !== undefined &&
    state !== null &&
    canContinue &&
    !stateQuery.isPlaceholderData &&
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
      const settings = returnUrl.searchParams.get("settings");
      if (settings !== null) {
        params.set("settings", settings);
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
  let domainsStatus: "error" | "loading" | "ready" = "ready";
  if (domainsQuery.data === undefined && canManageTeam && needsDomain) {
    domainsStatus = domainsQuery.isFetching ? "loading" : "error";
  }
  const finishingWithStarterActions =
    completeMutation.isPending &&
    completeMutation.variables?.starterActions !== undefined;

  if (!isReady) {
    if (state || stateQuery.isPending) {
      return <AuthLayout pending />;
    }
    return (
      <AuthLayout title={onboardingStepTitles.about}>
        <div className="mt-6 space-y-3 text-center">
          <p className="text-body-sm text-destructive" role="alert">
            Could not load your setup.
          </p>
          <Button
            fullWidth
            onClick={() => {
              void stateQuery.refetch();
            }}
            pending={stateQuery.isFetching}
          >
            Retry
          </Button>
        </div>
      </AuthLayout>
    );
  }

  const setupTeamName = organizations.length > 1 ? team?.name : undefined;
  // The team name takes a beat of its own and moves the rows after it back one.
  const footerRevealIndex =
    footerRevealIndexes[step] +
    (step === "setup" && setupTeamName !== undefined ? 1 : 0);

  const renderStep = () => {
    if (step === "about") {
      return (
        <AboutStep
          gmailMailboxes={gmailMailboxes}
          name={name}
          onChange={updateDraft}
          onTermsAcceptedChange={setTermsAccepted}
          onToggleIntent={toggleIntent}
          organizationId={organizationId}
          organizations={organizations}
          renameableTeam={canManageTeam ? team : undefined}
          selectedIntents={selectedIntents}
          teamName={teamName}
          termsAccepted={state.hasAcceptedTerms ? null : termsAccepted}
        />
      );
    }
    if (step === "actions" && starterMailbox !== undefined) {
      return (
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
      );
    }
    return (
      <SetupStep
        adminTeamName={
          team === undefined || canManageTeam ? undefined : team.name
        }
        domainSetup={{
          billingState,
          canFinish,
          domains,
          domainsStatus,
          isCreatingMailbox: createMailboxMutation.isPending,
          isOpeningBilling: leavingFor === "billing",
          managedMailboxes: state.managedMailboxes,
          onBillingAction: startManagedUpgrade,
          onCreateMailbox: (emailAddress, onCreated) => {
            if (organizationId !== null) {
              createMailboxMutation.mutate(
                { emailAddress, grants: [], organizationId },
                { onSuccess: onCreated }
              );
            }
          },
          onFinishInConsole: continueInConsole,
          onRetryDomains: () => {
            void domainsQuery.refetch();
          },
          organizationId,
        }}
        gmailMailboxes={gmailMailboxes}
        isConnectingGmail={leavingFor === "gmail"}
        needsTeam={organizationId === null && organizations.length > 1}
        onConnectGmail={() => {
          void connectGmail();
        }}
        selectedIntents={selectedIntents}
        teamName={setupTeamName}
      />
    );
  };

  const renderPrimaryAction = () => {
    if (nextStep !== undefined) {
      return (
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
      );
    }
    if (step === "actions") {
      return (
        <ActionFooter>
          <Button
            disabled={!canFinish}
            onClick={() => {
              finishSetup();
            }}
            pending={completeMutation.isPending && !finishingWithStarterActions}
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
      );
    }
    return (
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
    );
  };

  return (
    <AuthLayout>
      <BillingCheckoutResultNotice
        attempt={checkoutAttempt}
        billing={billing}
        checkoutId={checkoutId}
        onDismiss={onDismissCheckout}
      />
      <LazyMotion features={domAnimation}>
        <FirstStepVisitContext value={entrance?.isFirstVisit === true}>
          <StepReveal index={0} key={`${step}-title`}>
            <Text as="h1" className="text-center" size="title" weight="medium">
              {onboardingStepTitles[step]}
            </Text>
          </StepReveal>
          <StepReveal
            className="mt-3 flex items-center justify-center gap-3"
            index={1}
            key={`${step}-progress`}
          >
            <span className="text-caption text-muted-fg tabular-nums">
              Step {stepIndex + 1} of {steps.length}
            </span>
            <FlowProgress
              animated={
                entrance?.isFirstVisit === true && reducedMotion !== true
              }
              label="Onboarding progress"
              max={steps.length}
              value={stepIndex + 1}
            />
          </StepReveal>
          <div className="mt-6" key={step}>
            {renderStep()}
            <StepReveal className="mt-6" index={footerRevealIndex}>
              {renderPrimaryAction()}
            </StepReveal>
            <StepReveal
              className="mt-4 flex flex-col items-center gap-2"
              index={footerRevealIndex + 1}
            >
              {previousStep === undefined ? null : (
                <Button
                  onClick={() => {
                    goToStep(previousStep);
                  }}
                  size="sm"
                  variant="subtle-link"
                >
                  <Icon aria-hidden icon={ArrowLeft01Icon} />
                  Back
                </Button>
              )}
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
            </StepReveal>
          </div>
        </FirstStepVisitContext>
      </LazyMotion>
    </AuthLayout>
  );
};
