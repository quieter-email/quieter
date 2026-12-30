"use client";

import { Add01Icon, Loading03Icon } from "@hugeicons/core-free-icons";
import { MailLayoutRegion } from "@quieter/app/features/motion/mail-layout-region";
import { getAgentInboxesQueryKey } from "@quieter/app/features/settings/components/organization-settings/agent-inboxes";
import type { AgentInboxesOverview } from "@quieter/app/features/settings/components/organization-settings/agent-inboxes";
import { CreatedApiKeyReveal } from "@quieter/app/features/settings/components/organization-settings/api-keys-view";
import { MutedActionButton } from "@quieter/app/features/settings/components/organization-settings/settings-row";
import { SettingsRow } from "@quieter/app/features/settings/components/settings-layout";
import { openSettings } from "@quieter/app/features/settings/domain/settings-location";
import { toastError } from "@quieter/app/lib/error-toast";
import { rpc } from "@quieter/app/lib/orpc";
import { AGENT_INBOX_DOMAIN } from "@quieter/mail/agent-inboxes";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogCloseButton,
} from "@quieter/ui/alert-dialog";
import { Button } from "@quieter/ui/button";
import { Checkbox, CheckboxIndicator } from "@quieter/ui/checkbox";
import { cn } from "@quieter/ui/cn";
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
import { FieldLabel } from "@quieter/ui/field";
import { Icon } from "@quieter/ui/icon";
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
import { surfaceVariants } from "@quieter/ui/surface";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { Text } from "@quieter/ui/text";
import { TextField, TextFieldInput } from "@quieter/ui/text-field";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { AnimatePresence } from "motion/react";
import { useState } from "react";

const DAY = 86_400_000;

const KEY_EXPIRY_OPTIONS = [
  { days: 30, label: "30 days", value: "30d" },
  { days: 90, label: "3 months", value: "90d" },
  { days: 180, label: "6 months", value: "180d" },
  { days: 365, label: "1 year", value: "365d" },
  { days: null, label: "Never", value: "never" },
] as const;

type KeyExpiry = (typeof KEY_EXPIRY_OPTIONS)[number]["value"];

type KeyDraft = {
  allowPlatform: boolean;
  canSend: boolean;
  domainIds: string[];
  expiry: KeyExpiry;
  name: string;
};

const NAME_MAX_LENGTH = 64;

const DomainChoice = ({
  checked,
  detail,
  domain,
  onCheckedChange,
}: {
  checked: boolean;
  detail: string;
  domain: string;
  onCheckedChange: (checked: boolean) => void;
}) => {
  const id = `agent-key-domain-${domain}`;
  return (
    <label
      className="flex cursor-default items-center gap-3 px-3 py-2"
      htmlFor={id}
    >
      <Checkbox checked={checked} id={id} onCheckedChange={onCheckedChange}>
        <CheckboxIndicator />
      </Checkbox>
      <span
        className={cn("min-w-0 flex-1 truncate text-body", {
          "text-fg": checked,
          "text-muted-fg": !checked,
        })}
      >
        {domain}
      </span>
      <span className="shrink-0 text-caption text-muted-fg">{detail}</span>
    </label>
  );
};

