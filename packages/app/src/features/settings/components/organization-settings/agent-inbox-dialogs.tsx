"use client";

import {
  Add01Icon,
  Loading03Icon,
  MoreVerticalIcon,
} from "@hugeicons/core-free-icons";
import {
  AGENT_INBOX_LIFETIMES,
  formatAgentDate,
  getAgentInboxesQueryKey,
  getAgentInboxStatus,
} from "@quieter/app/features/settings/components/organization-settings/agent-inboxes";
import type {
  AgentCredential,
  AgentInbox,
  AgentInboxesOverview,
} from "@quieter/app/features/settings/components/organization-settings/agent-inboxes";
import { CreatedApiKeyReveal } from "@quieter/app/features/settings/components/organization-settings/api-keys-view";
import { MutedActionButton } from "@quieter/app/features/settings/components/organization-settings/settings-row";
import { toastError } from "@quieter/app/lib/error-toast";
import {
  getMailboxesQueryKey,
  mailboxesQueryOptions,
} from "@quieter/app/lib/mailboxes-query";
import { rpc } from "@quieter/app/lib/orpc";
import {
  AGENT_INBOX_DOMAIN,
  hostedAgentPrefix,
} from "@quieter/mail/agent-inboxes";
import {
  AlertDialog,
  AlertDialogBody,
  AlertDialogCloseButton,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@quieter/ui/dropdown-menu";
import { FieldLabel } from "@quieter/ui/field";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Radio, RadioGroup, RadioIndicator } from "@quieter/ui/radio-group";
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
import { toast } from "@quieter/ui/toast";
import { Toggle, ToggleGroup } from "@quieter/ui/toggle";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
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
  const navigate = useNavigate({ from: "/settings" });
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
        search: (previous) => ({ ...previous, agentKeyId: credentialId }),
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
                  The agent can create and manage its own inboxes. It can’t open
                  personal or team mailboxes. The key is shown once.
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
                    Only you can see this key and its inboxes.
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
                      Off means the agent can receive and read only. You can
                      change this later.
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
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectList>
                      <SelectScrollDownArrow />
                    </SelectContent>
                  </Select>
                </TextField>

                {validationError === null ? null : (
                  <Text role="alert" tone="destructive">
                    {validationError}
                  </Text>
                )}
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
                    <Icon aria-hidden animation="spin" icon={Loading03Icon} />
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
        </DialogContent>
      </Dialog>
    </>
  );
};

type Lifetime =
  | (typeof AGENT_INBOX_LIFETIMES)[number]["duration"]
  | "permanent";

