import { CheckmarkCircle02Icon } from "@hugeicons/core-free-icons";
import { PublicSiteLink } from "@quieter/app/components/public-site-link";
import { mailFeatures, termsUrl, privacyUrl } from "@quieter/app/env";
import { ONBOARDING_INTENT_OPTIONS } from "@quieter/app/features/onboarding/domain/onboarding-intents";
import type { OnboardingIntentId } from "@quieter/app/features/onboarding/domain/onboarding-intents";
import { BILLING_FEATURES } from "@quieter/billing/plans";
import type { RouterOutputs } from "@quieter/orpc";
import { Checkbox, CheckboxIndicator } from "@quieter/ui/checkbox";
import { cn } from "@quieter/ui/cn";
import { Field, FieldLabel } from "@quieter/ui/field";
import { Icon } from "@quieter/ui/icon";
import { Input } from "@quieter/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { Separator } from "@quieter/ui/separator";

import type { OnboardingDraft } from "../domain/onboarding-draft";
import { StepReveal } from "./step-reveal";

type OnboardingState = NonNullable<RouterOutputs["onboarding"]["getState"]>;

const TermsConsent = ({
  accepted,
  onAcceptedChange,
}: {
  accepted: boolean;
  onAcceptedChange: (next: boolean) => void;
}) => (
  <label
    className="flex items-start gap-3 text-caption text-muted-fg"
    htmlFor="onboarding-terms"
  >
    <Checkbox
      checked={accepted}
      id="onboarding-terms"
      onCheckedChange={onAcceptedChange}
    >
      <CheckboxIndicator />
    </Checkbox>
    {termsUrl && privacyUrl ? (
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
      </span>
    ) : (
      <span>
        I agree to the terms and privacy policy provided by my administrator.
      </span>
    )}
  </label>
);

const ConnectedGmail = ({
  mailboxes,
}: {
  mailboxes: OnboardingState["gmailMailboxes"];
}) => (
  <span className="flex min-w-0 items-center gap-1 text-micro text-muted-fg">
    <Icon aria-hidden icon={CheckmarkCircle02Icon} size={12} tone="success" />
    <span className="truncate">
      <span className="sr-only">Connected: </span>
      {mailboxes.length === 1
        ? mailboxes[0]?.emailAddress
        : `${mailboxes.length} connected`}
    </span>
  </span>
);

export const AboutStep = ({
  gmailMailboxes,
  name,
  onChange,
  onTermsAcceptedChange,
  onToggleIntent,
  organizationId,
  organizations,
  renameableTeam,
  selectedIntents,
  teamName,
  termsAccepted,
}: {
  gmailMailboxes: OnboardingState["gmailMailboxes"];
  name: string;
  onChange: (
    patch: Partial<
      Pick<OnboardingDraft, "name" | "organizationId" | "teamName">
    >
  ) => void;
  onTermsAcceptedChange: (accepted: boolean) => void;
  onToggleIntent: (intent: OnboardingIntentId) => void;
  organizationId: string | null;
  organizations: OnboardingState["organizations"];
  renameableTeam: OnboardingState["organizations"][number] | undefined;
  selectedIntents: OnboardingIntentId[];
  teamName: string;
  /** Null once consent is already on record. */
  termsAccepted: boolean | null;
}) => (
  <>
    <div className="space-y-4">
      <StepReveal index={2}>
        <Field>
          <FieldLabel htmlFor="onboarding-name">Name</FieldLabel>
          <Input
            autoComplete="name"
            chrome="subtle"
            id="onboarding-name"
            maxLength={120}
            onChange={(event) => {
              onChange({ name: event.target.value });
            }}
            placeholder="Your name"
            value={name}
          />
        </Field>
      </StepReveal>
      {organizations.length > 1 || renameableTeam !== undefined ? (
        <StepReveal className="space-y-4" index={3}>
          {organizations.length > 1 ? (
            <Field>
              <FieldLabel htmlFor="onboarding-team">Team</FieldLabel>
              <Select
                items={organizations.map(({ id, name: label }) => ({
                  label,
                  value: id,
                }))}
                onValueChange={(id) => {
                  onChange({ organizationId: id ?? undefined, teamName: "" });
                }}
                value={organizationId}
              >
                <SelectTrigger id="onboarding-team">
                  <SelectValue placeholder="Choose a team" />
                </SelectTrigger>
                <SelectContent>
                  {organizations.map(({ id, name: label }) => (
                    <SelectItem key={id} value={id}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          ) : null}
          {renameableTeam === undefined ? null : (
            <Field>
              <FieldLabel htmlFor="onboarding-team-name">
                Team name{" "}
                <span className="font-normal text-muted-fg">(optional)</span>
              </FieldLabel>
              <Input
                chrome="subtle"
                id="onboarding-team-name"
                maxLength={120}
                onChange={(event) => {
                  onChange({ teamName: event.target.value });
                }}
                placeholder={renameableTeam.name}
                value={teamName}
              />
            </Field>
          )}
        </StepReveal>
      ) : null}
    </div>

    {mailFeatures.managed && (
      <fieldset aria-labelledby="onboarding-intents" className="mt-6 min-w-0">
        <StepReveal index={4}>
          <h2 className="text-body font-medium text-fg" id="onboarding-intents">
            What brings you here?
          </h2>
        </StepReveal>
        <div className="mt-2 space-y-1">
          {ONBOARDING_INTENT_OPTIONS.map((option, index) => {
            if (option.id === "gmail" && !mailFeatures.gmail) {
              return null;
            }
            const checked = selectedIntents.includes(option.id);
            const inputId = `onboarding-intent-${option.id}`;
            return (
              <StepReveal index={5 + index} key={option.id}>
                <label
                  className={cn(
                    "flex cursor-default items-center gap-3 py-1.5 text-body transition-colors",
                    {
                      "text-fg": checked,
                      "text-muted-fg hover:text-fg": !checked,
                    }
                  )}
                  htmlFor={inputId}
                >
                  <Checkbox
                    checked={checked}
                    id={inputId}
                    onCheckedChange={() => {
                      onToggleIntent(option.id);
                    }}
                  >
                    <CheckboxIndicator />
                  </Checkbox>
                  <span className="mr-auto shrink-0">
                    {option.id === "api" && !mailFeatures.mcp
                      ? "Send via API"
                      : option.title}
                  </span>
                  {mailFeatures.billing &&
                  "requiresManagedBilling" in option ? (
                    <span className="shrink-0 text-micro text-muted-fg">
                      {BILLING_FEATURES.organizationDomains.requirementLabel}
                    </span>
                  ) : null}
                  {option.id === "gmail" && gmailMailboxes.length > 0 ? (
                    <ConnectedGmail mailboxes={gmailMailboxes} />
                  ) : null}
                </label>
              </StepReveal>
            );
          })}
        </div>
      </fieldset>
    )}

    {termsAccepted === null ? null : (
      <StepReveal className="mt-4 space-y-4" index={8}>
        <Separator />
        <TermsConsent
          accepted={termsAccepted}
          onAcceptedChange={onTermsAcceptedChange}
        />
      </StepReveal>
    )}
  </>
);
