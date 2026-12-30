"use client";

import { ArrowLeft01Icon, Mail01Icon } from "@hugeicons/core-free-icons";
import { mailFeatures, appName } from "@quieter/app/env";
import { useAddMailboxSettingsStore } from "@quieter/app/features/settings/components/add-mailbox-settings-store";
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
import { runDetached } from "@quieter/app/features/settings/components/mailboxes-settings-shared";
import { organizationDivisionsQueryOptions } from "@quieter/app/features/settings/components/organization-settings/divisions-query";
import {
  fullOrganizationQueryOptions,
  hasOrganizationRole,
} from "@quieter/app/features/settings/components/organization-settings/domain";
import { organizationMailDomainsQueryOptions } from "@quieter/app/features/settings/components/organization-settings/mail-domains";
import {
  SettingsCard,
  SettingsInsetRow,
  SettingsInsetRows,
  SettingsNavigationRow,
  SettingsPageHeader,
  SettingsRows,
  SettingsSection,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import { useSettingsTeam } from "@quieter/app/features/settings/components/use-settings-team";
import { authClient } from "@quieter/app/lib/auth";
import { toastError } from "@quieter/app/lib/error-toast";
import {
  mailboxSetupHint,
  openGoogleAccountLink,
} from "@quieter/app/lib/google-account-link";
import { getMailboxesQueryKey } from "@quieter/app/lib/mailboxes-query";
import { orpc } from "@quieter/app/lib/orpc";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { Checkbox, CheckboxIndicator } from "@quieter/ui/checkbox";
import { Field, FieldDescription, FieldLabel } from "@quieter/ui/field";
import { Icon } from "@quieter/ui/icon";
import { InputAddon, InputGroup } from "@quieter/ui/input-group";
import { entranceMotionVariants } from "@quieter/ui/motion";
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
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useSelector } from "@tanstack/react-store";
import { useState } from "react";

import { useMailboxRoute } from "./use-mailbox-route";

