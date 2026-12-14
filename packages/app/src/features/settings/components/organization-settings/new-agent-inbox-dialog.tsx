"use client";

import { Add01Icon, Loading03Icon } from "@hugeicons/core-free-icons";
import { MailLayoutRegion } from "@quieter/app/features/motion/mail-layout-region";
import {
  AGENT_INBOX_LIFETIMES,
  formatAgentDate,
  getAgentInboxesQueryKey,
} from "@quieter/app/features/settings/components/organization-settings/agent-inboxes";
import type { AgentCredential } from "@quieter/app/features/settings/components/organization-settings/agent-inboxes";
import { toastError } from "@quieter/app/lib/error-toast";
import { getMailboxesQueryKey } from "@quieter/app/lib/mailboxes-query";
import { rpc } from "@quieter/app/lib/orpc";
import {
  AGENT_INBOX_DOMAIN,
  hostedAgentPrefix,
} from "@quieter/mail/agent-inboxes";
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
import { FieldLabel } from "@quieter/ui/field";
import { Icon } from "@quieter/ui/icon";
import { InputAddon, InputGroup } from "@quieter/ui/input-group";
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
import { Text } from "@quieter/ui/text";
import { TextField, TextFieldInput } from "@quieter/ui/text-field";
import { toast } from "@quieter/ui/toast";
import { Toggle, ToggleGroup } from "@quieter/ui/toggle";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence } from "motion/react";
import { useRef, useState } from "react";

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
  const operations = useRef(new Map<string, string>());
  const [validationError, setValidationError] = useState<string | null>(null);
  const [openedAt, setOpenedAt] = useState(Date.now);
  const createMutation = useMutation({
    mutationFn: async () => {
      const request = JSON.stringify([domain, name.trim(), lifetime]);
      const operationId =
        operations.current.get(request) ?? crypto.randomUUID();
      operations.current.set(request, operationId);
      return await rpc.agentInboxes.create({
        credentialId: credential.id,
        domain,
        expectedCanSend: credential.canSend,
        expiresIn: lifetime === "permanent" ? undefined : lifetime,
        name: name.trim(),
        operationId,
        organizationId,
      });
    },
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
          operations.current.clear();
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
                {credential.name}{" "}
                {credential.canSend
                  ? "can read and send mail"
                  : "can only read mail"}{" "}
                in this inbox.
                {credential.pendingReveal &&
                  " Collect the key to connect your agent."}
              </DialogDescription>
            </DialogHeader>

            <DialogBody spacing="5">
              <TextField>
                <FieldLabel htmlFor="agent-inbox-address">Address</FieldLabel>
                <InputGroup>
                  <TextFieldInput
                    aria-invalid={validationError !== null}
                    autoComplete="off"
                    chrome="attached"
                    id="agent-inbox-address"
                    maxLength={64}
                    onChange={(event) => {
                      setValidationError(null);
                      setName(event.target.value);
                    }}
                    placeholder="research"
                    value={name}
                  />
                  <InputAddon aria-hidden>@</InputAddon>
                  <Select
                    items={domains.map((item) => ({
                      label: item,
                      value: item,
                    }))}
                    onValueChange={(next) => {
                      if (typeof next === "string") {
                        setDomain(next);
                      }
                    }}
                    value={domain}
                  >
                    <SelectTrigger
                      id="agent-inbox-domain"
                      aria-labelledby={undefined}
                      aria-label="Domain"
                      size="sm"
                      variant="attached"
                      className="w-1/2 max-w-56"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent align="end">
                      <SelectScrollUpArrow />
                      <SelectList>
                        {domains.map((item) => (
                          <SelectItem key={item} value={item}>
                            {item}
                          </SelectItem>
                        ))}
                      </SelectList>
                      <SelectScrollDownArrow />
                    </SelectContent>
                  </Select>
                </InputGroup>
                <div>
                  <AnimatePresence initial={false}>
                    <MailLayoutRegion key={domain}>
                      <Text size="caption" tone="muted">
                        Becomes{" "}
                        <span className="font-mono wrap-anywhere text-fg">
                          {isHosted
                            ? `${localPart}-…@${domain}`
                            : `${localPart}@${domain}`}
                        </span>
                        {isHosted
                          ? ". A random ending keeps shared-domain addresses hard to guess."
                          : ". This address stays reserved while your team holds the domain, even after you delete the mailbox."}
                      </Text>
                    </MailLayoutRegion>
                  </AnimatePresence>
                </div>
                <AnimatePresence initial={false}>
                  {validationError !== null && (
                    <MailLayoutRegion key="validation">
                      <Text role="alert" tone="destructive">
                        {validationError}
                      </Text>
                    </MailLayoutRegion>
                  )}
                </AnimatePresence>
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
                <div>
                  <AnimatePresence initial={false}>
                    <MailLayoutRegion
                      key={
                        selectedLifetime === undefined
                          ? "permanent"
                          : "temporary"
                      }
                    >
                      <Text size="caption" tone="muted">
                        {selectedLifetime === undefined
                          ? "Stays open until you retire it."
                          : `Expires ${formatAgentDate(new Date(openedAt + selectedLifetime.milliseconds), openedAt)}. New mail stops arriving then and the inbox retires. Extend or keep it any time before.`}
                      </Text>
                    </MailLayoutRegion>
                  </AnimatePresence>
                </div>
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
