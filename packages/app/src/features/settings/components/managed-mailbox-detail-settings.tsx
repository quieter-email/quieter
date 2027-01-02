"use client";

import { mailFeatures } from "@quieter/app/env";
import {
  everyoneAccessDescription,
  everyoneAccessTitle,
  getMailboxAccessChoices,
  getMailboxAccessGrantKey,
  getMemberDisplayName,
  MailboxAccessPicker,
  MailboxAccessRow,
} from "@quieter/app/features/settings/components/mailbox-access-grants";
import type { MailboxAccessGrant } from "@quieter/app/features/settings/components/mailbox-detail-mutation-types";
import { MailboxPreferenceOverrideRow } from "@quieter/app/features/settings/components/mailbox-preference-controls";
import {
  SettingsCard,
  SettingsInsetRows,
  SettingsSection,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import { INTELLIGENCE_PREFERENCES } from "@quieter/app/features/settings/domain/mailbox-preferences";
import type {
  MailboxPreferenceKey,
  MailboxPreferenceState,
} from "@quieter/app/features/settings/domain/mailbox-preferences";
import type { RouterOutputs } from "@quieter/orpc";
import { cn } from "@quieter/ui/cn";
import { Pill } from "@quieter/ui/pill";
import { TextFieldInput } from "@quieter/ui/text-field";
import { useState } from "react";

import {
  MailboxIntelligenceSection,
  useFeatureCoverageLabel,
} from "./mailbox-intelligence-section";

type ManagedMailboxDetails = RouterOutputs["mail"]["getManagedMailboxDetails"];

type OrganizationMember = {
  id: string;
  user: { email: string; name: string | null };
  userId: string;
};

type Division = {
  id: string;
  name: string;
};

const ManagedMailboxIntelligenceRows = ({
  connected,
  emailAddress,
  hasAutomationAccess,
  mailboxId,
  onPreferenceChange,
  pending,
  preferences,
}: {
  connected: boolean;
  emailAddress: string;
  hasAutomationAccess: boolean;
  mailboxId: string;
  onPreferenceChange: (
    key: MailboxPreferenceKey,
    enabled: boolean | null
  ) => void;
  pending: boolean;
  preferences: MailboxPreferenceState;
}) => {
  const getCoverageLabel = useFeatureCoverageLabel(
    mailboxId,
    connected && hasAutomationAccess
  );
  return INTELLIGENCE_PREFERENCES.map(({ feature, key }) => (
    <MailboxPreferenceOverrideRow
      coverage={feature && getCoverageLabel(feature)}
      emailAddress={emailAddress}
      hasAutomationAccess={hasAutomationAccess}
      key={key}
      onChange={(enabled) => {
        onPreferenceChange(key, enabled);
      }}
      pending={pending}
      preferenceKey={key}
      preferences={preferences}
    />
  ));
};

export const ManagedMailboxAccessSection = ({
  details,
  detailManagedDivisions,
  detailManagedMembers,
  isAccessLoading,
  isAccessPending,
  onAccessChange,
}: {
  details: ManagedMailboxDetails;
  detailManagedDivisions: Division[];
  detailManagedMembers: OrganizationMember[];
  isAccessLoading: boolean;
  isAccessPending: boolean;
  onAccessChange: (grant: MailboxAccessGrant) => void;
}) => {
  const { canManageAccess } = details;
  const { everyoneRole, ownerEmail, ownerName, ownerUserId } = details.mailbox;
  const directGrants = details.directGrants.filter(
    (grant) => grant.userId !== ownerUserId
  );
  const needsOwner =
    ownerUserId === null &&
    !directGrants.some((grant) => grant.role === "manager");
  const grantedKeys = new Set([
    ...(ownerUserId === null ? [] : [`person:${ownerUserId}`]),
    ...directGrants.map((grant) => `person:${grant.userId}`),
    ...details.divisionGrants.map((grant) => `division:${grant.divisionId}`),
    ...(everyoneRole === null ? [] : ["everyone"]),
  ]);
  const getPersonDescription = (userId: string, email: string) => {
    const divisionNames =
      details.memberAccess
        .find((access) => access.userId === userId)
        ?.divisionGrants.map((grant) => grant.divisionName) ?? [];
    return divisionNames.length === 0
      ? email
      : `${email}, also through ${divisionNames.join(", ")}`;
  };
  const renderRow = (
    grant: MailboxAccessGrant,
    title: string,
    description: string
  ) => (
    <MailboxAccessRow
      description={description}
      disabled={isAccessPending}
      grant={grant}
      key={getMailboxAccessGrantKey(grant)}
      onChange={onAccessChange}
      readOnly={!canManageAccess || needsOwner}
      title={title}
    />
  );

  return (
    <SettingsSection
      description={
        canManageAccess && needsOwner
          ? "Choose a team member as the first manager. They’ll also own this mailbox."
          : undefined
      }
      title="Access"
    >
      <SettingsCard>
        {canManageAccess ? (
          <div className={settingsSurfaceVariants({ variant: "body" })}>
            <MailboxAccessPicker
              choices={getMailboxAccessChoices({
                divisions: detailManagedDivisions,
                grantedKeys,
                members: detailManagedMembers,
                needsOwner,
              })}
              disabled={isAccessPending}
              isLoading={isAccessLoading}
              needsOwner={needsOwner}
              onAdd={onAccessChange}
            />
          </div>
        ) : null}
        <SettingsInsetRows
          className={cn("mb-2.5", { "mt-2.5": !canManageAccess })}
          density="compact"
        >
          {ownerUserId === null
            ? null
            : renderRow(
                { kind: "person", role: "manager", userId: ownerUserId },
                [ownerName?.trim() ?? "", ownerEmail ?? ""].find(
                  (value) => value !== ""
                ) ?? "Unknown owner",
                getPersonDescription(ownerUserId, ownerEmail ?? "")
              )}
          {directGrants.map((grant) =>
            renderRow(
              { kind: "person", role: grant.role, userId: grant.userId },
              getMemberDisplayName({
                user: { email: grant.email, name: grant.name },
                userId: grant.userId,
              }),
              getPersonDescription(grant.userId, grant.email)
            )
          )}
          {details.divisionGrants.map((grant) =>
            renderRow(
              {
                divisionId: grant.divisionId,
                kind: "division",
                role: grant.role,
              },
              grant.divisionName,
              "Division"
            )
          )}
          {everyoneRole === null
            ? null
            : renderRow(
                { kind: "everyone", role: everyoneRole },
                everyoneAccessTitle,
                everyoneAccessDescription
              )}
        </SettingsInsetRows>
      </SettingsCard>
    </SettingsSection>
  );
};

export const ManagedMailboxDetailSettings = ({
  connected,
  detailManagedDivisions,
  detailManagedMembers,
  details,
  emailAddress,
  hasAutomationAccess,
  isAccessLoading,
  isAccessPending,
  isContentManager,
  isPreferencePending,
  isUpdatePending,
  mailboxId,
  onAccessChange,
  onPreferenceChange,
  onUpdateMailbox,
  shared,
}: {
  connected: boolean;
  detailManagedDivisions: Division[];
  detailManagedMembers: OrganizationMember[];
  details: ManagedMailboxDetails;
  emailAddress: string;
  hasAutomationAccess: boolean;
  isAccessLoading: boolean;
  isAccessPending: boolean;
  isContentManager: boolean;
  isPreferencePending: boolean;
  isUpdatePending: boolean;
  mailboxId: string;
  onAccessChange: (grant: MailboxAccessGrant) => void;
  onPreferenceChange: (
    key: MailboxPreferenceKey,
    enabled: boolean | null
  ) => void;
  onUpdateMailbox: (
    input: { displayName?: string },
    onSettled?: () => void
  ) => void;
  shared: boolean;
}) => {
  const [displayNameDraft, setDisplayNameDraft] = useState<string | null>(null);
  const { catchAllDomain } = details.mailbox;
  const isDomainMailbox = emailAddress.startsWith("*@");
  let routingDescription = isDomainMailbox
    ? "This inbox keeps its history. It can receive and send again when it is the domain’s catch-all destination."
    : "Receives mail addressed to this inbox only.";
  if (catchAllDomain !== null) {
    routingDescription = `${isDomainMailbox ? "Receives" : "Also receives"} mail sent to addresses at ${catchAllDomain} that don’t have their own mailbox.`;
  }

  return (
    <>
      <SettingsSection
        description="Set the display name for this mailbox."
        title="Mailbox"
      >
        <SettingsCard>
          <SettingsInsetRows>
            <div
              className={cn(
                settingsSurfaceVariants({ variant: "insetRow" }),
                "gap-4"
              )}
            >
              <span className="min-w-0 flex-1 text-body text-fg">
                Display name
              </span>
              <TextFieldInput
                aria-label="Mailbox display name"
                className="max-w-64"
                disabled={isUpdatePending}
                value={displayNameDraft ?? details.mailbox.displayName ?? ""}
                onChange={(event) => {
                  setDisplayNameDraft(event.currentTarget.value);
                }}
                key={`${mailboxId}-display-name`}
                onBlur={(event) => {
                  const displayName = event.currentTarget.value.trim();
                  if (displayName === (details.mailbox.displayName ?? "")) {
                    setDisplayNameDraft(null);
                    return;
                  }
                  onUpdateMailbox({ displayName }, () => {
                    setDisplayNameDraft(null);
                  });
                }}
                placeholder="Display name"
              />
            </div>
            <div
              className={cn(
                settingsSurfaceVariants({ variant: "insetRow" }),
                "gap-4"
              )}
            >
              <span className="min-w-0 flex-1">
                <span className="block text-body text-fg">
                  Catch-all delivery
                </span>
                <span className="mt-0.5 block text-caption/5 text-muted-fg">
                  {routingDescription}
                </span>
              </span>
              <Pill tone={catchAllDomain === null ? "neutral" : "success"}>
                {catchAllDomain === null ? "Off" : "On"}
              </Pill>
            </div>
            {isContentManager && !details.mailbox.agentMailbox && (
              <MailboxPreferenceOverrideRow
                emailAddress={emailAddress}
                hasAutomationAccess={hasAutomationAccess}
                onChange={(enabled) => {
                  onPreferenceChange("includeApiSentMessages", enabled);
                }}
                pending={isPreferencePending}
                preferenceKey="includeApiSentMessages"
                preferences={details.mailboxPreferences}
              />
            )}
          </SettingsInsetRows>
        </SettingsCard>
      </SettingsSection>

      <ManagedMailboxAccessSection
        details={details}
        detailManagedDivisions={detailManagedDivisions}
        detailManagedMembers={detailManagedMembers}
        isAccessLoading={isAccessLoading}
        isAccessPending={isAccessPending}
        onAccessChange={onAccessChange}
      />

      {mailFeatures.assistant && isContentManager && (
        <MailboxIntelligenceSection
          connected={connected}
          hasAutomationAccess={hasAutomationAccess}
          mailboxId={mailboxId}
          shared={shared}
        >
          <ManagedMailboxIntelligenceRows
            connected={connected}
            emailAddress={emailAddress}
            hasAutomationAccess={hasAutomationAccess}
            mailboxId={mailboxId}
            onPreferenceChange={onPreferenceChange}
            pending={isPreferencePending}
            preferences={details.mailboxPreferences}
          />
        </MailboxIntelligenceSection>
      )}
    </>
  );
};
