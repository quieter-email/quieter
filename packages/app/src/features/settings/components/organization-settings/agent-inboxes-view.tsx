"use client";

import { Add01Icon, InboxIcon, Key01Icon } from "@hugeicons/core-free-icons";
import { MailLayoutRegion } from "@quieter/app/features/motion/mail-layout-region";
import {
  agentInboxesQueryOptions,
  formatAgentDate,
  formatAgentTimeUntil,
  getAgentCredentialDomains,
  getAgentCredentialStatus,
  getAgentInboxesQueryKey,
  getAgentInboxStatus,
  isAgentExpirySoon,
} from "@quieter/app/features/settings/components/organization-settings/agent-inboxes";
import type {
  AgentCredential,
  AgentCredentialStatus,
  AgentInbox,
  AgentInboxesOverview,
} from "@quieter/app/features/settings/components/organization-settings/agent-inboxes";
import { BillingAccessNotice } from "@quieter/app/features/settings/components/organization-settings/billing-access-notice";
import { MutedActionButton } from "@quieter/app/features/settings/components/organization-settings/settings-row";
import {
  SettingsErrorState,
  SettingsNavigationRow,
  SettingsPageHeader,
  SettingsRow,
  SettingsRows,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import { useSettingsLocation } from "@quieter/app/features/settings/components/settings-location-context";
import { SettingsPageLoading } from "@quieter/app/features/settings/components/settings-page-loading";
import { openSettings } from "@quieter/app/features/settings/domain/settings-location";
import { toastError } from "@quieter/app/lib/error-toast";
import { rpc } from "@quieter/app/lib/orpc";
import { AGENT_INBOX_DOMAIN } from "@quieter/mail/agent-inboxes";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { Pill } from "@quieter/ui/pill";
import type { PillTone } from "@quieter/ui/pill";
import { reorderLayoutTransition } from "@quieter/ui/reorder-motion";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  AnimatePresence,
  m,
  LazyMotion,
  domMax,
  useReducedMotion,
} from "motion/react";
import { useState } from "react";
import type { ReactNode } from "react";

import { AgentInboxActions } from "./agent-inbox-actions";
import { CollectAgentKey, IssueAgentKeyDialog } from "./issue-agent-key-dialog";
import { NewAgentInboxDialog } from "./new-agent-inbox-dialog";
import { RevokeAgentKeyDialog } from "./revoke-agent-key-dialog";
import { useExpiryClock } from "./use-expiry-clock";

const formatInboxCount = (count: number) =>
  `${count} ${count === 1 ? "inbox" : "inboxes"}`;

const AgentSection = ({
  children,
  meta,
  title,
}: {
  children: ReactNode;
  meta?: string;
  title: string;
}) => (
  <section className="space-y-3">
    <div className="flex items-baseline justify-between gap-3 px-1">
      <Text as="h2" weight="medium">
        {title}
      </Text>
      {meta === undefined ? null : (
        <Text size="caption" tone="muted">
          {meta}
        </Text>
      )}
    </div>
    {children}
  </section>
);

const EmptyRows = ({ children }: { children: ReactNode }) => (
  <SettingsRows>
    <p
      className={cn(
        "text-center text-body text-muted-fg",
        settingsSurfaceVariants({ variant: "padding" })
      )}
    >
      {children}
    </p>
  </SettingsRows>
);

const credentialPill: Record<
  AgentCredentialStatus,
  { label: (credential: AgentCredential) => string; tone: PillTone }
> = {
  active: {
    label: (credential) => (credential.canSend ? "Can send" : "Receive only"),
    tone: "blue",
  },
  expired: { label: () => "Expired", tone: "neutral" },
  revoked: { label: () => "Revoked", tone: "neutral" },
};

const InboxStatusPill = ({
  inbox,
  now,
}: {
  inbox: AgentInbox;
  now: number;
}) => {
  const status = getAgentInboxStatus(inbox, now);
  if (status === "retired" && inbox.retiredAt !== null) {
    return (
      <Pill tone="neutral">
        Retired {formatAgentDate(inbox.retiredAt, now)}
      </Pill>
    );
  }
  if (status === "expired" && inbox.expiresAt !== null) {
    return (
      <Pill tone="neutral">
        Expired {formatAgentDate(inbox.expiresAt, now)}
      </Pill>
    );
  }
  if (inbox.expiresAt === null) {
    return <Pill tone="success">Permanent</Pill>;
  }
  return (
    <Pill tone={isAgentExpirySoon(inbox.expiresAt, now) ? "orange" : "neutral"}>
      Expires {formatAgentTimeUntil(inbox.expiresAt, now)}
    </Pill>
  );
};

