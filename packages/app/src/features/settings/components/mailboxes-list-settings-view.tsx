"use client";

import {
  Add01Icon,
  ArrowRight02Icon,
  MailSetting01Icon,
} from "@hugeicons/core-free-icons";
import { mailFeatures, appName } from "@quieter/app/env";
import {
  getMailboxDisplayTitle,
  getProviderLabel,
  hasTrimmedDisplayName,
  runDetached,
} from "@quieter/app/features/settings/components/mailboxes-settings-shared";
import {
  fullOrganizationQueryOptions,
  hasOrganizationRole,
} from "@quieter/app/features/settings/components/organization-settings/domain";
import {
  SettingsCard,
  SettingsErrorState,
  SettingsNavigationRow,
  SettingsPageHeader,
  SettingsRow,
  settingsSurfaceVariants,
  SettingsRows,
  SettingsSection,
} from "@quieter/app/features/settings/components/settings-layout";
import { prefetchMailboxSettingsDetail } from "@quieter/app/features/settings/components/settings-prefetch";
import { useSettingsTeam } from "@quieter/app/features/settings/components/use-settings-team";
import { authClient } from "@quieter/app/lib/auth";
import { mailboxSetupHint } from "@quieter/app/lib/google-account-link";
import { mailboxesQueryOptions } from "@quieter/app/lib/mailboxes-query";
import { orpc } from "@quieter/app/lib/orpc";
import type { RouterOutputs } from "@quieter/orpc";
import { Button, LinkButton } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { Pill } from "@quieter/ui/pill";
import { SettingsRowsLoading } from "@quieter/ui/settings-layout";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useMailboxRoute } from "./use-mailbox-route";

type MailboxGroup = RouterOutputs["mail"]["listMailboxes"]["groups"][number];
type AdminMailbox =
  RouterOutputs["mail"]["listManagedMailboxAdministration"]["mailboxes"][number];

const getAdminMailboxRowDescription = ({
  catchAllDomain,
  displayName,
  emailAddress,
}: AdminMailbox) => {
  if (!emailAddress.startsWith("*@")) {
    return emailAddress;
  }
  const domain = emailAddress.slice(2);
  const parts = [
    hasTrimmedDisplayName(displayName) && displayName?.trim() !== domain
      ? domain
      : null,
    catchAllDomain === null ? "catch-all off" : null,
  ];
  return parts.filter((part): part is string => part !== null).join(", ");
};

const getMailboxRowMeta = (
  mailboxId: string,
  defaultMailboxId: string | null,
  connectionStatus: string
) => {
  if (connectionStatus === "needs_reconnect") {
    return <span className="text-destructive">Reconnect</span>;
  }
  if (mailboxId === defaultMailboxId) {
    return <span>Default</span>;
  }
  return null;
};

const getMailboxRowDescription = (
  displayName: string | null | undefined,
  emailAddress: string,
  provider: string,
  grantRole: string | null | undefined
) => {
  const address = emailAddress.startsWith("*@")
    ? emailAddress.slice(2)
    : emailAddress;
  const parts: (string | null)[] = [
    hasTrimmedDisplayName(displayName) && displayName?.trim() !== address
      ? address
      : null,
    getProviderLabel(provider),
    provider === "managed" && (grantRole ?? "") !== ""
      ? `${grantRole} access`
      : null,
  ];
  return parts.filter((part): part is string => part !== null).join(", ");
};

const MailboxesListContent = ({
  defaultMailboxId,
  groups,
  onNavigateToMailbox,
  queryClient,
  viewerId,
}: {
  defaultMailboxId: string | null;
  groups: MailboxGroup[];
  onNavigateToMailbox: (mailboxId: string) => Promise<void>;
  queryClient: QueryClient;
  viewerId: string;
}) => {
  if (groups.length === 0) {
    return (
      <SettingsCard>
        <div className={settingsSurfaceVariants({ variant: "body" })}>
          <p className="text-body text-fg">No mailboxes yet</p>
          <p className="mt-1 text-body/6 text-muted-fg">
            {mailFeatures.gmail && mailFeatures.managed
              ? `Connect Gmail or create a mailbox to start using ${appName}.`
              : mailboxSetupHint}
          </p>
        </div>
      </SettingsCard>
    );
  }

  return (
    <div className="space-y-5">
      {groups.map((group) => (
        <div className="space-y-2" key={group.id}>
          <p className="px-1 text-caption text-muted-fg">{group.name}</p>
          <SettingsRows>
            {group.mailboxes.map((mailbox) => (
              <SettingsNavigationRow
                badge={
                  mailbox.emailAddress.startsWith("*@") ? (
                    <Pill tone="cyan">Catch-all</Pill>
                  ) : null
                }
                description={getMailboxRowDescription(
                  mailbox.displayName,
                  mailbox.emailAddress,
                  mailbox.provider,
                  mailbox.grantRole
                )}
                key={mailbox.id}
                meta={getMailboxRowMeta(
                  mailbox.id,
                  defaultMailboxId,
                  mailbox.connectionStatus
                )}
                onClick={() => {
                  runDetached(async () => {
                    await onNavigateToMailbox(mailbox.id);
                  });
                }}
                onIntent={() => {
                  runDetached(async () => {
                    await prefetchMailboxSettingsDetail(
                      queryClient,
                      mailbox,
                      viewerId
                    );
                  });
                }}
                title={getMailboxDisplayTitle(
                  mailbox.displayName,
                  mailbox.emailAddress
                )}
              />
            ))}
          </SettingsRows>
        </div>
      ))}
    </div>
  );
};

