"use client";

import { Globe02Icon } from "@hugeicons/core-free-icons";
import { RecordState } from "@quieter/app/features/settings/components/organization-settings/domain-status";
import type {
  DomainDetail,
  DomainDnsCheck,
} from "@quieter/app/features/settings/components/organization-settings/domain-status";
import { MutedActionButton } from "@quieter/app/features/settings/components/organization-settings/settings-row";
import {
  SettingsCard,
  SettingsInsetRows,
  SettingsLoadingState,
  SettingsSection,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import { settingsRouteApi } from "@quieter/app/lib/route-apis";
import type { RouterInputs, RouterOutputs } from "@quieter/orpc";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@quieter/ui/dialog";
import { Icon } from "@quieter/ui/icon";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { Text } from "@quieter/ui/text";
import { useQuery } from "@tanstack/react-query";
import type { UseMutationResult } from "@tanstack/react-query";
import { useState } from "react";

const getDeliveryRecordMessage = (
  ready: boolean,
  required: boolean,
  checkCount: number
) => {
  if (ready) {
    return "Ready";
  }
  if (required) {
    return checkCount > 0 ? "Needs attention" : "Pending";
  }
  return "Recommended";
};

const getDeliveryRecordOk = (
  ready: boolean,
  required: boolean,
  checkCount: number
): boolean | null => {
  if (ready) {
    return true;
  }
  if (required) {
    return checkCount > 0 ? false : null;
  }
  return null;
};

const getMailModeSwitchReason = (
  manageReason: string | null,
  blockedReason: string | null
) => {
  if (manageReason !== null) {
    return manageReason;
  }
  if ((blockedReason ?? "") !== "") {
    return blockedReason;
  }
  return null;
};

const showMutedMailModeSwitch = (
  manageReason: string | null,
  blockedReason: string | null
) => manageReason !== null || (blockedReason ?? "") !== "";

const getCatchAllActionReason = (
  incomingReady: boolean,
  manageReason: string | null
) => {
  if (manageReason !== null) {
    return manageReason;
  }
  if (!incomingReady) {
    return "Verify incoming mail on this domain first.";
  }
  return null;
};

const MailModeOptionAction = ({
  blockedReason,
  domainId,
  manageReason,
  mode,
  organizationId,
  selected,
  updateModeMutation,
}: {
  blockedReason: string | null;
  domainId: string;
  manageReason: string | null;
  mode: "send_only" | "send_and_receive";
  organizationId: string;
  selected: boolean;
  updateModeMutation: UseMutationResult<
    RouterOutputs["mailDomains"]["updateMode"],
    unknown,
    RouterInputs["mailDomains"]["updateMode"]
  >;
}) => {
  if (selected) {
    return <RecordState message="Current" ok />;
  }
  if (showMutedMailModeSwitch(manageReason, blockedReason)) {
    return (
      <MutedActionButton
        icon={<Icon aria-hidden icon={Globe02Icon} />}
        label="Switch"
        reason={getMailModeSwitchReason(manageReason, blockedReason) ?? ""}
      />
    );
  }
  return (
    <Button
      disabled={updateModeMutation.isPending}
      onClick={() => {
        updateModeMutation.mutate(
          {
            domainId,
            mode,
            organizationId,
          },
          {
            onError: (mutationError) => {
              toastError(mutationError, {
                boundary: "domain-settings",
                fallback: "Could not update mail mode.",
              });
            },
          }
        );
      }}
      size="sm"
      variant="outline"
    >
      Switch
    </Button>
  );
};

type DomainCatchAll = RouterOutputs["mailDomains"]["get"]["catchAll"];

export const DomainMailModeSection = ({
  blockedReason,
  domain,
  domainId,
  manageReason,
  organizationId,
  updateModeMutation,
}: {
  blockedReason: string | null;
  domain: DomainDetail;
  domainId: string;
  manageReason: string | null;
  organizationId: string;
  updateModeMutation: UseMutationResult<
    RouterOutputs["mailDomains"]["updateMode"],
    unknown,
    RouterInputs["mailDomains"]["updateMode"]
  >;
}) => (
  <SettingsSection
    description="Choose whether to receive incoming mail on this domain. Switching on incoming mail keeps your current sending setup."
    title="Mail mode"
  >
    <SettingsCard>
      <SettingsInsetRows>
        {[
          {
            description: "Transactional and API sending without incoming mail.",
            label: "Send only",
            value: "send_only" as const,
          },
          {
            description:
              "Sending plus shared inboxes and incoming message routing.",
            label: "Send and receive",
            value: "send_and_receive" as const,
          },
        ].map((option) => {
          const selected = domain.mode === option.value;
          const optionBlockedReason =
            option.value === "send_only" ? blockedReason : null;
          return (
            <div
              className={cn(
                "flex flex-col gap-3 @md:flex-row @md:items-center @md:justify-between",
                settingsSurfaceVariants({ variant: "padding" })
              )}
              key={option.value}
            >
              <div>
                <p className="text-body font-medium text-fg">{option.label}</p>
                <p className="mt-1 text-caption/5 text-muted-fg">
                  {optionBlockedReason ?? option.description}
                </p>
              </div>
              <MailModeOptionAction
                blockedReason={optionBlockedReason}
                domainId={domainId}
                manageReason={manageReason}
                mode={option.value}
                organizationId={organizationId}
                selected={selected}
                updateModeMutation={updateModeMutation}
              />
            </div>
          );
        })}
      </SettingsInsetRows>
    </SettingsCard>
  </SettingsSection>
);

type CatchAllDialog = {
  action: "choose" | "create" | "disable";
  previous: DomainCatchAll;
};

export const DomainCatchAllSection = ({
  canDisable,
  catchAll,
  createCatchAllMutation,
  domainId,
  domainName,
  incomingReady,
  manageReason,
  organizationId,
  setCatchAllMutation,
}: {
  canDisable: boolean;
  catchAll: DomainCatchAll;
  createCatchAllMutation: UseMutationResult<
    RouterOutputs["mail"]["createManagedMailbox"],
    unknown,
    RouterInputs["mail"]["createManagedMailbox"]
  >;
  domainId: string;
  domainName: string;
  incomingReady: boolean;
  manageReason: string | null;
  organizationId: string;
  setCatchAllMutation: UseMutationResult<
    RouterOutputs["mailDomains"]["setCatchAll"],
    unknown,
    RouterInputs["mailDomains"]["setCatchAll"]
  >;
}) => {
  const navigate = settingsRouteApi.useNavigate();
  const [dialog, setDialog] = useState<CatchAllDialog | null>(null);
  const [selectedMailboxId, setSelectedMailboxId] = useState<string | null>(
    null
  );
  const {
    data: availableTargets,
    isError,
    isPending,
    refetch,
  } = useQuery({
    ...orpc.mail.listDomainCatchAllTargets.queryOptions({
      input: { domainId, organizationId },
    }),
    enabled: dialog?.action === "choose",
  });
  const candidates = (availableTargets?.mailboxes ?? []).filter(
    (mailbox) => mailbox.id !== dialog?.previous?.mailboxId
  );
  const target = candidates.find((mailbox) => mailbox.id === selectedMailboxId);
  const actionReason = getCatchAllActionReason(incomingReady, manageReason);
  const chooseLabel = catchAll === null ? "Choose inbox" : "Change inbox";
  const isSubmitting =
    createCatchAllMutation.isPending || setCatchAllMutation.isPending;
  const previous = dialog?.previous ?? null;
  const previousIsWildcard = previous?.emailAddress.startsWith("*@") === true;
  const dialogTitle = {
    choose: chooseLabel,
    create: "Create a whole-domain inbox",
    disable: "Disable whole-domain delivery?",
  };
  const showPicker = dialog?.action === "choose" && !isPending && !isError;
  let description =
    "Mail to an address without its own mailbox goes undelivered.";
  if (catchAll !== null) {
    description = catchAll.emailAddress.startsWith("*@")
      ? `Mail to addresses without their own mailbox goes to the ${domainName} catch-all inbox.`
      : `Mail to addresses without their own mailbox goes to ${catchAll.emailAddress}.`;
    if (catchAll.accessMode === "private") {
      description +=
        " This destination is a private mailbox. Change it to a shared inbox or disable whole-domain delivery.";
    }
  }

  return (
    <SettingsSection description={description} title="Whole-domain inbox">
      <SettingsCard>
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-3",
            settingsSurfaceVariants({ variant: "padding" })
          )}
        >
          <Text weight="medium">{`Any address at ${domainName}`}</Text>
          <div className="flex flex-wrap gap-2">
            {actionReason === null ? (
              <Button
                onClick={() => {
                  setSelectedMailboxId(null);
                  setDialog({ action: "choose", previous: catchAll });
                }}
                size="sm"
                variant="outline"
              >
                {chooseLabel}
              </Button>
            ) : (
              <MutedActionButton
                icon={<Icon aria-hidden icon={Globe02Icon} />}
                label={chooseLabel}
                reason={actionReason}
              />
            )}
            {catchAll !== null && canDisable ? (
              <Button
                onClick={() => {
                  setDialog({ action: "disable", previous: catchAll });
                }}
                size="sm"
                variant="destructive"
              >
                Disable
              </Button>
            ) : null}
          </div>
        </div>
      </SettingsCard>

      <Dialog
        onOpenChange={(open) => {
          if (!open && !isSubmitting) {
            setDialog(null);
          }
        }}
        open={dialog !== null}
      >
        <DialogContent>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (dialog === null || isSubmitting) {
                return;
              }
              if (dialog.action === "create" && actionReason === null) {
                createCatchAllMutation.mutate(
                  {
                    accessMode: "shared",
                    displayName: domainName,
                    domain: domainName,
                    organizationId,
                    receiveWholeDomain: true,
                  },
                  {
                    onSuccess: () => {
                      setDialog(null);
                    },
                  }
                );
                return;
              }
              if (
                dialog.action === "disable"
                  ? !canDisable
                  : actionReason !== null || isError || target === undefined
              ) {
                return;
              }
              setCatchAllMutation.mutate(
                {
                  domainId,
                  expectedMailboxId: previous?.mailboxId ?? null,
                  mailboxId:
                    dialog.action === "disable" ? null : (target?.id ?? null),
                  organizationId,
                },
                {
                  onError: (error) => {
                    toastError(error, {
                      boundary: "domain-settings",
                      fallback: "Could not update the whole-domain inbox.",
                    });
                  },
                  onSuccess: () => {
                    setDialog(null);
                  },
                }
              );
            }}
          >
            <DialogHeader>
              <DialogTitle>
                {dialogTitle[dialog?.action ?? "choose"]}
              </DialogTitle>
              <DialogDescription>
                {dialog?.action === "disable"
                  ? "Mail to addresses without a mailbox will stop being delivered. Named inboxes keep receiving mail at their own addresses."
                  : `Mail to addresses without a mailbox at ${domainName} goes to this shared inbox. People with sending access can send from addresses at this domain that have no mailbox of their own.`}
              </DialogDescription>
            </DialogHeader>
            <DialogBody spacing="3">
              {dialog?.action === "choose" && isPending ? (
                <SettingsLoadingState label="Loading shared inboxes" />
              ) : null}
              {dialog?.action === "choose" && isError ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Text tone="destructive">Could not load shared inboxes.</Text>
                  <Button
                    onClick={() => {
                      void refetch();
                    }}
                    size="sm"
                    variant="secondary"
                  >
                    Retry
                  </Button>
                </div>
              ) : null}
              {showPicker && candidates.length === 0 ? (
                <Text tone="muted">
                  {previous === null
                    ? "There are no shared inboxes to choose from yet."
                    : "Create another shared inbox on this domain before changing the destination."}
                </Text>
              ) : null}
              {showPicker && candidates.length > 0 ? (
                <Select
                  items={candidates.map((mailbox) => ({
                    label: mailbox.emailAddress.startsWith("*@")
                      ? `${domainName} catch-all inbox`
                      : mailbox.emailAddress,
                    value: mailbox.id,
                  }))}
                  onValueChange={setSelectedMailboxId}
                  value={target?.id ?? null}
                >
                  <SelectTrigger aria-label="Shared inbox">
                    <SelectValue placeholder="Choose a shared inbox" />
                  </SelectTrigger>
                  <SelectContent>
                    {candidates.map((mailbox) => (
                      <SelectItem key={mailbox.id} value={mailbox.id}>
                        {mailbox.emailAddress.startsWith("*@")
                          ? `${domainName} catch-all inbox`
                          : mailbox.emailAddress}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : null}
              {dialog?.action === "choose" && target !== undefined ? (
                <Text tone="muted">
                  {target.directGrantCount} direct grants and{" "}
                  {target.divisionGrantCount} access group grants. Existing
                  access to the inbox stays in place.
                </Text>
              ) : null}
              {previousIsWildcard ? (
                <Text tone="muted">
                  The old inbox keeps its history. It loses incoming delivery
                  and the ability to send from this domain.
                </Text>
              ) : null}
              {dialog?.action === "disable" ? null : (
                <>
                  <Text tone="muted">
                    Each incoming message adds to metered usage. Incoming
                    delivery continues if sending access ends, and team admins
                    can disable whole-domain delivery at any time.
                  </Text>
                  <Button
                    onClick={() => {
                      void navigate({
                        search: (previousSearch) => ({
                          ...previousSearch,
                          domainId: "",
                          organizationView: "billing",
                          section: "usage",
                        }),
                        to: ".",
                      });
                    }}
                    size="sm"
                    variant="outline"
                  >
                    View usage and limits
                  </Button>
                </>
              )}
            </DialogBody>
            <DialogFooter>
              <Button
                disabled={isSubmitting}
                onClick={() => {
                  setDialog(
                    dialog?.action === "create"
                      ? { action: "choose", previous }
                      : null
                  );
                }}
                variant="secondary"
              >
                {dialog?.action === "create" ? "Back" : "Cancel"}
              </Button>
              {dialog?.action === "disable" ? (
                <Button
                  pending={isSubmitting}
                  type="submit"
                  variant="destructive"
                >
                  Disable delivery
                </Button>
              ) : null}
              {dialog?.action === "create" ? (
                <Button
                  disabled={actionReason !== null}
                  pending={isSubmitting}
                  type="submit"
                >
                  Create shared inbox
                </Button>
              ) : null}
              {dialog?.action === "choose" ? (
                <>
                  {previous === null ? (
                    <Button
                      disabled={actionReason !== null || isSubmitting}
                      onClick={() => {
                        setDialog({ action: "create", previous });
                      }}
                      variant="secondary"
                    >
                      Create inbox
                    </Button>
                  ) : null}
                  <Button
                    disabled={
                      actionReason !== null || target === undefined || isError
                    }
                    pending={isSubmitting}
                    type="submit"
                  >
                    {previous === null
                      ? "Set destination"
                      : "Change destination"}
                  </Button>
                </>
              ) : null}
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </SettingsSection>
  );
};

export const DomainDeliverySection = ({
  dnsChecks,
}: {
  dnsChecks: DomainDnsCheck[];
}) => (
  <SettingsSection
    description="Authentication records protect deliverability and make impersonation harder."
    title="Delivery and reputation"
  >
    <SettingsCard>
      <SettingsInsetRows>
        {[
          { label: "DKIM signing", purpose: "dkim", required: true },
          {
            label: "SPF authorization",
            purpose: "mail_from_spf",
            required: true,
          },
          { label: "DMARC policy", purpose: "dmarc", required: false },
        ].map((item) => {
          const checks = dnsChecks.filter(
            (check) => check.purpose === item.purpose
          );
          const ready = checks.length > 0 && checks.every((check) => check.ok);
          return (
            <div
              className={cn(
                "flex items-center justify-between gap-4",
                settingsSurfaceVariants({ variant: "padding" })
              )}
              key={item.purpose}
            >
              <div>
                <span className="text-body text-fg">{item.label}</span>
                {item.required ? null : (
                  <p className="mt-0.5 text-caption text-muted-fg">
                    Recommended. Any valid policy works; quarantine is
                    preferred.
                  </p>
                )}
              </div>
              <RecordState
                message={getDeliveryRecordMessage(
                  ready,
                  item.required,
                  checks.length
                )}
                ok={getDeliveryRecordOk(ready, item.required, checks.length)}
              />
            </div>
          );
        })}
      </SettingsInsetRows>
    </SettingsCard>
  </SettingsSection>
);
