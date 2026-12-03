"use client";

import { MailboxAccessPill } from "@quieter/app/features/mailbox/components/mailbox-access-pill";
import type { MailboxGrantRole } from "@quieter/app/features/mailbox/components/mailbox-access-pill";
import {
  mailboxGrantRoleOptions,
  mailboxGrantSelectItems,
  parseMailboxGrantRole,
} from "@quieter/app/features/settings/components/mailboxes-settings-shared";
import {
  SettingsCard,
  SettingsInsetRows,
  SettingsSection,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import type { RouterOutputs } from "@quieter/orpc";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { TextFieldInput } from "@quieter/ui/text-field";
import { useState } from "react";

import { MailboxVerificationCodeSettings } from "./mailbox-verification-code-settings";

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

const ManagedMailboxIntelligenceRow = ({
  autoLabelEnabled,
  autoLabelSwitchId,
  disabled,
  emailAddress,
  hasAutomationAccess,
  mailboxId,
  onAutoLabelChange,
}: {
  autoLabelEnabled: boolean;
  autoLabelSwitchId: string;
  disabled: boolean;
  emailAddress: string;
  hasAutomationAccess: boolean;
  mailboxId: string;
  onAutoLabelChange: (enabled: boolean) => void;
}) => (
  <SettingsSection
    description="Organize new messages for everyone using this inbox."
    anchor="intelligence"
    title="Intelligence"
  >
    <SettingsCard>
      <SettingsInsetRows>
        <label
          className={cn(
            settingsSurfaceVariants({ variant: "insetRow" }),
            "cursor-default gap-3"
          )}
          htmlFor={autoLabelSwitchId}
        >
          <span className="min-w-0 flex-1">
            <span className="block text-body text-fg">Auto-label</span>
            <span className="mt-0.5 block text-caption/5 text-muted-fg">
              Label new Inbox mail using existing shared labels.
              {!hasAutomationAccess && " Requires Pro access for this team."}
            </span>
          </span>
          <Switch
            aria-label={`Automatically label new mail for ${emailAddress}`}
            checked={autoLabelEnabled}
            className="shrink-0"
            size="sm"
            disabled={disabled}
            id={autoLabelSwitchId}
            onCheckedChange={onAutoLabelChange}
          >
            <SwitchThumb />
          </Switch>
        </label>
        <MailboxVerificationCodeSettings
          key={mailboxId}
          hasAutomationAccess={hasAutomationAccess}
          mailboxId={mailboxId}
        />
      </SettingsInsetRows>
    </SettingsCard>
  </SettingsSection>
);

export const ManagedMailboxAccessSection = ({
  canMakePrivate,
  details,
  detailManagedMembers,
  isAccessModePending,
  onAccessModeChange,
}: {
  canMakePrivate: boolean;
  details: ManagedMailboxDetails;
  detailManagedMembers: OrganizationMember[];
  isAccessModePending: boolean;
  onAccessModeChange: (input: {
    accessMode: "private" | "shared";
    ownerUserId?: string;
  }) => void;
}) => {
  const [isSelectingOwner, setIsSelectingOwner] = useState(false);
  const [selectedOwnerUserId, setSelectedOwnerUserId] = useState("");
  const isPrivate = details.mailbox.accessMode === "private";
  const hasWholeDomainRoute = details.mailbox.catchAllDomain !== null;
  const trimmedOwnerName = details.mailbox.ownerName?.trim() ?? "";
  const ownerEmail = details.mailbox.ownerEmail ?? "";
  const ownerDisplayName =
    [trimmedOwnerName, ownerEmail].find((value) => value !== "") ??
    "Unknown owner";
  const ownerItems = detailManagedMembers.map((member) => {
    const trimmedName = member.user.name?.trim() ?? "";
    return {
      label: trimmedName === "" ? member.user.email : trimmedName,
      value: member.userId,
    };
  });
  const effectiveOwnerUserId = ownerItems.some(
    (ownerItem) => ownerItem.value === selectedOwnerUserId
  )
    ? selectedOwnerUserId
    : "";

  return (
    <SettingsSection
      description={
        isPrivate
          ? "This mailbox belongs to one person. Team membership alone never grants access."
          : "Team members reach this inbox through direct or division grants."
      }
      title="Access"
    >
      <SettingsCard>
        <SettingsInsetRows>
          <div
            className={cn(
              settingsSurfaceVariants({ variant: "insetRow" }),
              "gap-4"
            )}
          >
            <span className="min-w-0 flex-1">
              <span className="block text-body text-fg">Type</span>
              <span className="mt-0.5 block text-caption/5 text-muted-fg">
                {isPrivate
                  ? "Private mailbox for a single person"
                  : "Shared inbox with roles and division access"}
              </span>
            </span>
            <span className="shrink-0 text-body text-muted-fg">
              {isPrivate ? "Private" : "Shared"}
            </span>
          </div>
          {isPrivate && (
            <>
              <div
                className={cn(
                  settingsSurfaceVariants({ variant: "insetRow" }),
                  "gap-4"
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body text-fg">
                    {ownerDisplayName}
                  </span>
                  <span className="block truncate text-caption text-muted-fg">
                    {ownerEmail}
                  </span>
                </span>
                <span className="shrink-0 text-body text-muted-fg">Owner</span>
              </div>
              <div
                className={cn(
                  settingsSurfaceVariants({ variant: "insetRow" }),
                  "gap-4"
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-body text-fg">
                    Convert to shared inbox
                  </span>
                  <span className="mt-0.5 block max-w-md text-caption/5 text-muted-fg">
                    Ownership is removed and current access stays in place.
                    Division grants must be added separately.
                  </span>
                </span>
                <Button
                  disabled={isAccessModePending}
                  onClick={() => {
                    onAccessModeChange({ accessMode: "shared" });
                  }}
                  pending={isAccessModePending}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  Convert to shared
                </Button>
              </div>
            </>
          )}
          {canMakePrivate && !hasWholeDomainRoute && isSelectingOwner && (
            <>
              <div
                className={cn(
                  settingsSurfaceVariants({ variant: "insetRow" }),
                  "gap-4"
                )}
              >
                <span className="min-w-0 flex-1 text-body text-fg">Owner</span>
                <Select
                  items={ownerItems}
                  onValueChange={(value) => {
                    if (value !== null && value !== undefined && value !== "") {
                      setSelectedOwnerUserId(value);
                    }
                  }}
                  value={effectiveOwnerUserId}
                >
                  <SelectTrigger
                    aria-label="New mailbox owner"
                    className="max-w-56"
                    size="sm"
                    variant="ghost"
                  >
                    <SelectValue placeholder="Select owner" />
                  </SelectTrigger>
                  <SelectContent align="end">
                    {ownerItems.map((ownerItem) => (
                      <SelectItem key={ownerItem.value} value={ownerItem.value}>
                        {ownerItem.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div
                className={cn(
                  settingsSurfaceVariants({ variant: "insetRow" }),
                  "gap-3"
                )}
              >
                <span className="min-w-0 flex-1 text-caption/5 text-muted-fg">
                  All existing access is removed. Only the selected owner keeps
                  access.
                </span>
                <Button
                  disabled={effectiveOwnerUserId === "" || isAccessModePending}
                  onClick={() => {
                    onAccessModeChange({
                      accessMode: "private",
                      ownerUserId: effectiveOwnerUserId,
                    });
                    setIsSelectingOwner(false);
                  }}
                  pending={isAccessModePending}
                  size="sm"
                  type="button"
                >
                  {isPrivate ? "Transfer ownership" : "Make private"}
                </Button>
                <Button
                  disabled={isAccessModePending}
                  onClick={() => {
                    setIsSelectingOwner(false);
                  }}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Cancel
                </Button>
              </div>
            </>
          )}
          {canMakePrivate && (hasWholeDomainRoute || !isSelectingOwner) && (
            <div
              className={cn(
                settingsSurfaceVariants({ variant: "insetRow" }),
                "gap-4"
              )}
            >
              <span className="min-w-0 flex-1">
                <span className="block text-body text-fg">
                  {isPrivate ? "Transfer ownership" : "Make private mailbox"}
                </span>
                <span className="mt-0.5 block max-w-md text-caption/5 text-muted-fg">
                  {hasWholeDomainRoute
                    ? "Change or disable the whole-domain route in Domains first."
                    : "Choose one owner and remove all existing direct and division access."}
                </span>
              </span>
              <Button
                disabled={hasWholeDomainRoute || isAccessModePending}
                onClick={() => {
                  setIsSelectingOwner(true);
                }}
                pending={isAccessModePending}
                size="sm"
                type="button"
                variant="outline"
              >
                {isPrivate ? "Transfer ownership" : "Make private"}
              </Button>
            </div>
          )}
        </SettingsInsetRows>
      </SettingsCard>
    </SettingsSection>
  );
};

export const ManagedMailboxDetailSettings = ({
  canMakePrivate,
  detailManagedDivisions,
  detailManagedMembers,
  details,
  emailAddress,
  hasAutomationAccess,
  includeApiMessagesSwitchId,
  isContentManager,
  isAccessModePending,
  isUpdatePending,
  mailboxId,
  onAccessModeChange,
  onAutoLabelChange,
  onDivisionGrantChange,
  onMemberGrantChange,
  onUpdateMailbox,
}: {
  canMakePrivate: boolean;
  detailManagedDivisions: Division[];
  detailManagedMembers: OrganizationMember[];
  details: ManagedMailboxDetails;
  emailAddress: string;
  hasAutomationAccess: boolean;
  includeApiMessagesSwitchId: string;
  isContentManager: boolean;
  isAccessModePending: boolean;
  isUpdatePending: boolean;
  mailboxId: string;
  onAccessModeChange: (input: {
    accessMode: "private" | "shared";
    ownerUserId?: string;
  }) => void;
  onAutoLabelChange: (enabled: boolean) => void;
  onDivisionGrantChange: (
    divisionId: string,
    role: MailboxGrantRole | null
  ) => void;
  onMemberGrantChange: (userId: string, role: MailboxGrantRole | null) => void;
  onUpdateMailbox: (
    input: {
      displayName?: string;
      divisionId?: string | null;
      includeApiSentMessages?: boolean;
    },
    onSettled?: () => void
  ) => void;
}) => {
  const [displayNameDraft, setDisplayNameDraft] = useState<string | null>(null);
  const autoLabelSwitchId = `managed-auto-label-${mailboxId}`;
  const isPrivate = details.mailbox.accessMode === "private";
  const { catchAllDomain } = details.mailbox;
  const isDomainMailbox = emailAddress.startsWith("*@");
  let routingDescription = isDomainMailbox
    ? "Whole-domain delivery is off. This inbox keeps its history. It can receive and send again when it is the whole-domain destination."
    : "Receives mail addressed to this inbox only.";
  if (catchAllDomain !== null) {
    routingDescription = `${isDomainMailbox ? "Receives" : "Also receives"} mail addressed to any address at ${catchAllDomain} unless another mailbox uses that address.`;
  }

  return (
    <>
      <SettingsSection
        description={
          isPrivate
            ? "Set the display name for this mailbox."
            : "Set the display name and primary division for this inbox."
        }
        title={isPrivate ? "Mailbox" : "Shared inbox"}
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
                aria-label={
                  isPrivate
                    ? "Mailbox display name"
                    : "Shared inbox display name"
                }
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
            {!isPrivate && (
              <div
                className={cn(
                  settingsSurfaceVariants({ variant: "insetRow" }),
                  "gap-4"
                )}
              >
                <span className="min-w-0 flex-1 text-body text-fg">
                  Primary division
                </span>
                <Select
                  items={[
                    { label: "Unassigned", value: "none" },
                    ...detailManagedDivisions.map((division) => ({
                      label: division.name,
                      value: division.id,
                    })),
                  ]}
                  onValueChange={(value) => {
                    onUpdateMailbox({
                      divisionId: value === "none" ? null : value,
                    });
                  }}
                  value={details.mailbox.divisionId ?? "none"}
                >
                  <SelectTrigger
                    aria-label="Primary division"
                    pending={isUpdatePending}
                    size="sm"
                    variant="ghost"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent align="end">
                    <SelectItem value="none">Unassigned</SelectItem>
                    {detailManagedDivisions.map((division) => (
                      <SelectItem key={division.id} value={division.id}>
                        {division.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div
              className={cn(
                settingsSurfaceVariants({ variant: "insetRow" }),
                "gap-4"
              )}
            >
              <span className="min-w-0 flex-1">
                <span className="block text-body text-fg">
                  Whole-domain delivery
                </span>
                <span className="mt-0.5 block text-caption/5 text-muted-fg">
                  {routingDescription}
                </span>
              </span>
              <span className="shrink-0 text-caption text-muted-fg">
                {details.mailbox.catchAllDomain === null
                  ? "Off"
                  : `*@${details.mailbox.catchAllDomain}`}
              </span>
            </div>
            {isContentManager && (
              <label
                className={cn(
                  settingsSurfaceVariants({ variant: "insetRow" }),
                  "cursor-default gap-3"
                )}
                htmlFor={includeApiMessagesSwitchId}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-body text-fg">
                    Include API messages
                  </span>
                  <span className="mt-0.5 block text-caption/5 text-muted-fg">
                    Also show messages sent from this exact address through the
                    team API.
                  </span>
                </span>
                <Switch
                  aria-label={`Show API messages sent from ${emailAddress}`}
                  checked={details.mailbox.includeApiSentMessages}
                  className="shrink-0"
                  size="sm"
                  id={includeApiMessagesSwitchId}
                  onCheckedChange={(includeApiSentMessages) => {
                    onUpdateMailbox({ includeApiSentMessages });
                  }}
                >
                  <SwitchThumb />
                </Switch>
              </label>
            )}
          </SettingsInsetRows>
        </SettingsCard>
      </SettingsSection>

      {isContentManager && (
        <ManagedMailboxIntelligenceRow
          autoLabelEnabled={details.mailbox.autoLabelEnabled}
          autoLabelSwitchId={autoLabelSwitchId}
          disabled={!hasAutomationAccess}
          emailAddress={emailAddress}
          hasAutomationAccess={hasAutomationAccess}
          mailboxId={mailboxId}
          onAutoLabelChange={onAutoLabelChange}
        />
      )}

      <ManagedMailboxAccessSection
        key={mailboxId}
        canMakePrivate={canMakePrivate}
        details={details}
        detailManagedMembers={detailManagedMembers}
        isAccessModePending={isAccessModePending}
        onAccessModeChange={onAccessModeChange}
      />
      {!isPrivate && (
        <SettingsSection
          description="Give an entire division the same level of access to this inbox."
          title="Division access"
        >
          <SettingsCard>
            {detailManagedDivisions.length > 0 ? (
              <SettingsInsetRows>
                {detailManagedDivisions.map((division) => {
                  const grant = details.divisionGrants.find(
                    (item) => item.divisionId === division.id
                  );
                  return (
                    <div
                      className={cn(
                        settingsSurfaceVariants({ variant: "insetRow" }),
                        "gap-3"
                      )}
                      key={division.id}
                    >
                      <span className="min-w-0 flex-1 truncate text-body text-fg">
                        {division.name}
                      </span>
                      <Select
                        items={mailboxGrantSelectItems}
                        onValueChange={(value) => {
                          if ((value ?? "") === "" || value === "none") {
                            onDivisionGrantChange(division.id, null);
                            return;
                          }
                          const role = parseMailboxGrantRole(value ?? "");
                          if (role === null) {
                            return;
                          }
                          onDivisionGrantChange(division.id, role);
                        }}
                        value={grant?.role ?? "none"}
                      >
                        <SelectTrigger
                          aria-label={`${division.name} mailbox role`}
                          size="sm"
                          variant="ghost"
                        >
                          {grant ? (
                            <MailboxAccessPill role={grant.role} />
                          ) : (
                            <span className="text-muted-fg">No access</span>
                          )}
                        </SelectTrigger>
                        <SelectContent align="end">
                          <SelectItem value="none">No access</SelectItem>
                          {mailboxGrantRoleOptions.map((role) => (
                            <SelectItem key={role.value} value={role.value}>
                              <MailboxAccessPill role={role.value} />
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  );
                })}
              </SettingsInsetRows>
            ) : (
              <p className="p-6 text-body text-muted-fg">
                This team has no divisions yet.
              </p>
            )}
          </SettingsCard>
        </SettingsSection>
      )}

      {(!isPrivate || isContentManager) && (
        <SettingsSection
          description={
            isPrivate
              ? "Give an individual team member access to this mailbox. The owner always keeps access."
              : "A member keeps the strongest role from their direct grant and divisions. To revoke access, remove the direct grant and the grants from every listed division, or remove the member from those divisions."
          }
          title={isPrivate ? "Member access" : "Direct member access"}
        >
          <SettingsCard>
            <SettingsInsetRows>
              {(isPrivate
                ? detailManagedMembers.filter(
                    (member) => member.userId !== details.mailbox.ownerUserId
                  )
                : detailManagedMembers
              ).map((member) => {
                const grant = details.directGrants.find(
                  (item) => item.userId === member.userId
                );
                const access = details.memberAccess.find(
                  (item) => item.userId === member.userId
                );
                const trimmedName = member.user.name?.trim() ?? "";
                const memberName =
                  trimmedName === "" ? member.user.email : member.user.name;
                return (
                  <div
                    className={cn(
                      settingsSurfaceVariants({ variant: "insetRow" }),
                      "gap-3"
                    )}
                    key={member.id}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body text-fg">
                        {memberName}
                      </span>
                      <span className="block truncate text-caption text-muted-fg">
                        {member.user.email}
                      </span>
                      {access?.role && (
                        <span className="flex flex-wrap items-center gap-1 text-caption text-muted-fg">
                          Effective access
                          <MailboxAccessPill role={access.role} />
                        </span>
                      )}
                      {access?.divisionGrants.map((division) => (
                        <span
                          className="flex flex-wrap items-center gap-1 text-caption text-muted-fg"
                          key={division.divisionId}
                        >
                          {division.divisionName}
                          <MailboxAccessPill role={division.role} />
                        </span>
                      ))}
                    </span>
                    <Select
                      items={mailboxGrantSelectItems.map((item) =>
                        item.value === "none"
                          ? { ...item, label: "No direct grant" }
                          : item
                      )}
                      onValueChange={(value) => {
                        if ((value ?? "") === "" || value === "none") {
                          onMemberGrantChange(member.userId, null);
                          return;
                        }
                        const role = parseMailboxGrantRole(value ?? "");
                        if (role === null) {
                          return;
                        }
                        onMemberGrantChange(member.userId, role);
                      }}
                      value={grant?.role ?? "none"}
                    >
                      <SelectTrigger
                        aria-label={`${member.user.email} mailbox role`}
                        size="sm"
                        variant="ghost"
                      >
                        {grant ? (
                          <MailboxAccessPill role={grant.role} />
                        ) : (
                          <span className="text-muted-fg">No direct grant</span>
                        )}
                      </SelectTrigger>
                      <SelectContent align="end">
                        <SelectItem value="none">No direct grant</SelectItem>
                        {mailboxGrantRoleOptions.map((role) => (
                          <SelectItem key={role.value} value={role.value}>
                            <MailboxAccessPill role={role.value} />
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                );
              })}
            </SettingsInsetRows>
          </SettingsCard>
        </SettingsSection>
      )}
    </>
  );
};
