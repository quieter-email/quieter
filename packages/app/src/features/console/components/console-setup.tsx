"use client";

import {
  ArrowRight01Icon,
  ArrowUpRight01Icon,
  BookOpen01Icon,
  Globe02Icon,
  InboxIcon,
  Key02Icon,
  SentIcon,
} from "@hugeicons/core-free-icons";
import { ORPCError } from "@orpc/client";
import { mailFeatures } from "@quieter/app/env";
import { organizationApiKeysQueryOptions } from "@quieter/app/features/settings/components/organization-settings/api-keys";
import type { OrganizationMailDomain } from "@quieter/app/features/settings/components/organization-settings/mail-domains";
import { organizationMailDomainsQueryOptions } from "@quieter/app/features/settings/components/organization-settings/mail-domains";
import {
  SettingsErrorState,
  SettingsLoadingState,
} from "@quieter/app/features/settings/components/settings-layout";
import {
  getTeamBilling,
  userBillingQueryOptions,
} from "@quieter/app/features/settings/domain/billing";
import { openSettings } from "@quieter/app/features/settings/domain/settings-location";
import { authClient } from "@quieter/app/lib/auth";
import { toastError } from "@quieter/app/lib/error-toast";
import { getMessagesQueryKey } from "@quieter/app/lib/mail/inbox-query/keys";
import { getMailboxesQueryKey } from "@quieter/app/lib/mailboxes-query";
import { orpc } from "@quieter/app/lib/orpc";
import { getOrganizationApiMailboxId } from "@quieter/mail/messages";
import { Button } from "@quieter/ui/button";
import {
  Dialog,
  DialogBody,
  DialogCloseButton,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@quieter/ui/dialog";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Pill } from "@quieter/ui/pill";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectList,
  SelectScrollDownArrow,
  SelectScrollUpArrow,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import {
  SettingsCard,
  SettingsNavigationRow,
  SettingsPageHeader,
  SettingsRowLayout,
  SettingsRows,
} from "@quieter/ui/settings-layout";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import {
  WorkspaceHeader,
  WorkspaceSection,
} from "@quieter/ui/workspace-section";
import { WorkspaceSidebarButton } from "@quieter/ui/workspace-sidebar";
import type { DesktopSidebarMode } from "@quieter/ui/workspace-sidebar";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useRouter } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";
import { useState } from "react";
import { z } from "zod";

import { useExpiryClock } from "../../settings/components/organization-settings/use-expiry-clock";
import { sendDocsUrl } from "../domain/documentation";

type SetupProps = {
  organizationId: string;
  canManage: boolean;
  onNavigate: (
    view: "start" | "setup" | "domains" | "api-keys" | "mailboxes" | "emails"
  ) => void;
};

type SendingDomains =
  | { kind: "notice"; notice: ReactElement }
  | { kind: "ready"; hasDomains: boolean; verified: OrganizationMailDomain[] };