export const IssueAgentKeyDialog = ({
  organizationId,
  overview,
}: {
  organizationId: string;
  overview: AgentInboxesOverview;
}) => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const initialDraft = (): KeyDraft => ({
    allowPlatform: overview.platformEnabled,
    canSend: false,
    domainIds: [],
    expiry: "90d",
    name: "",
  });
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<KeyDraft>(initialDraft);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [issued, setIssued] = useState<{
    credentialId: string;
    key: string;
  } | null>(null);
  const hasDomains = overview.platformEnabled || overview.domains.length > 0;
  let keyReason: string | null = null;
  if (!overview.limit) {
    keyReason = "Agent inboxes require an active Managed or Pro plan.";
  } else if (overview.activeKeyCount >= overview.limit) {
    keyReason = "Your team has reached its active agent key limit.";
  }

  const issueMutation = useMutation({
    gcTime: 0,
    mutationFn: async (input: KeyDraft) => {
      const days = KEY_EXPIRY_OPTIONS.find(
        (option) => option.value === input.expiry
      )?.days;
      return await rpc.agentInboxes.issue({
        allowPlatform: input.allowPlatform && overview.platformEnabled,
        canSend: input.canSend,
        domainIds: input.domainIds,
        expiresAt:
          days === undefined || days === null
            ? undefined
            : new Date(Date.now() + days * DAY).toISOString(),
        name: input.name.trim(),
        organizationId,
      });
    },
    mutationKey: ["agent-inboxes", organizationId, "issue"],
    onError: (error) => {
      toastError(error, {
        boundary: "agent-inboxes",
        fallback: "Could not create the agent key.",
      });
    },
    onSuccess: async (data) => {
      setIssued(data);
      await queryClient.invalidateQueries({
        queryKey: getAgentInboxesQueryKey(organizationId),
      });
    },
  });
  const update = (patch: Partial<KeyDraft>) => {
    setValidationError(null);
    setDraft((previous) => ({ ...previous, ...patch }));
  };
  const reset = () => {
    setDraft(initialDraft());
    setValidationError(null);
    setIssued(null);
    issueMutation.reset();
  };
  const submit = () => {
    const name = draft.name.trim();
    if (name === "") {
      setValidationError("Name is required.");
      return;
    }
    if (name.length > NAME_MAX_LENGTH) {
      setValidationError("Name is too long.");
      return;
    }
    if (
      !(draft.allowPlatform && overview.platformEnabled) &&
      draft.domainIds.length === 0
    ) {
      setValidationError("Choose at least one domain.");
      return;
    }
    issueMutation.mutate(draft);
  };
  const finish = () => {
    const credentialId = issued?.credentialId;
    setOpen(false);
    reset();
    if (credentialId !== undefined) {
      void navigate({
        search: openSettings({
          agentKeyId: credentialId,
          organizationId,
          organizationView: "agent-inboxes",
          tab: "organization",
        }),
        to: ".",
      });
    }
  };

  return (
    <>
      {keyReason ? (
        <MutedActionButton
          icon={<Icon aria-hidden icon={Add01Icon} />}
          label="Create key"
          reason={keyReason}
        />
      ) : (
        <Button
          onClick={() => {
            reset();
            setOpen(true);
          }}
          size="sm"
        >
          <Icon aria-hidden icon={Add01Icon} />
          Create key
        </Button>
      )}

      <Dialog
        onOpenChange={(nextOpen, details) => {
          if (!nextOpen && (issued !== null || issueMutation.isPending)) {
            details.cancel();
            return;
          }
          setOpen(nextOpen);
        }}
        open={open}
      >
        <DialogContent className="w-[min(92vw,34rem)]">
          <AnimatePresence initial={false}>
            <MailLayoutRegion key={issued === null ? "issue" : "reveal"}>
              {issued === null ? (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    submit();
                  }}
                >
                  <DialogHeader>
                    <DialogTitle>Create agent key</DialogTitle>
                    <DialogDescription>
                      The agent can create and manage its own inboxes. It can’t
                      open personal or team mailboxes. The key is shown once.
                    </DialogDescription>
                  </DialogHeader>

                  <DialogBody spacing="5">
                    <TextField>
                      <FieldLabel>Name</FieldLabel>
                      <TextFieldInput
                        aria-invalid={
                          validationError !== null && draft.name.trim() === ""
                        }
                        maxLength={NAME_MAX_LENGTH}
                        onChange={(event) => {
                          update({ name: event.target.value });
                        }}
                        placeholder="Research assistant"
                        value={draft.name}
                      />
                      <Text size="caption" tone="muted">
                        Team owners can see key details and revoke access. Team
                        admins can see inbox addresses. Reading mail requires
                        mailbox access.
                      </Text>
                    </TextField>

                    <fieldset className="space-y-2">
                      <legend className="mb-2 text-body font-medium text-fg">
                        Allowed domains
                      </legend>
                      {hasDomains ? (
                        <div
                          className={surfaceVariants({
                            padding: "none",
                            variant: "detail",
                          })}
                        >
                          {overview.platformEnabled && (
                            <DomainChoice
                              checked={draft.allowPlatform}
                              detail="Random addresses, ready now"
                              domain={AGENT_INBOX_DOMAIN}
                              onCheckedChange={(checked) => {
                                update({ allowPlatform: checked });
                              }}
                            />
                          )}
                          {overview.domains.map((domain) => (
                            <DomainChoice
                              checked={draft.domainIds.includes(domain.id)}
                              detail="Verified, chosen names"
                              domain={domain.domain}
                              key={domain.id}
                              onCheckedChange={(checked) => {
                                update({
                                  domainIds: checked
                                    ? [...draft.domainIds, domain.id]
                                    : draft.domainIds.filter(
                                        (id) => id !== domain.id
                                      ),
                                });
                              }}
                            />
                          ))}
                        </div>
                      ) : null}
                      <Text size="caption" tone="muted">
                        {hasDomains
                          ? "Only verified team domains without catch-all delivery appear. The agent can't use a domain you leave unchecked."
                          : "Verify a team domain without catch-all delivery to give agents their own addresses."}
                      </Text>
                    </fieldset>

                    <div className="flex items-center justify-between gap-4">
                      <span className="min-w-0">
                        <span
                          className="block text-body font-medium text-fg"
                          id="agent-key-sending-label"
                        >
                          Allow sending
                        </span>
                        <span
                          className="mt-0.5 block text-caption/5 text-muted-fg"
                          id="agent-key-sending-description"
                        >
                          Even with sending off, the agent can read mail, manage
                          its inboxes and set up notifications.
                        </span>
                      </span>
                      <Switch
                        aria-describedby="agent-key-sending-description"
                        aria-labelledby="agent-key-sending-label"
                        checked={draft.canSend}
                        onCheckedChange={(checked) => {
                          update({ canSend: checked });
                        }}
                      >
                        <SwitchThumb />
                      </Switch>
                    </div>

                    <TextField>
                      <FieldLabel>Key expiry</FieldLabel>
                      <Select
                        items={KEY_EXPIRY_OPTIONS.map(({ label, value }) => ({
                          label,
                          value,
                        }))}
                        onValueChange={(next) => {
                          const option = KEY_EXPIRY_OPTIONS.find(
                            (item) => item.value === next
                          );
                          if (option !== undefined) {
                            update({ expiry: option.value });
                          }
                        }}
                        value={draft.expiry}
                      >
                        <SelectTrigger>
                          <SelectValue className="text-left" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectScrollUpArrow />
                          <SelectList>
                            {KEY_EXPIRY_OPTIONS.map((option) => (
                              <SelectItem
                                key={option.value}
                                value={option.value}
                              >
                                {option.label}
                              </SelectItem>
                            ))}
                          </SelectList>
                          <SelectScrollDownArrow />
                        </SelectContent>
                      </Select>
                    </TextField>

                    <AnimatePresence initial={false}>
                      {validationError !== null && (
                        <MailLayoutRegion key="validation">
                          <Text role="alert" tone="destructive">
                            {validationError}
                          </Text>
                        </MailLayoutRegion>
                      )}
                    </AnimatePresence>
                  </DialogBody>

                  <DialogFooter>
                    <DialogCloseButton disabled={issueMutation.isPending}>
                      Cancel
                    </DialogCloseButton>
                    <Button
                      disabled={issueMutation.isPending || !hasDomains}
                      type="submit"
                    >
                      {issueMutation.isPending && (
                        <Icon
                          aria-hidden
                          animation="spin"
                          icon={Loading03Icon}
                        />
                      )}
                      Create key
                    </Button>
                  </DialogFooter>
                </form>
              ) : (
                <CreatedApiKeyReveal
                  createdKey={issued.key}
                  onClose={finish}
                  title="Agent key created"
                />
              )}
            </MailLayoutRegion>
          </AnimatePresence>
        </DialogContent>
      </Dialog>
    </>
  );
};