export const NewAgentInboxDialog = ({
  credential,
  domains,
  organizationId,
}: {
  credential: AgentCredential;
  domains: string[];
  organizationId: string;
}) => {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [domain, setDomain] = useState(domains[0] ?? AGENT_INBOX_DOMAIN);
  const [lifetime, setLifetime] = useState<Lifetime>("7d");
  const [operationId, setOperationId] = useState(() => crypto.randomUUID());
  const [validationError, setValidationError] = useState<string | null>(null);
  const [openedAt, setOpenedAt] = useState(Date.now);
  const createMutation = useMutation({
    mutationFn: async () =>
      await rpc.agentInboxes.create({
        credentialId: credential.id,
        domain,
        expiresIn: lifetime === "permanent" ? undefined : lifetime,
        name: name.trim(),
        operationId,
        organizationId,
      }),
    mutationKey: ["agent-inboxes", organizationId, credential.id, "create"],
    onError: (error) => {
      toastError(error, {
        boundary: "agent-inboxes",
        fallback: "Could not create the inbox.",
      });
    },
    onSuccess: async (inbox) => {
      setOpen(false);
      toast.success(`Created ${inbox.emailAddress}.`);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: getAgentInboxesQueryKey(organizationId),
        }),
        queryClient.invalidateQueries({ queryKey: getMailboxesQueryKey() }),
      ]);
    },
  });
  const isHosted = domain === AGENT_INBOX_DOMAIN;
  const localPart =
    (isHosted ? hostedAgentPrefix(name) : name.trim().toLowerCase()) || "name";
  const selectedLifetime = AGENT_INBOX_LIFETIMES.find(
    (option) => option.duration === lifetime
  );

  return (
    <>
      <Button
        onClick={() => {
          setName("");
          setDomain(domains[0] ?? AGENT_INBOX_DOMAIN);
          setLifetime("7d");
          setOperationId(crypto.randomUUID());
          setValidationError(null);
          setOpenedAt(Date.now());
          setOpen(true);
        }}
        size="sm"
      >
        <Icon aria-hidden icon={Add01Icon} />
        New inbox
      </Button>

      <Dialog
        onOpenChange={(nextOpen, details) => {
          if (!nextOpen && createMutation.isPending) {
            details.cancel();
            return;
          }
          setOpen(nextOpen);
        }}
        open={open}
      >
        <DialogContent className="w-[min(92vw,34rem)]">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (name.trim() === "") {
                setValidationError("Address is required.");
                return;
              }
              createMutation.mutate();
            }}
          >
            <DialogHeader>
              <DialogTitle>New inbox</DialogTitle>
              <DialogDescription>
                Created under {credential.name}. The agent can use it right
                away.
              </DialogDescription>
            </DialogHeader>

            <DialogBody spacing="5">
              <TextField>
                <FieldLabel>Address</FieldLabel>
                <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,14rem)]">
                  <TextFieldInput
                    aria-invalid={validationError !== null}
                    autoComplete="off"
                    maxLength={64}
                    onChange={(event) => {
                      setValidationError(null);
                      setName(event.target.value);
                    }}
                    placeholder="research"
                    value={name}
                  />
                  <Select
                    items={domains.map((item) => ({
                      label: `@${item}`,
                      value: item,
                    }))}
                    onValueChange={(next) => {
                      if (typeof next === "string") {
                        setDomain(next);
                      }
                    }}
                    value={domain}
                  >
                    <SelectTrigger aria-label="Domain">
                      <SelectValue className="text-left" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectScrollUpArrow />
                      <SelectList>
                        {domains.map((item) => (
                          <SelectItem key={item} value={item}>
                            @{item}
                          </SelectItem>
                        ))}
                      </SelectList>
                      <SelectScrollDownArrow />
                    </SelectContent>
                  </Select>
                </div>
                <Text size="caption" tone="muted">
                  Becomes{" "}
                  <span className="font-mono text-fg">
                    {isHosted
                      ? `${localPart}-…@${domain}`
                      : `${localPart}@${domain}`}
                  </span>
                  {isHosted
                    ? ". A random ending keeps shared-domain addresses hard to guess."
                    : "."}
                </Text>
                {validationError === null ? null : (
                  <Text role="alert" tone="destructive">
                    {validationError}
                  </Text>
                )}
              </TextField>

              <div className="space-y-2">
                <Text as="span" className="block" weight="medium">
                  Lifetime
                </Text>
                <ToggleGroup
                  aria-label="Lifetime"
                  className="grid w-full grid-cols-4"
                  onValueChange={(values) => {
                    const [next] = values;
                    if (next === "permanent") {
                      setLifetime(next);
                      return;
                    }
                    const option = AGENT_INBOX_LIFETIMES.find(
                      (item) => item.duration === next
                    );
                    if (option !== undefined) {
                      setLifetime(option.duration);
                    }
                  }}
                  value={[lifetime]}
                >
                  {AGENT_INBOX_LIFETIMES.map((option) => (
                    <Toggle key={option.duration} value={option.duration}>
                      {option.label}
                    </Toggle>
                  ))}
                  <Toggle value="permanent">Permanent</Toggle>
                </ToggleGroup>
                <Text size="caption" tone="muted">
                  {selectedLifetime === undefined
                    ? "Stays open until you retire it."
                    : `Expires ${formatAgentDate(new Date(openedAt + selectedLifetime.milliseconds), openedAt)}. New mail stops arriving then and the inbox retires. Extend or keep it any time before.`}
                </Text>
              </div>
            </DialogBody>

            <DialogFooter>
              <DialogCloseButton disabled={createMutation.isPending}>
                Cancel
              </DialogCloseButton>
              <Button disabled={createMutation.isPending} type="submit">
                {createMutation.isPending && (
                  <Icon aria-hidden animation="spin" icon={Loading03Icon} />
                )}
                Create inbox
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
};