const AddMailboxTeamForm = ({
  isManagedFormVisible,
  onNavigateToMailbox,
  organizations,
  setIsManagedFormVisible,
  team,
  teamId,
}: Pick<
  ReturnType<typeof useSettingsTeam>,
  "organizations" | "team" | "teamId"
> & {
  isManagedFormVisible: boolean;
  onNavigateToMailbox: (mailboxId: string) => Promise<void>;
  setIsManagedFormVisible: (visible: boolean) => void;
}) => {
  const queryClient = useQueryClient();
  const session = authClient.useSession().data;
  const navigate = useNavigate();
  const { backToMailboxes, gmailReturnTo, inConsole, mailboxLink } =
    useMailboxRoute();
  const [managedDomain, setManagedDomain] = useState<string | null>(null);
  const workflowStore = useAddMailboxSettingsStore();
  const {
    isStartingGmail,
    managedAddressMode,
    managedDisplayName,
    managedGrants,
    managedLocalPart,
    receiveWholeDomain,
  } = useSelector(workflowStore, (state) => state);
  const isManagedQueryEnabled = isManagedFormVisible && teamId !== "";
  const { data: managedDomainsData, isLoading: areManagedDomainsLoading } =
    useQuery({
      ...organizationMailDomainsQueryOptions(teamId),
      enabled: isManagedQueryEnabled,
    });
  const {
    data: createManagedOrganization,
    isPending: isCreateManagedOrganizationPending,
  } = useQuery({
    ...fullOrganizationQueryOptions(teamId),
    enabled: isManagedQueryEnabled,
  });
  const { data: managedDivisionsData } = useQuery({
    ...organizationDivisionsQueryOptions(teamId),
    enabled: isManagedQueryEnabled,
  });
  const verifiedDomains = (managedDomainsData?.domains ?? []).filter(
    (domain) => domain.inboundStatus === "verified"
  );
  const domainSetup = (
    <>
      Before creating a mailbox, verify a domain for sending and receiving in{" "}
      <Button
        nativeButton={false}
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The render slot supplies an anchor.
        role="link"
        size="text"
        variant="link"
        render={
          <Link
            to="/console"
            search={{ organizationId: teamId, view: "domains" }}
          />
        }
      >
        {inConsole ? "Domains" : "Console"}
      </Button>
      .
    </>
  );
  const isDomainMode = managedAddressMode === "domain";
  const domainChoices = isDomainMode
    ? verifiedDomains.filter((domain) => domain.catchAll === null)
    : verifiedDomains;
  const selectedDomainRecord = domainChoices.find(
    (domain) => domain.id === managedDomain
  );
  if (
    managedDomain !== null &&
    managedDomainsData !== undefined &&
    selectedDomainRecord === undefined
  ) {
    setManagedDomain(null);
  }
  const wholeDomainUnavailable =
    receiveWholeDomain &&
    selectedDomainRecord !== undefined &&
    selectedDomainRecord.catchAll !== null;
  const selectedDomain = selectedDomainRecord?.domain ?? "";
  const trimmedLocalPart = managedLocalPart.trim();
  const createManagedMember = createManagedOrganization?.members.find(
    (member) => member.userId === session?.user.id
  );
  const canCreateManagedMailbox =
    createManagedMember !== undefined &&
    (hasOrganizationRole(createManagedMember.role, "owner") ||
      hasOrganizationRole(createManagedMember.role, "admin"));

  const managedDivisions = managedDivisionsData?.divisions ?? [];
  const grantableMembers = (createManagedOrganization?.members ?? []).filter(
    (member) => member.userId !== session?.user.id
  );
  const updateManagedGrant = (grant: MailboxAccessGrant) => {
    const key = getMailboxAccessGrantKey(grant);
    const isRevoked = grant.role === null;
    workflowStore.setState((state) => ({
      ...state,
      managedGrants: isRevoked
        ? state.managedGrants.filter(
            (item) => getMailboxAccessGrantKey(item) !== key
          )
        : [
            ...state.managedGrants.filter(
              (item) => getMailboxAccessGrantKey(item) !== key
            ),
            grant,
          ],
    }));
  };
  const getPendingGrantLabels = (grant: MailboxAccessGrant) => {
    if (grant.kind === "person") {
      const member = grantableMembers.find(
        (item) => item.userId === grant.userId
      );
      return {
        description: member?.user.email,
        title:
          member === undefined ? "Team member" : getMemberDisplayName(member),
      };
    }
    if (grant.kind === "division") {
      return {
        description: "Division",
        title:
          managedDivisions.find((division) => division.id === grant.divisionId)
            ?.name ?? "Division",
      };
    }
    return {
      description: everyoneAccessDescription,
      title: everyoneAccessTitle,
    };
  };

  const createManagedMailboxMutation = useMutation({
    ...orpc.mail.createManagedMailbox.mutationOptions(),
    mutationKey: ["mail", "create-managed-mailbox"],
    onSuccess: async (_result, input) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getMailboxesQueryKey() }),
        queryClient.invalidateQueries({
          queryKey: organizationMailDomainsQueryOptions(input.organizationId)
            .queryKey,
        }),
      ]);
      toast.success("Mailbox created.");
    },
  });

  const hasFormMessage =
    wholeDomainUnavailable ||
    !(isCreateManagedOrganizationPending || canCreateManagedMailbox) ||
    createManagedMailboxMutation.isError;

  const startGmailConnection = async () => {
    workflowStore.setState((state) => ({
      ...state,
      isStartingGmail: true,
    }));
    try {
      await openGoogleAccountLink({
        organizationId: teamId,
        queryClient,
        returnTo: gmailReturnTo(),
      });
    } catch (error) {
      toastError(error, {
        boundary: "gmail-connect",
        fallback: "Could not start Gmail connection.",
      });
    } finally {
      workflowStore.setState((state) => ({
        ...state,
        isStartingGmail: false,
      }));
    }
  };

  const goBack = () => {
    createManagedMailboxMutation.reset();
    if (mailFeatures.gmail) {
      setIsManagedFormVisible(false);
    } else {
      runDetached(backToMailboxes);
    }
  };

  return (
    <div className={settingsSurfaceVariants({ variant: "page" })}>
      <SettingsPageHeader
        action={
          organizations.length > 1 ? (
            <Select
              items={organizations.map((organization) => ({
                label: organization.name,
                value: organization.id,
              }))}
              onValueChange={(value) => {
                if (value === null || value === teamId) {
                  return;
                }
                runDetached(async () => {
                  await navigate(
                    mailboxLink({ mailboxView: "add", organizationId: value })
                  );
                });
              }}
              value={teamId}
            >
              <SelectTrigger aria-label="Team" size="sm" variant="ghost">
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
          ) : undefined
        }
        title="Add a mailbox"
      >
        {mailFeatures.gmail && mailFeatures.managed
          ? "Connect Gmail and its calendars, or create a mailbox with your own domain."
          : mailboxSetupHint}
      </SettingsPageHeader>

      <div
        className={entranceMotionVariants({ effect: "slide" })}
        key={isManagedFormVisible ? "address" : "choose"}
      >
        {isManagedFormVisible || !mailFeatures.gmail ? null : (
          <SettingsRows>
            <SettingsNavigationRow
              description={
                mailFeatures.managed
                  ? "Connect your Gmail inbox and Google Calendar. They stay private to you."
                  : "Only you can access this inbox. You can connect Google Calendar separately."
              }
              disabled={isStartingGmail || teamId === ""}
              icon={<Icon aria-hidden icon={Mail01Icon} />}
              onClick={() => {
                runDetached(startGmailConnection);
              }}
              title={isStartingGmail ? "Opening Google" : "Gmail"}
            />
            {mailFeatures.managed && (
              <SettingsNavigationRow
                description="Create a custom mailbox with your own domain."
                disabled={teamId === ""}
                icon={<Icon aria-hidden icon={Mail01Icon} />}
                onClick={() => {
                  setIsManagedFormVisible(true);
                }}
                title={`${appName} managed mailbox`}
              />
            )}
          </SettingsRows>
        )}

        {isManagedFormVisible ? (
          <SettingsSection title="Mailbox address">
            <SettingsCard>
              <div className={settingsSurfaceVariants({ variant: "body" })}>
                <Field>
                  <FieldLabel htmlFor="display-name">Display name</FieldLabel>
                  <TextFieldInput
                    id="display-name"
                    onChange={(event) => {
                      workflowStore.setState((state) => ({
                        ...state,
                        managedDisplayName: event.currentTarget.value,
                      }));
                    }}
                    placeholder={
                      isDomainMode ? selectedDomain || "Support" : "Support"
                    }
                    value={managedDisplayName}
                  />
                </Field>

                <Field>
                  <FieldLabel htmlFor="mailbox-address-mode">
                    Receives
                  </FieldLabel>
                  <Select
                    items={[
                      { label: "One address", value: "single" },
                      { label: "Every address at a domain", value: "domain" },
                    ]}
                    onValueChange={(value) => {
                      if (value === "domain" || value === "single") {
                        workflowStore.setState((state) => ({
                          ...state,
                          managedAddressMode: value,
                          receiveWholeDomain: false,
                        }));
                      }
                    }}
                    value={managedAddressMode}
                  >
                    <SelectTrigger id="mailbox-address-mode">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="single">One address</SelectItem>
                      <SelectItem value="domain">
                        Every address at a domain
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  {isDomainMode ? (
                    <FieldDescription>
                      Mail to any address at the domain lands here unless
                      another mailbox uses that address. You choose the sending
                      address when you write. It all counts toward the allowance
                      for incoming mail.
                    </FieldDescription>
                  ) : null}
                </Field>

                {isDomainMode ? (
                  <Field>
                    <FieldLabel htmlFor="mailbox-domain">Domain</FieldLabel>
                    {domainChoices.length > 0 ? (
                      <Select
                        items={domainChoices.map((domain) => ({
                          label: domain.domain,
                          value: domain.id,
                        }))}
                        onValueChange={(value) => {
                          setManagedDomain(value);
                          workflowStore.setState((state) => ({
                            ...state,
                            receiveWholeDomain: false,
                          }));
                        }}
                        value={selectedDomainRecord?.id ?? null}
                      >
                        <SelectTrigger id="mailbox-domain">
                          <SelectValue placeholder="Choose domain" />
                        </SelectTrigger>
                        <SelectContent align="start">
                          {domainChoices.map((domain) => (
                            <SelectItem key={domain.id} value={domain.id}>
                              {domain.domain}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <FieldDescription>
                        {areManagedDomainsLoading ? "Loading domains…" : null}
                        {!areManagedDomainsLoading &&
                        verifiedDomains.length === 0
                          ? domainSetup
                          : null}
                        {!areManagedDomainsLoading && verifiedDomains.length > 0
                          ? `Every verified send-and-receive domain in ${team?.name ?? "this team"} already has a mailbox that receives every address.`
                          : null}
                      </FieldDescription>
                    )}
                  </Field>
                ) : (
                  <Field>
                    <FieldLabel htmlFor="local-part">Email address</FieldLabel>
                    <InputGroup>
                      <TextFieldInput
                        aria-label="Mailbox address"
                        chrome="attached"
                        id="local-part"
                        aria-invalid={managedLocalPart.includes("@")}
                        onChange={(event) => {
                          workflowStore.setState((state) => ({
                            ...state,
                            managedLocalPart: event.currentTarget.value.trim(),
                          }));
                        }}
                        placeholder="support"
                        value={managedLocalPart}
                      />
                      <InputAddon aria-hidden>@</InputAddon>
                      {verifiedDomains.length > 0 ? (
                        <Select
                          items={verifiedDomains.map((domain) => ({
                            label: domain.domain,
                            value: domain.id,
                          }))}
                          onValueChange={(value) => {
                            setManagedDomain(value);
                            workflowStore.setState((state) => ({
                              ...state,
                              receiveWholeDomain: false,
                            }));
                          }}
                          value={selectedDomainRecord?.id ?? null}
                        >
                          <SelectTrigger
                            aria-label="Mailbox domain"
                            size="sm"
                            variant="attached"
                          >
                            <SelectValue placeholder="Choose domain" />
                          </SelectTrigger>
                          <SelectContent align="end">
                            {verifiedDomains.map((domain) => (
                              <SelectItem key={domain.id} value={domain.id}>
                                {domain.domain}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <span className="px-2.5 text-body text-muted-fg">
                          {areManagedDomainsLoading
                            ? "loading…"
                            : "no receiving domain"}
                        </span>
                      )}
                    </InputGroup>
                    <FieldDescription>
                      {managedLocalPart.includes("@")
                        ? "Enter only the part before @ and select the domain."
                        : "Enter the part before @."}
                    </FieldDescription>
                    {verifiedDomains.length === 0 &&
                    !areManagedDomainsLoading ? (
                      <FieldDescription>{domainSetup}</FieldDescription>
                    ) : null}
                  </Field>
                )}

                {isDomainMode ||
                selectedDomain === "" ||
                (selectedDomainRecord?.catchAll !== null &&
                  !receiveWholeDomain) ? null : (
                  <label
                    className="flex cursor-default items-center gap-2 py-1"
                    htmlFor="managed-mailbox-whole-domain"
                  >
                    <Checkbox
                      checked={receiveWholeDomain}
                      id="managed-mailbox-whole-domain"
                      onCheckedChange={(checked) => {
                        if (typeof checked === "boolean") {
                          workflowStore.setState((state) => ({
                            ...state,
                            receiveWholeDomain: checked,
                          }));
                        }
                      }}
                    >
                      <CheckboxIndicator />
                    </Checkbox>
                    <span className="text-body-sm text-fg">
                      Also receive mail for every other address at{" "}
                      {selectedDomain}. It all counts toward the allowance for
                      incoming mail.
                    </span>
                  </label>
                )}

                <Field>
                  <FieldLabel htmlFor="mailbox-access">Access</FieldLabel>
                  <FieldDescription>
                    You’ll own this mailbox and have manager access. You can
                    give others access now or later.
                  </FieldDescription>
                  <MailboxAccessPicker
                    choices={getMailboxAccessChoices({
                      divisions: managedDivisions,
                      grantedKeys: new Set(
                        managedGrants.map(getMailboxAccessGrantKey)
                      ),
                      members: grantableMembers,
                    })}
                    id="mailbox-access"
                    onAdd={(grant) => {
                      updateManagedGrant(grant);
                    }}
                  />
                </Field>
              </div>
              {managedGrants.length > 0 ? (
                <SettingsInsetRows density="compact">
                  {managedGrants.map((grant) => (
                    <MailboxAccessRow
                      key={getMailboxAccessGrantKey(grant)}
                      onChange={updateManagedGrant}
                      {...getPendingGrantLabels(grant)}
                      grant={grant}
                    />
                  ))}
                </SettingsInsetRows>
              ) : null}
              {hasFormMessage ? (
                <div className={settingsSurfaceVariants({ variant: "body" })}>
                  {wholeDomainUnavailable ? (
                    <Text tone="destructive">
                      This domain already has a whole-domain inbox. Clear that
                      option to create a single-address inbox or choose another
                      domain.
                    </Text>
                  ) : null}
                  {isCreateManagedOrganizationPending ||
                  canCreateManagedMailbox ? null : (
                    <Text tone="muted">
                      Only team owners and admins can create mailboxes.
                    </Text>
                  )}

                  {createManagedMailboxMutation.isError ? (
                    <Text tone="destructive">
                      {createManagedMailboxMutation.error?.message ??
                        "Could not create mailbox."}
                    </Text>
                  ) : null}
                </div>
              ) : null}
              <SettingsInsetRow>
                <ActionFooter>
                  <Button onClick={goBack} variant="secondary">
                    <Icon aria-hidden icon={ArrowLeft01Icon} />
                    Back
                  </Button>
                  <Button
                    disabled={
                      (!isDomainMode &&
                        (trimmedLocalPart === "" ||
                          trimmedLocalPart.includes("@"))) ||
                      selectedDomain === "" ||
                      wholeDomainUnavailable ||
                      !canCreateManagedMailbox
                    }
                    onClick={() => {
                      createManagedMailboxMutation.mutate(
                        {
                          displayName:
                            isDomainMode && managedDisplayName.trim() === ""
                              ? selectedDomain
                              : managedDisplayName,
                          ...(isDomainMode
                            ? { domain: selectedDomain }
                            : {
                                emailAddress: `${trimmedLocalPart}@${selectedDomain}`,
                              }),
                          grants: managedGrants,
                          organizationId: teamId,
                          receiveWholeDomain:
                            isDomainMode || receiveWholeDomain,
                        },
                        {
                          onError: (error) => {
                            toastError(error, {
                              boundary: "mailbox-settings",
                              fallback: "Could not create mailbox.",
                            });
                          },
                          onSuccess: ({ mailboxId }) => {
                            void onNavigateToMailbox(mailboxId);
                          },
                        }
                      );
                    }}
                    pending={createManagedMailboxMutation.isPending}
                    pendingLabel="Creating inbox"
                  >
                    Create mailbox
                  </Button>
                </ActionFooter>
              </SettingsInsetRow>
            </SettingsCard>
          </SettingsSection>
        ) : null}
      </div>
    </div>
  );
};

export const AddMailboxSettingsView = ({
  onNavigateToMailbox,
}: {
  onNavigateToMailbox: (mailboxId: string) => Promise<void>;
}) => {
  const { organizations, team, teamId } = useSettingsTeam();
  const [isManagedFormVisible, setIsManagedFormVisible] = useState(
    mailFeatures.managed && !mailFeatures.gmail
  );
  return (
    <AddMailboxTeamForm
      isManagedFormVisible={isManagedFormVisible}
      key={teamId}
      onNavigateToMailbox={onNavigateToMailbox}
      organizations={organizations}
      setIsManagedFormVisible={setIsManagedFormVisible}
      team={team}
      teamId={teamId}
    />
  );
};