export const CollectAgentKey = ({
  credentialId,
  organizationId,
  available,
  version,
}: {
  credentialId: string;
  organizationId: string;
  available: boolean;
  version: string | null;
}) => {
  const queryClient = useQueryClient();
  const [secret, setSecret] = useState<string | null>(null);
  const [replacement, setReplacement] = useState<string | null>(null);
  const claim = useMutation({
    mutationFn: async (replaceVersion: string | null) => {
      const result = await rpc.agentInboxes.claim({
        credentialId,
        organizationId,
        replaceVersion: replaceVersion ?? undefined,
      });
      setSecret(result.key);
    },
    mutationKey: ["agent-inboxes", organizationId, credentialId, "claim"],
    onError: (error) => {
      toastError(error, {
        boundary: "agent-inboxes",
        fallback: "Could not reveal this key.",
      });
    },
    onSettled: async () => {
      setReplacement(null);
      await queryClient.invalidateQueries({
        queryKey: getAgentInboxesQueryKey(organizationId),
      });
    },
  });
  return (
    <>
      <AnimatePresence initial={false}>
        {available && (
          <MailLayoutRegion key={version === null ? "collect" : "replace"}>
            <SettingsRow
              title="Agent key"
              action={
                <Button
                  size="sm"
                  variant={version === null ? "default" : "destructive"}
                  disabled={claim.isPending}
                  onClick={() => {
                    if (version === null) {
                      claim.mutate(null);
                    } else {
                      setReplacement(version);
                    }
                  }}
                >
                  {version === null ? "Reveal once" : "Replace secret"}
                </Button>
              }
            >
              {version === null
                ? "Copy the key to connect an external agent. It won’t appear in chat."
                : "If you lost the secret, replace it to reconnect the agent to the same inboxes."}
            </SettingsRow>
          </MailLayoutRegion>
        )}
      </AnimatePresence>
      <AlertDialog
        open={replacement !== null && secret === null}
        onOpenChange={(open) => {
          if (!open && !claim.isPending) {
            setReplacement(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace this agent’s secret?</AlertDialogTitle>
            <AlertDialogDescription>
              The current secret stops working immediately. The agent keeps its
              inboxes and permissions. Connect it with the new secret and set up
              its webhooks again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCloseButton disabled={claim.isPending}>
              Cancel
            </AlertDialogCloseButton>
            <Button
              variant="destructive"
              disabled={claim.isPending || !available || replacement === null}
              onClick={() => {
                if (replacement !== null) {
                  claim.mutate(replacement);
                }
              }}
            >
              Replace secret
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Dialog
        open={secret !== null}
        onOpenChange={(_, details) => {
          details.cancel();
        }}
      >
        <DialogContent className="w-[min(92vw,34rem)]">
          {secret !== null && (
            <CreatedApiKeyReveal
              createdKey={secret}
              title="Agent key"
              onClose={() => {
                setSecret(null);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
};