const describeInbox = (
  inbox: AgentInbox,
  organizationId: string,
  now: number,
  showKey: boolean
) => {
  const status = getAgentInboxStatus(inbox, now);
  const { credential } = inbox;
  const parts = showKey ? [credential.name] : [];
  if (status === "active") {
    parts.push(`created ${formatAgentDate(inbox.createdAt, now)}`);
    const keyStatus = getAgentCredentialStatus(credential, now);
    const sending = credential.canSend ? "sending on" : "receive only";
    parts.push(keyStatus === "active" ? sending : `key ${keyStatus}`);
    return parts.join(", ");
  }
  if (credential.revokedAt !== null) {
    parts.push("key revoked");
  }
  const lead = parts.join(", ");
  if (!inbox.issuedByYou) {
    return (
      <>
        {lead && `${lead}. `}
        <Link
          to="."
          search={openSettings({
            mailboxId: inbox.mailboxId,
            organizationId,
            tab: "mailboxes",
          })}
        >
          View mailbox settings
        </Link>
      </>
    );
  }
  return `${lead === "" ? "" : `${lead}. `}Existing mailbox access stays in place.`;
};

const AgentRow = ({ children }: { children: ReactNode }) => {
  const reducedMotion = useReducedMotion();
  return (
    <m.div
      layout={reducedMotion === true ? false : "position"}
      transition={reorderLayoutTransition}
    >
      <MailLayoutRegion>{children}</MailLayoutRegion>
    </m.div>
  );
};

const AgentInboxRows = ({
  overview,
  inboxes,
  now,
  organizationId,
  showKey,
}: {
  overview: AgentInboxesOverview;
  inboxes: AgentInbox[];
  now: number;
  organizationId: string;
  showKey: boolean;
}) => (
  <SettingsRows>
    <AnimatePresence initial={false}>
      {inboxes.map((inbox) => (
        <AgentRow key={inbox.mailboxId}>
          <SettingsRow
            action={
              <div className="flex items-center gap-2">
                <span className="hidden sm:block">
                  <InboxStatusPill inbox={inbox} now={now} />
                </span>
                {(inbox.issuedByYou ||
                  getAgentInboxStatus(inbox, now) === "active") && (
                  <AgentInboxActions
                    canExtend={
                      overview.limit > 0 &&
                      (overview.platformEnabled ||
                        !inbox.emailAddress.endsWith(`@${AGENT_INBOX_DOMAIN}`))
                    }
                    inbox={inbox}
                    now={now}
                    organizationId={organizationId}
                  />
                )}
              </div>
            }
            icon={<Icon aria-hidden icon={InboxIcon} />}
            title={inbox.emailAddress}
          >
            {describeInbox(inbox, organizationId, now, showKey)}
            <span className="mt-1 block sm:hidden">
              <InboxStatusPill inbox={inbox} now={now} />
            </span>
          </SettingsRow>
        </AgentRow>
      ))}
    </AnimatePresence>
  </SettingsRows>
);

const PageControls = ({
  page,
  hasMore,
  onPage,
  label,
}: {
  page: number;
  hasMore: boolean;
  onPage: (next: number) => void;
  label: string;
}) => {
  if (!page && !hasMore) {
    return null;
  }
  return (
    <ActionFooter>
      <Button
        size="sm"
        variant="secondary"
        disabled={!page}
        onClick={() => {
          onPage(page - 1);
        }}
      >
        Previous {label}
      </Button>
      <Button
        size="sm"
        variant="secondary"
        disabled={!hasMore}
        onClick={() => {
          onPage(page + 1);
        }}
      >
        Next {label}
      </Button>
    </ActionFooter>
  );
};

