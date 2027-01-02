"use client";

import {
  Add01Icon,
  Globe02Icon,
  Loading03Icon,
} from "@hugeicons/core-free-icons";
import { appName } from "@quieter/app/env";
import { getOrganizationMailDomainsQueryKey } from "@quieter/app/features/settings/components/organization-settings/mail-domains";
import type { OrganizationMailDomain } from "@quieter/app/features/settings/components/organization-settings/mail-domains";
import { orpc } from "@quieter/app/lib/orpc";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@quieter/ui/dialog";
import { Icon } from "@quieter/ui/icon";
import { Radio, RadioGroup, RadioIndicator } from "@quieter/ui/radio-group";
import { surfaceVariants } from "@quieter/ui/surface";
import { Text } from "@quieter/ui/text";
import { TextField, TextFieldInput } from "@quieter/ui/text-field";
import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { ReactNode } from "react";
import { z } from "zod";

type MailDomainMode = OrganizationMailDomain["mode"];

const modeOptions = [
  {
    description: `Authenticate the domain for transactional and API mail without routing incoming messages to ${appName}.`,
    label: "Send only",
    value: "send_only",
  },
  {
    description:
      "Send mail and create mailboxes that receive messages addressed to this domain.",
    label: "Send and receive",
    value: "send_and_receive",
  },
] as const satisfies {
  description: string;
  label: string;
  value: MailDomainMode;
}[];

export const RegisterDomainForm = ({
  fixedMode,
  onCancel,
  onCreated,
  organizationId,
}: {
  /**
   * Locks the form to one mail mode and hides the choice, for flows such as
   * onboarding where the intent already determines the mode.
   */
  fixedMode?: MailDomainMode;
  onCancel: () => void;
  onCreated?: (domainId: string) => void;
  organizationId: string;
}) => {
  const queryClient = useQueryClient();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const createSetupMutation = useMutation({
    ...orpc.mailDomains.createSetup.mutationOptions(),
    mutationKey: ["mail-domains", organizationId, "create-setup"],
  });
  const form = useForm({
    defaultValues: {
      domain: "",
      mode: fixedMode ?? "send_only",
    },
    onSubmit: async ({ value }) => {
      setSubmitError(null);
      try {
        const result = await createSetupMutation.mutateAsync({
          domain: value.domain,
          mode: value.mode,
          organizationId,
        });
        await queryClient.invalidateQueries({
          queryKey: getOrganizationMailDomainsQueryKey(organizationId),
        });
        onCreated?.(result.domainId);
      } catch (error) {
        setSubmitError(
          error instanceof Error ? error.message : "Could not register domain."
        );
      }
    },
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z.object({
        domain: z.string().trim().min(1, "Domain is required."),
        mode: z.enum(["send_only", "send_and_receive"]),
      }),
    },
  });

  return (
    <form
      action={async () => {
        await form.handleSubmit();
      }}
      className="space-y-3"
    >
      <form.Field name="domain">
        {(field) => (
          <TextField>
            <TextFieldInput
              aria-invalid={field.state.meta.errors.length > 0}
              aria-label="Domain"
              autoComplete="off"
              name={field.name}
              onBlur={() => {
                field.handleBlur();
              }}
              onChange={(event) => {
                setSubmitError(null);
                field.handleChange(event.target.value);
              }}
              placeholder="example.com"
              value={field.state.value}
            />
            {field.state.meta.errors.map((error) => (
              <Text key={error?.message} tone="destructive">
                {error?.message}
              </Text>
            ))}
          </TextField>
        )}
      </form.Field>

      {fixedMode === undefined ? (
        <form.Field name="mode">
          {(field) => (
            <fieldset className="space-y-2">
              <legend className="mb-2 text-body font-medium text-fg">
                Mail mode
              </legend>
              <RadioGroup
                aria-label="Mail mode"
                value={field.state.value}
                onValueChange={(value) => {
                  if (value === "send_only" || value === "send_and_receive") {
                    field.handleChange(value);
                  }
                }}
              >
                {modeOptions.map((option) => (
                  <label
                    htmlFor={`domain-mode-${option.value}`}
                    className={cn(
                      surfaceVariants({ variant: "detail" }),
                      "flex cursor-default gap-3"
                    )}
                    key={option.value}
                  >
                    <Radio
                      aria-describedby={`domain-mode-description-${option.value}`}
                      aria-labelledby={`domain-mode-label-${option.value}`}
                      className="mt-1"
                      id={`domain-mode-${option.value}`}
                      value={option.value}
                    >
                      <RadioIndicator />
                    </Radio>
                    <span>
                      <span
                        className="block text-body font-medium text-fg"
                        id={`domain-mode-label-${option.value}`}
                      >
                        {option.label}
                      </span>
                      <span
                        id={`domain-mode-description-${option.value}`}
                        className="mt-1 block text-caption/5 text-muted-fg"
                      >
                        {option.description}
                      </span>
                    </span>
                  </label>
                ))}
              </RadioGroup>
            </fieldset>
          )}
        </form.Field>
      ) : null}

      {submitError !== null &&
      submitError !== undefined &&
      submitError !== "" ? (
        <Text tone="destructive">{submitError}</Text>
      ) : null}

      <ActionFooter>
        <Button
          disabled={createSetupMutation.isPending}
          onClick={onCancel}
          size="sm"
          type="button"
          variant="secondary"
        >
          Cancel
        </Button>
        <Button
          disabled={createSetupMutation.isPending}
          size="sm"
          type="submit"
        >
          {createSetupMutation.isPending ? (
            <Icon aria-hidden animation="spin" icon={Loading03Icon} />
          ) : (
            <Icon aria-hidden icon={Globe02Icon} />
          )}
          Register domain
        </Button>
      </ActionFooter>
    </form>
  );
};

export const RegisterDomainDialog = ({
  children,
  forMailbox = false,
  onCreated,
  organizationId,
}: {
  children?: ReactNode;
  forMailbox?: boolean;
  onCreated?: (domainId: string) => void;
  organizationId: string;
}) => {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        onClick={() => {
          setOpen(true);
        }}
        size="sm"
      >
        {children ?? (
          <>
            <Icon aria-hidden icon={Add01Icon} />
            Register
          </>
        )}
      </Button>

      <Dialog onOpenChange={setOpen} open={open}>
        <DialogContent className="w-[min(94vw,36rem)]">
          <DialogHeader>
            <DialogTitle>Register domain</DialogTitle>
            <DialogDescription>
              {forMailbox
                ? "Add the domain you want to use for your mailbox. You’ll verify it before you can receive email."
                : "Choose what this domain can do. You can expand its capabilities later."}
            </DialogDescription>
          </DialogHeader>

          <DialogBody>
            <RegisterDomainForm
              fixedMode={forMailbox ? "send_and_receive" : undefined}
              onCancel={() => {
                setOpen(false);
              }}
              onCreated={(domainId) => {
                setOpen(false);
                onCreated?.(domainId);
              }}
              organizationId={organizationId}
            />
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  );
};