export const MailboxesListSettingsView = ({
  onNavigateToMailbox,
}: {
  onNavigateToMailbox: (mailboxId: string) => Promise<void>;
}) => {
  const navigate = useNavigate();
  const { inConsole, mailboxLink } = useMailboxRoute();
  const queryClient = useQueryClient();
  const {
    data: mailboxesData,
    error: mailboxesError,
    isError: isMailboxesError,
    isPending: areMailboxesPending,
    refetch: refetchMailboxes,
  } = useQuery(mailboxesQueryOptions());
  const { teamId, team } = useSettingsTeam();
  const viewerId = authClient.useSession().data?.user.id ?? "";
  const { data: fullTeam } = useQuery({
    ...fullOrganizationQueryOptions(teamId),
    enabled: mailFeatures.managed && team !== undefined,
  });
  const viewer = fullTeam?.members.find(
    (membership) => membership.userId === viewerId
  );
  const canAdminister =
    mailFeatures.managed &&
    (hasOrganizationRole(viewer?.role ?? "", "owner") ||
      hasOrganizationRole(viewer?.role ?? "", "admin"));
  const administration = useQuery({
    ...orpc.mail.listManagedMailboxAdministration.queryOptions({
      input: { organizationId: teamId },
    }),
    enabled: canAdminister,
  });
  const groups = (mailboxesData?.groups ?? []).flatMap((group) => {
    if (group.organizationId !== teamId && group.kind !== "unassigned") {
      return [];
    }
    const mailboxes = group.mailboxes.filter(
      (mailbox) => mailbox.provider !== "api"
    );
    return mailboxes.length > 0 ? [{ ...group, mailboxes }] : [];
  });
  const accessibleIds = new Set(
    groups.flatMap((group) => group.mailboxes.map((record) => record.id))
  );
  const adminOnly =
    administration.data?.mailboxes.filter(
      (record) => !accessibleIds.has(record.id)
    ) ?? [];
  const defaultMailboxId = mailboxesData?.defaultMailboxId ?? null;

  const renderMailboxSection = () => {
    if (isMailboxesError) {
      return (
        <SettingsErrorState
          message={mailboxesError.message ?? "Could not load mailboxes."}
          onRetry={() => {
            runDetached(async () => {
              await refetchMailboxes();
            });
          }}
        />
      );
    }

    if (areMailboxesPending) {
      return <SettingsRowsLoading label="Loading mailboxes" />;
    }

    return (
      <MailboxesListContent
        defaultMailboxId={defaultMailboxId}
        groups={groups}
        onNavigateToMailbox={onNavigateToMailbox}
        queryClient={queryClient}
        viewerId={viewerId}
      />
    );
  };

  return (
    <div className={settingsSurfaceVariants({ variant: "page" })}>
      <SettingsPageHeader
        action={
          mailFeatures.addMailbox && (
            <Button
              onClick={() => {
                void navigate(
                  mailboxLink({ mailboxView: "add", organizationId: teamId })
                );
              }}
              size="sm"
              type="button"
            >
              <Icon aria-hidden icon={Add01Icon} />
              Add mailbox
            </Button>
          )
        }
        title="Mailboxes"
      >
        Manage your private mailboxes and the team mailboxes you can access.
      </SettingsPageHeader>

      <SettingsSection title="Your mailboxes">
        {renderMailboxSection()}
      </SettingsSection>
      {mailFeatures.managed && !inConsole && team !== undefined && (
        <SettingsRows>
          <SettingsRow
            title="Transactional email"
            action={
              <LinkButton
                search={{ organizationId: teamId }}
                size="sm"
                to="/console"
                variant="subtle-link"
              >
                Open Console
                <Icon aria-hidden icon={ArrowRight02Icon} />
              </LinkButton>
            }
          >
            Send email from your app and check delivery in Console.
          </SettingsRow>
        </SettingsRows>
      )}
      {mailFeatures.managed && (
        <SettingsRows>
          <SettingsNavigationRow
            description="Preferences for team mailboxes that use the team default."
            disabled={teamId === ""}
            icon={<Icon aria-hidden icon={MailSetting01Icon} />}
            onClick={() => {
              void navigate(
                mailboxLink({ mailboxView: "defaults", organizationId: teamId })
              );
            }}
            onIntent={() => {
              if (teamId !== "") {
                void Promise.allSettled([
                  queryClient.query(
                    orpc.organization.getMailboxPreferences.queryOptions({
                      input: { organizationId: teamId },
                    })
                  ),
                ]);
              }
            }}
            title="Mailbox defaults"
          />
        </SettingsRows>
      )}

      {canAdminister && (administration.isError || adminOnly.length > 0) && (
        <SettingsSection
          title="Team administration"
          description="Configure inboxes and recover ownership. Opening an inbox requires its own access grant."
        >
          {administration.isError ? (
            <SettingsErrorState
              message="Could not load team inboxes."
              onRetry={() => {
                void administration.refetch();
              }}
            />
          ) : (
            <SettingsRows>
              {adminOnly.map((record) => (
                <SettingsNavigationRow
                  badge={
                    record.emailAddress.startsWith("*@") ||
                    record.catchAllDomain !== null ? (
                      <Pill tone="cyan">Catch-all</Pill>
                    ) : null
                  }
                  description={getAdminMailboxRowDescription(record)}
                  key={record.id}
                  onClick={() => {
                    void onNavigateToMailbox(record.id);
                  }}
                  title={getMailboxDisplayTitle(
                    record.displayName,
                    record.emailAddress
                  )}
                />
              ))}
            </SettingsRows>
          )}
        </SettingsSection>
      )}
    </div>
  );
};