const describeCredential = (
  credential: AgentCredential,
  overview: AgentInboxesOverview,
  now: number
) => {
  const count = [
    credential.issuedByYou ? null : `Issued by ${credential.issuer}`,
    formatInboxCount(credential.inboxCount),
    credential.recipientCount24h > 0
      ? `${credential.recipientCount24h} ${credential.recipientCount24h === 1 ? "recipient" : "recipients"} in 24h`
      : null,
  ]
    .filter(Boolean)
    .join(", ");
  const status = getAgentCredentialStatus(credential, now);
  if (status === "revoked" && credential.revokedAt !== null) {
    return `Revoked ${formatAgentDate(credential.revokedAt, now)}, ${count}`;
  }
  if (status === "expired" && credential.expiresAt !== null) {
    return `Expired ${formatAgentDate(credential.expiresAt, now)}, ${count}`;
  }
  const domains = getAgentCredentialDomains(credential, overview);
  return [
    ...(credential.issuedByYou && credential.pendingReveal
      ? ["Key not revealed"]
      : []),
    count,
    domains.length === 0
      ? "no domains available for new inboxes"
      : domains.join(" and "),
    ...(credential.expiresAt === null
      ? []
      : [`expires ${formatAgentDate(credential.expiresAt, now)}`]),
  ].join(", ");
};

const AgentInboxesOverviewPage = ({
  keyControls,
  inboxControls,
  now,
  onOpenKey,
  organizationId,
  overview,
}: {
  now: number;
  keyControls: ReactNode;
  inboxControls: ReactNode;
  onOpenKey: (credentialId: string) => void;
  organizationId: string;
  overview: AgentInboxesOverview;
}) => (
  <div className={settingsSurfaceVariants({ variant: "page" })}>
    <SettingsPageHeader
      action={
        <IssueAgentKeyDialog
          organizationId={organizationId}
          overview={overview}
        />
      }
      title="Agent inboxes"
    >
      Give an agent its own addresses. Agent keys can’t read anyone’s personal
      or team mail.
      {overview.limit > 0 && (
        <span className="block">
          Your team has used {overview.recipientCount24h} of{" "}
          {overview.recipientLimit24h} recipients in the last 24 hours.
        </span>
      )}
    </SettingsPageHeader>

    {!overview.limit && <BillingAccessNotice organizationId={organizationId} />}
    <AgentSection
      meta={
        overview.limit
          ? `${overview.activeKeyCount} of ${overview.limit} active across team`
          : undefined
      }
      title="Keys"
    >
      {overview.credentials.length === 0 ? (
        <EmptyRows>No agent keys yet.</EmptyRows>
      ) : (
        <SettingsRows>
          <AnimatePresence initial={false}>
            {overview.credentials.map((credential) => {
              const status = getAgentCredentialStatus(credential, now);
              const pill = credentialPill[status];
              return (
                <AgentRow key={credential.id}>
                  <SettingsNavigationRow
                    description={describeCredential(credential, overview, now)}
                    icon={<Icon aria-hidden icon={Key01Icon} />}
                    meta={
                      <Pill tone={pill.tone}>{pill.label(credential)}</Pill>
                    }
                    onClick={() => {
                      onOpenKey(credential.id);
                    }}
                    title={credential.name}
                  />
                </AgentRow>
              );
            })}
          </AnimatePresence>
        </SettingsRows>
      )}
      {keyControls}
    </AgentSection>

    <AgentSection
      meta={
        overview.limit
          ? `${overview.activeInboxCount} of ${overview.limit} active across team`
          : undefined
      }
      title="Inboxes"
    >
      {overview.inboxes.length === 0 ? (
        <EmptyRows>
          {overview.credentials.length === 0
            ? "Create a key, then the agent or you can add inboxes."
            : "No inboxes yet."}
        </EmptyRows>
      ) : (
        <AgentInboxRows
          overview={overview}
          inboxes={overview.inboxes}
          now={now}
          organizationId={organizationId}
          showKey
        />
      )}
      {inboxControls}
    </AgentSection>
  </div>
);

const SendingSwitch = ({
  credential,
  disabled,
  organizationId,
}: {
  credential: AgentCredential;
  disabled: boolean;
  organizationId: string;
}) => {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: async (canSend: boolean) =>
      await rpc.agentInboxes.setSending({
        canSend,
        credentialId: credential.id,
        organizationId,
      }),
    mutationKey: ["agent-inboxes", organizationId, credential.id, "sending"],
    onError: (error) => {
      toastError(error, {
        boundary: "agent-inboxes",
        fallback: "Could not change sending.",
      });
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({
        queryKey: getAgentInboxesQueryKey(organizationId),
      });
    },
    onSuccess: (_data, canSend) => {
      toast.success(canSend ? "Sending turned on." : "Sending turned off.");
    },
  });

  return (
    <Switch
      aria-label="Sending"
      checked={mutation.isPending ? mutation.variables : credential.canSend}
      disabled={disabled}
      onCheckedChange={(checked) => {
        mutation.mutate(checked);
      }}
      pending={mutation.isPending}
    >
      <SwitchThumb />
    </Switch>
  );
};