const useSendingDomains = (
  { organizationId, canManage }: SetupProps,
  enabled: boolean
): SendingDomains => {
  const billing = useQuery({
    ...userBillingQueryOptions(),
    enabled: enabled && canManage,
  });
  const team = getTeamBilling(billing.data, organizationId);
  const domains = useQuery({
    ...organizationMailDomainsQueryOptions(organizationId),
    enabled: enabled && canManage && team?.hasAccess === true,
  });

  if (!canManage) {
    return {
      kind: "notice",
      notice: (
        <Text tone="muted">
          Only team owners and admins can set up sending and send test emails.
        </Text>
      ),
    };
  }
  if (billing.isPending) {
    return {
      kind: "notice",
      notice: <SettingsLoadingState label="Checking sending access" />,
    };
  }
  if (billing.isError || team?.isAvailable !== true) {
    return {
      kind: "notice",
      notice: (
        <SettingsErrorState
          message="Could not check sending access."
          onRetry={() => void billing.refetch()}
        />
      ),
    };
  }
  if (!team.hasAccess && !mailFeatures.billing) {
    return {
      kind: "notice",
      notice: (
        <Text tone="muted">Ask a team owner to check sending access.</Text>
      ),
    };
  }
  if (!team.hasAccess) {
    return {
      kind: "notice",
      notice: (
        <SettingsRows>
          <SettingsRowLayout
            action={
              team.canManageBilling ? (
                <Button
                  nativeButton={false}
                  // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The render slot supplies an anchor.
                  role="link"
                  render={
                    <Link to="." search={openSettings({ tab: "billing" })} />
                  }
                  size="sm"
                >
                  View plans
                </Button>
              ) : undefined
            }
            title="Sending requires an active plan"
          >
            {team.canManageBilling
              ? "Choose a plan to start sending from your domain."
              : "Ask your billing owner to activate sending for this team."}
          </SettingsRowLayout>
        </SettingsRows>
      ),
    };
  }
  if (domains.isPending) {
    return {
      kind: "notice",
      notice: <SettingsLoadingState label="Loading domains" />,
    };
  }
  if (domains.isError) {
    return {
      kind: "notice",
      notice: (
        <SettingsErrorState
          message="Could not load domains."
          onRetry={() => void domains.refetch()}
        />
      ),
    };
  }
  return {
    hasDomains: domains.data.domains.length > 0,
    kind: "ready",
    verified: domains.data.domains.filter(
      (domain) => domain.outboundStatus === "verified"
    ),
  };
};

