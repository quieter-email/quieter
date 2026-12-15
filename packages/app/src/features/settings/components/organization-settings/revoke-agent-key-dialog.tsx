"use client";

import { Loading03Icon } from "@hugeicons/core-free-icons";
import { getAgentInboxesQueryKey } from "@quieter/app/features/settings/components/organization-settings/agent-inboxes";
import type { AgentCredential } from "@quieter/app/features/settings/components/organization-settings/agent-inboxes";
import { toastError } from "@quieter/app/lib/error-toast";
import { getMailboxesQueryKey } from "@quieter/app/lib/mailboxes-query";
import { rpc } from "@quieter/app/lib/orpc";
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
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { Radio, RadioGroup, RadioIndicator } from "@quieter/ui/radio-group";
import { surfaceVariants } from "@quieter/ui/surface";
import { toast } from "@quieter/ui/toast";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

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
        retireInboxes,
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
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: getAgentInboxesQueryKey(organizationId),
        }),
        queryClient.invalidateQueries({ queryKey: getMailboxesQueryKey() }),
      ]);
    },
  });
  const options = [
    {
      description:
        "Mail keeps arriving until each inbox expires or is retired.",
      label: "Keep them",
      value: "keep",
    },
    {
      description:
        "Stop new mail now. People with mailbox access can still read existing mail.",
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
            The agent loses access immediately. A new key can create inboxes but
            can’t open this key’s inboxes.
          </AlertDialogDescription>
        </AlertDialogHeader>

        {(activeInboxCount > 0 || retireInboxes) && (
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