const AgentKeyDetailPage = ({
  inboxControls,
  credential,
  now,
  organizationId,
  overview,
}: {
  inboxControls: ReactNode;
  credential: AgentCredential;
  now: number;
  organizationId: string;
  overview: AgentInboxesOverview;
}) => {
  const status = getAgentCredentialStatus(credential, now);
  const isActive = status === "active";
  const domains = getAgentCredentialDomains(credential, overview);
  const unavailable = [
    ...(credential.allowPlatform && !overview.platformEnabled
      ? [AGENT_INBOX_DOMAIN]
      : []),
    ...overview.unavailableDomains
      .filter((domain) => credential.domainIds.includes(domain.id))
      .map((domain) => domain.domain),
  ];
  const { inboxes } = overview;
  let newInboxReason: string | null = null;
  if (!isActive) {
    newInboxReason = `This key is ${status}.`;
  } else if (!credential.issuedByYou) {
    newInboxReason = "Only the person who issued this key can add inboxes.";
  } else if (!overview.limit) {
    newInboxReason = "Agent inboxes require an active Managed or Pro plan.";
  } else if (domains.length === 0) {
    newInboxReason = "This key has no available domains.";
  } else if (overview.activeInboxCount >= overview.limit) {
    newInboxReason = `Your team has reached its limit of ${overview.limit} active inboxes.`;
  }
  let summary = `Created ${formatAgentDate(credential.createdAt, now)}`;
  if (!credential.issuedByYou) {
    summary += ` by ${credential.issuer}`;
  }
  if (credential.revokedAt !== null) {
    summary += `, revoked ${formatAgentDate(credential.revokedAt, now)}`;
  }

  return (
    <div className={settingsSurfaceVariants({ variant: "page" })}>
      <SettingsPageHeader
        action={
          newInboxReason === null ? (
            <NewAgentInboxDialog
              credential={credential}
              domains={domains}
              organizationId={organizationId}
            />
          ) : (
            <MutedActionButton
              icon={<Icon aria-hidden icon={Add01Icon} />}
              label="New inbox"
              reason={newInboxReason}
            />
          )
        }
        title={credential.name}
      >
        {summary}
      </SettingsPageHeader>

      {!overview.limit && (
        <BillingAccessNotice organizationId={organizationId} />
      )}
      <AgentSection title="Access">
        <SettingsRows>
          <CollectAgentKey
            version={credential.secretVersion}
            available={
              credential.issuedByYou && isActive && Boolean(overview.limit)
            }
            credentialId={credential.id}
            organizationId={organizationId}
          />
          <SettingsRow
            action={
              <Text size="caption" tone="muted">
                Fixed
              </Text>
            }
            title="Mail access"
          >
            Only inboxes this key creates. Personal and team mailboxes stay
            closed.
          </SettingsRow>
          <SettingsRow
            action={
              <SendingSwitch
                credential={credential}
                disabled={
                  (!credential.issuedByYou && !credential.canSend) ||
                  !isActive ||
                  (!overview.limit && !credential.canSend)
                }
                organizationId={organizationId}
              />
            }
            title="Sending"
          >
            <span className="block">
              This key used {credential.recipientCount24h} of the team’s{" "}
              {overview.recipientLimit24h} recipients in the last 24 hours.
            </span>
            {credential.issuedByYou
              ? "Let the agent send and reply from its inboxes."
              : "Team owners can turn sending off. Only the person who issued this key can turn it on."}
          </SettingsRow>
          <SettingsRow title="Allowed domains">
            {domains.length || unavailable.length
              ? domains.join(", ")
              : "None available"}
            {unavailable.length > 0 && (
              <span className="block">
                {unavailable.join(", ")}{" "}
                {unavailable.length === 1 ? "is" : "are"} unavailable for new
                inboxes.
              </span>
            )}
          </SettingsRow>
          <SettingsRow title="Key expiry">
            {credential.expiresAt === null
              ? "Never. Inboxes keep their own lifetimes."
              : `${status === "expired" ? "Expired" : "Expires"} ${formatAgentDate(credential.expiresAt, now)}. Inboxes keep their own lifetimes.`}
          </SettingsRow>
        </SettingsRows>
      </AgentSection>

      <AgentSection
        meta={`${credential.activeInboxCount} active, ${credential.inboxCount} total`}
        title="Inboxes"
      >
        {inboxes.length === 0 ? (
          <EmptyRows>No inboxes yet.</EmptyRows>
        ) : (
          <AgentInboxRows
            overview={overview}
            inboxes={inboxes}
            now={now}
            organizationId={organizationId}
            showKey={false}
          />
        )}
        {inboxControls}
      </AgentSection>

      <AnimatePresence initial={false}>
        {credential.revokedAt === null && (
          <MailLayoutRegion key="revoke">
            <SettingsRows>
              <SettingsRow
                action={
                  <RevokeAgentKeyDialog
                    activeInboxCount={credential.activeInboxCount}
                    credential={credential}
                    organizationId={organizationId}
                  />
                }
                title="Revoke key"
              >
                The agent loses access right away. You can keep its inboxes open
                or retire them. Mailbox access stays the same.
              </SettingsRow>
            </SettingsRows>
          </MailLayoutRegion>
        )}
      </AnimatePresence>
    </div>
  );
};