export const ConsoleTestEmail = ({
  mode = "expanded",
  inline = false,
  ...props
}: SetupProps & {
  mode?: DesktopSidebarMode | "standard";
  inline?: boolean;
}) => {
  const { organizationId, onNavigate } = props;
  const router = useRouter();
  const from = useLocation({ select: (location) => location.href });
  const [open, setOpen] = useState(false);
  const [domainId, setDomainId] = useState<string | null>(null);
  const { data: session } = authClient.useSession();
  const domains = useSendingDomains(props, open);
  const domain =
    domains.kind === "ready"
      ? (domains.verified.find((item) => item.id === domainId) ??
        domains.verified.at(0))
      : undefined;
  const queryClient = useQueryClient();
  const send = useMutation({
    ...orpc.organization.sendTestEmail.mutationOptions(),
    mutationKey: ["organization", organizationId, "send-test-email"],
    onError: (error) => {
      toastError(error, { boundary: "console-send-test-email" });
    },
    onSuccess: () => {
      setOpen(false);
      toast.success("Test email sent.");
      void queryClient.invalidateQueries({ queryKey: getMailboxesQueryKey() });
      void queryClient.invalidateQueries({
        queryKey: getMessagesQueryKey(
          getOrganizationApiMailboxId(organizationId),
          "sent"
        ),
      });
    },
  });

  const conflictingRequest =
    send.error instanceof ORPCError &&
    send.error.code === "CONFLICT" &&
    z
      .object({ idempotencyConflict: z.literal(true) })
      .safeParse(send.error.data).success;
  const trigger = inline ? (
    <Button
      onClick={() => {
        setOpen(true);
      }}
      size="sm"
    >
      Send test
    </Button>
  ) : (
    <WorkspaceSidebarButton
      aria-label="Send test email"
      mode={mode}
      onClick={() => {
        setOpen(true);
      }}
      treatment="primary"
    >
      <Icon icon={SentIcon} />
      {mode !== "rail" && "Send test email"}
    </WorkspaceSidebarButton>
  );
  const canSend =
    domains.kind === "ready" &&
    domain !== undefined &&
    session?.user.emailVerified === true;
  const needsDomain = domains.kind === "ready" && domain === undefined;
  return (
    <>
      {mode === "rail" ? (
        <IconButtonTooltip label="Send test email">{trigger}</IconButtonTooltip>
      ) : (
        trigger
      )}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!send.isPending) {
            setOpen(next);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send test email</DialogTitle>
            <DialogDescription>
              Check delivery from a verified domain to your own inbox.
            </DialogDescription>
          </DialogHeader>
          <DialogBody spacing="3">
            {domains.kind === "notice" && domains.notice}
            {needsDomain && (
              <Text tone="muted">
                Verify a sending domain before sending a test.
              </Text>
            )}
            {domain !== undefined && session?.user.emailVerified !== true && (
              <Text tone="muted">
                Verify your account email before sending a test.
              </Text>
            )}
            {canSend && (
              <>
                <Select
                  disabled={send.isPending}
                  items={domains.verified.map((item) => ({
                    label: `test@${item.domain}`,
                    value: item.id,
                  }))}
                  onValueChange={setDomainId}
                  value={domain.id}
                >
                  <SelectTrigger aria-label="From" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectScrollUpArrow />
                    <SelectList>
                      {domains.verified.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          test@{item.domain}
                        </SelectItem>
                      ))}
                    </SelectList>
                    <SelectScrollDownArrow />
                  </SelectContent>
                </Select>
                <Text className="wrap-anywhere" size="sm" tone="muted">
                  To {session.user.email}
                </Text>
              </>
            )}
          </DialogBody>
          <DialogFooter>
            <DialogCloseButton
              disabled={send.isPending}
              variant={canSend || needsDomain ? "secondary" : "default"}
            >
              {canSend || needsDomain ? "Cancel" : "Close"}
            </DialogCloseButton>
            {needsDomain && (
              <Button
                onClick={() => {
                  setOpen(false);
                  onNavigate("domains");
                }}
              >
                View domains
              </Button>
            )}
            {canSend && (
              <Button
                onClick={() => {
                  send.mutate(
                    {
                      domainId: domain.id,
                      idempotencyKey:
                        send.isError &&
                        !conflictingRequest &&
                        send.variables.domainId === domain.id &&
                        send.variables.organizationId === organizationId
                          ? send.variables.idempotencyKey
                          : crypto.randomUUID(),
                      organizationId,
                    },
                    {
                      onSuccess: () => {
                        if (router.state.location.href === from) {
                          onNavigate("emails");
                        }
                      },
                    }
                  );
                }}
                pending={send.isPending}
                pendingLabel="Sending"
              >
                Send test email
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

const SendingChecklist = (props: SetupProps) => {
  const { organizationId, onNavigate } = props;
  const domains = useSendingDomains(props, true);
  const apiKeys = useQuery({
    ...organizationApiKeysQueryOptions(organizationId),
    enabled: domains.kind === "ready",
  });
  const now = useExpiryClock(apiKeys.data?.apiKeys ?? []);
  if (domains.kind === "notice") {
    return domains.notice;
  }
  if (apiKeys.isPending) {
    return <SettingsLoadingState label="Loading API keys" />;
  }
  if (apiKeys.isError) {
    return (
      <SettingsErrorState
        message="Could not load API keys."
        onRetry={() => void apiKeys.refetch()}
      />
    );
  }
  const hasKey = apiKeys.data.apiKeys.some(
    (key) =>
      key.enabled &&
      (key.expiresAt === null || new Date(key.expiresAt).getTime() > now)
  );
  const domain = domains.verified.at(0);
  let nextStep = "Verify a domain to send email from your app.";
  if (domain) {
    nextStep = hasKey
      ? "Your domain and API key are ready. Send a test to check delivery."
      : "Your domain is ready. Create a key to connect your app.";
  }
  return (
    <>
      <SettingsPageHeader title="Send your first email">
        {nextStep}
      </SettingsPageHeader>
      <SettingsRows>
        <SettingsRowLayout
          variant="step"
          action={
            domain ? (
              <Pill chrome="soft-dot" size="xs" tone="success">
                Verified
              </Pill>
            ) : (
              <Button
                onClick={() => {
                  onNavigate("domains");
                }}
                size="sm"
              >
                {domains.hasDomains ? "View domains" : "Add domain"}
              </Button>
            )
          }
          icon={<Icon icon={Globe02Icon} />}
          title="Verify a domain"
        >
          {domain?.domain ??
            (domains.hasDomains
              ? "Check the DNS records for your sending domain."
              : "Choose the domain your emails will come from.")}
        </SettingsRowLayout>
        <SettingsRowLayout
          variant="step"
          action={
            hasKey ? (
              <Pill chrome="soft-dot" size="xs" tone="success">
                Active
              </Pill>
            ) : (
              <Button
                onClick={() => {
                  onNavigate("api-keys");
                }}
                size="sm"
                variant={domain ? "default" : "secondary"}
              >
                Create key
              </Button>
            )
          }
          icon={<Icon icon={Key02Icon} />}
          title="Create an API key"
        >
          Use this key to authenticate requests from your app.
        </SettingsRowLayout>
        <SettingsRowLayout
          variant="step"
          action={
            domain && hasKey ? (
              <ConsoleTestEmail {...props} inline />
            ) : undefined
          }
          icon={<Icon icon={SentIcon} />}
          muted={!domain || !hasKey}
          title="Send a test email"
        >
          Check that email from your domain reaches your inbox.
        </SettingsRowLayout>
      </SettingsRows>
      {sendDocsUrl && (
        <Button
          nativeButton={false}
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The render slot supplies an anchor.
          role="link"
          render={
            <a
              aria-label="Open the API reference"
              href={sendDocsUrl}
              rel="noreferrer"
              target="_blank"
            />
          }
          size="sm"
          variant="subtle-link"
        >
          <Icon icon={BookOpen01Icon} />
          Open the API reference
          <Icon icon={ArrowUpRight01Icon} />
        </Button>
      )}
    </>
  );
};

export const ConsoleSetup = ({
  step,
  teamName,
  mobileMenu,
  ...props
}: SetupProps & {
  step: "start" | "setup";
  teamName: string;
  mobileMenu: ReactNode;
}) => {
  const { onNavigate } = props;
  return (
    <WorkspaceSection className="flex" layout="cell">
      <WorkspaceHeader>
        <div className="flex items-center gap-2">
          {mobileMenu}
          {step === "setup" ? (
            <div className="flex items-center gap-2">
              <Button
                onClick={() => {
                  onNavigate("start");
                }}
                size="sm"
                variant="subtle-link"
              >
                Get started
              </Button>
              <Icon icon={ArrowRight01Icon} size={14} tone="muted" />
              <Text weight="medium">Send email from an app</Text>
            </div>
          ) : (
            <Text weight="medium">Get started</Text>
          )}
        </div>
      </WorkspaceHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-10 lg:pt-32">
        <div className="mx-auto max-w-xl space-y-6">
          {step === "setup" ? (
            <SendingChecklist {...props} />
          ) : (
            <>
              <SettingsPageHeader title={`Set up ${teamName}`}>
                Start with what you need today. You can add the other option
                later.
              </SettingsPageHeader>
              <div className="space-y-2.5">
                <SettingsCard>
                  <SettingsNavigationRow
                    variant="choice"
                    description="Send sign-in links, receipts, and updates using the API."
                    icon={<Icon icon={SentIcon} />}
                    onClick={() => {
                      onNavigate("setup");
                    }}
                    title="Send email from an app"
                  />
                </SettingsCard>
                <SettingsCard>
                  <SettingsNavigationRow
                    variant="choice"
                    description="Create shared addresses and choose who can use them."
                    icon={<Icon icon={InboxIcon} />}
                    onClick={() => {
                      onNavigate("mailboxes");
                    }}
                    title="Set up team mailboxes"
                  />
                </SettingsCard>
              </div>
            </>
          )}
        </div>
      </div>
    </WorkspaceSection>
  );
};