export const RevokeAgentKeyDialog = ({
  activeInboxCount,
  credential,
  organizationId,
}: {
  activeInboxCount: number;
  credential: AgentCredential;
  organizationId: string;
}) => {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [retireInboxes, setRetireInboxes] = useState(false);
  const revokeMutation = useMutation({
    mutationFn: async () =>
      await rpc.agentInboxes.revoke({
        credentialId: credential.id,
        organizationId,
        retireInboxes: activeInboxCount > 0 && retireInboxes,
      }),
    mutationKey: ["agent-inboxes", organizationId, credential.id, "revoke"],
    onError: (error) => {
      toastError(error, {
        boundary: "agent-inboxes",
        fallback: "Could not revoke the key.",
      });
    },
    onSuccess: async () => {
      setOpen(false);
      toast.success(`Revoked ${credential.name}.`);
      await queryClient.invalidateQueries({
        queryKey: getAgentInboxesQueryKey(organizationId),
      });
    },
  });
  const options = [
    {
      description:
        "Mail keeps arriving. You can open them from Mailboxes. Expiry dates still apply.",
      label: "Keep them",
      value: "keep",
    },
    {
      description:
        "Stop new mail now. Existing mail stays readable until you delete the mailbox.",
      label: "Retire them too",
      value: "retire",
    },
  ] as const;

  return (
    <AlertDialog
      onOpenChange={(nextOpen, details) => {
        if (!nextOpen && revokeMutation.isPending) {
          details.cancel();
          return;
        }
        if (nextOpen) {
          setRetireInboxes(false);
        }
        setOpen(nextOpen);
      }}
      open={open}
    >
      <Button
        onClick={() => {
          setRetireInboxes(false);
          setOpen(true);
        }}
        size="sm"
        type="button"
        variant="destructive"
      >
        Revoke
      </Button>

      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Revoke {credential.name}</AlertDialogTitle>
          <AlertDialogDescription>
            The agent stops working right away. This can’t be undone. To restore
            access, create a new key.
          </AlertDialogDescription>
        </AlertDialogHeader>

        {activeInboxCount > 0 && (
          <AlertDialogBody>
            <fieldset>
              <legend className="mb-2 text-body font-medium text-fg">
                {activeInboxCount === 1
                  ? "Its active inbox"
                  : `Its ${activeInboxCount} active inboxes`}
              </legend>
              <RadioGroup
                aria-label="Active inboxes"
                onValueChange={(value) => {
                  setRetireInboxes(value === "retire");
                }}
                value={retireInboxes ? "retire" : "keep"}
              >
                {options.map((option) => (
                  <label
                    className={cn(
                      surfaceVariants({ padding: "snug", variant: "detail" }),
                      "flex cursor-default gap-3"
                    )}
                    htmlFor={`agent-revoke-${option.value}`}
                    key={option.value}
                  >
                    <Radio
                      aria-describedby={`agent-revoke-description-${option.value}`}
                      aria-labelledby={`agent-revoke-label-${option.value}`}
                      className="mt-1"
                      id={`agent-revoke-${option.value}`}
                      value={option.value}
                    >
                      <RadioIndicator />
                    </Radio>
                    <span>
                      <span
                        className="block text-body text-fg"
                        id={`agent-revoke-label-${option.value}`}
                      >
                        {option.label}
                      </span>
                      <span
                        className="mt-1 block text-caption/5 text-muted-fg"
                        id={`agent-revoke-description-${option.value}`}
                      >
                        {option.description}
                      </span>
                    </span>
                  </label>
                ))}
              </RadioGroup>
            </fieldset>
          </AlertDialogBody>
        )}

        <AlertDialogFooter>
          <AlertDialogCloseButton disabled={revokeMutation.isPending}>
            Cancel
          </AlertDialogCloseButton>
          <Button
            disabled={revokeMutation.isPending}
            onClick={() => {
              revokeMutation.mutate();
            }}
            variant="destructive"
          >
            {revokeMutation.isPending && (
              <Icon aria-hidden animation="spin" icon={Loading03Icon} />
            )}
            Revoke key
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export const AgentInboxActions = ({
  canExtend,
  inbox,
  now,
  organizationId,
}: {
  canExtend: boolean;
  inbox: AgentInbox;
  now: number;
  organizationId: string;
}) => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [confirmRetire, setConfirmRetire] = useState(false);
  const openMailbox = async () => {
    try {
      const manifest = await queryClient.query({
        ...mailboxesQueryOptions(),
        staleTime: 0,
      });
      if (
        !manifest.groups.some((group) =>
          group.mailboxes.some((item) => item.id === inbox.mailboxId)
        )
      ) {
        toast.error("This mailbox is no longer available.");
        return;
      }
      await navigate({
        search: { mailbox: "inbox", mailboxId: inbox.mailboxId },
        to: "/",
      });
    } catch (error) {
      toastError(error, {
        boundary: "agent-inboxes",
        fallback: "Could not open the mailbox.",
      });
    }
  };
  const isActive = getAgentInboxStatus(inbox, now) === "active";
  const currentExpiry =
    inbox.expiresAt === null ? null : Date.parse(inbox.expiresAt);
  const refresh = async () => {
    await queryClient.invalidateQueries({
      queryKey: getAgentInboxesQueryKey(organizationId),
    });
  };
  const updateMutation = useMutation({
    mutationFn: async (expiresIn: string | null) =>
      await rpc.agentInboxes.update({
        expiresIn,
        mailboxId: inbox.mailboxId,
        organizationId,
      }),
    mutationKey: ["agent-inboxes", organizationId, inbox.mailboxId, "update"],
    onError: (error) => {
      toastError(error, {
        boundary: "agent-inboxes",
        fallback: "Could not change the expiry.",
      });
    },
    onSuccess: async (updated) => {
      toast.success(
        updated.expiresAt === null
          ? `${updated.emailAddress} is now permanent.`
          : `${updated.emailAddress} now expires ${formatAgentDate(updated.expiresAt, Date.now())}.`
      );
      await refresh();
    },
  });
  const retireMutation = useMutation({
    mutationFn: async () =>
      await rpc.agentInboxes.retire({
        mailboxId: inbox.mailboxId,
        organizationId,
      }),
    mutationKey: ["agent-inboxes", organizationId, inbox.mailboxId, "retire"],
    onError: (error) => {
      toastError(error, {
        boundary: "agent-inboxes",
        fallback: "Could not retire the inbox.",
      });
    },
    onSuccess: async () => {
      setConfirmRetire(false);
      toast.success(`Retired ${inbox.emailAddress}.`);
      await refresh();
    },
  });
  const isPending = updateMutation.isPending || retireMutation.isPending;
  const extensions =
    currentExpiry === null
      ? []
      : AGENT_INBOX_LIFETIMES.filter(
          (option) => now + option.milliseconds > currentExpiry
        );

  return (
    <>
      <DropdownMenu>
        <IconButtonTooltip label="Inbox actions">
          <DropdownMenuTrigger
            render={
              <Button
                aria-label={`Actions for ${inbox.emailAddress}`}
                disabled={isPending}
                size="icon-sm"
                variant="ghost"
              />
            }
          >
            <Icon
              aria-hidden
              animation={isPending ? "spin" : undefined}
              icon={isPending ? Loading03Icon : MoreVerticalIcon}
            />
          </DropdownMenuTrigger>
        </IconButtonTooltip>

        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onSelect={() => {
              void openMailbox();
            }}
          >
            Open mailbox
          </DropdownMenuItem>
          {isActive && canExtend && (
            <>
              {extensions.map((option) => (
                <DropdownMenuItem
                  key={option.duration}
                  onSelect={() => {
                    updateMutation.mutate(option.duration);
                  }}
                >
                  <span className="flex-1">Expire in {option.label}</span>
                  <span className="text-caption text-muted-fg">
                    {formatAgentDate(new Date(now + option.milliseconds), now)}
                  </span>
                </DropdownMenuItem>
              ))}
              {currentExpiry !== null && (
                <DropdownMenuItem
                  onSelect={() => {
                    updateMutation.mutate(null);
                  }}
                >
                  Keep permanently
                </DropdownMenuItem>
              )}
            </>
          )}
          {inbox.retiredAt === null && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => {
                  setConfirmRetire(true);
                }}
                tone="destructive"
              >
                Retire inbox
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog
        onOpenChange={(nextOpen, details) => {
          if (!nextOpen && retireMutation.isPending) {
            details.cancel();
            return;
          }
          setConfirmRetire(nextOpen);
        }}
        open={confirmRetire}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Retire {inbox.emailAddress}</AlertDialogTitle>
            <AlertDialogDescription>
              New mail stops arriving and the agent loses access. Existing mail
              stays readable in Mailboxes until you delete the mailbox. This
              can’t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCloseButton disabled={retireMutation.isPending}>
              Cancel
            </AlertDialogCloseButton>
            <Button
              disabled={retireMutation.isPending}
              onClick={() => {
                retireMutation.mutate();
              }}
              variant="destructive"
            >
              {retireMutation.isPending && (
                <Icon aria-hidden animation="spin" icon={Loading03Icon} />
              )}
              Retire inbox
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};