const AgentInboxPage = ({
  organizationId,
  agentKeyId,
}: {
  organizationId: string;
  agentKeyId: string;
}) => {
  const navigate = useNavigate();
  const [keyPage, setKeyPage] = useState(0);
  const [inboxPage, setInboxPage] = useState(0);
  const { data, error, isError, isPending, refetch } = useQuery(
    agentInboxesQueryOptions(organizationId, agentKeyId, keyPage, inboxPage)
  );
  const now = useExpiryClock(
    data ? [...data.credentials, ...data.inboxes] : [],
    60_000
  );
  const openKey = (credentialId: string) => {
    void navigate({
      search: openSettings({
        agentKeyId: credentialId,
        organizationId,
        organizationView: "agent-inboxes",
        tab: "organization",
      }),
      to: ".",
    });
  };

  if (isPending) {
    return <SettingsPageLoading label="Loading agent inboxes" />;
  }
  const refreshError = isError ? (
    <SettingsErrorState
      message={error.message || "Could not load agent inboxes."}
      onRetry={() => {
        void refetch();
      }}
    />
  ) : null;
  if (data === undefined) {
    return refreshError;
  }
  const inboxControls = (
    <PageControls
      page={inboxPage}
      hasMore={data.hasMoreInboxes}
      label="inboxes"
      onPage={setInboxPage}
    />
  );
  if (agentKeyId !== "") {
    const credential = data.credentials.find((item) => item.id === agentKeyId);
    if (credential === undefined) {
      if (refreshError) {
        return refreshError;
      }
      return (
        <div className={settingsSurfaceVariants({ variant: "page" })}>
          <SettingsPageHeader title="Key not found">
            This key was removed or belongs to someone else.
          </SettingsPageHeader>
          <Button
            onClick={() => {
              openKey("");
            }}
            size="sm"
            variant="secondary"
          >
            Back to agent inboxes
          </Button>
        </div>
      );
    }
    return (
      <>
        {refreshError}
        <AgentKeyDetailPage
          inboxControls={inboxControls}
          key={credential.id}
          credential={credential}
          now={now}
          organizationId={organizationId}
          overview={data}
        />
      </>
    );
  }

  return (
    <>
      {refreshError}
      <AgentInboxesOverviewPage
        keyControls={
          <PageControls
            page={keyPage}
            hasMore={data.hasMoreKeys}
            label="keys"
            onPage={setKeyPage}
          />
        }
        inboxControls={inboxControls}
        now={now}
        onOpenKey={openKey}
        organizationId={organizationId}
        overview={data}
      />
    </>
  );
};

export const AgentInboxesView = ({
  organizationId,
}: {
  organizationId: string;
}) => {
  const { agentKeyId } = useSettingsLocation();
  return (
    <LazyMotion features={domMax}>
      <AgentInboxPage
        key={JSON.stringify([organizationId, agentKeyId])}
        organizationId={organizationId}
        agentKeyId={agentKeyId}
      />
    </LazyMotion>
  );
};
