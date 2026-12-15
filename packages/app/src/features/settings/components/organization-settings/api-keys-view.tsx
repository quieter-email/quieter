"use client";

import {
  Add01Icon,
  Delete02Icon,
  Key02Icon,
  Loading03Icon,
  Refresh01Icon,
} from "@hugeicons/core-free-icons";
import { runDetached } from "@quieter/app/features/settings/components/mailboxes-settings-shared";
import {
  getKeyResetOptions,
  getOrganizationApiKeysQueryKey,
  organizationApiKeysQueryOptions,
} from "@quieter/app/features/settings/components/organization-settings/api-keys";
import type { OrganizationApiKey } from "@quieter/app/features/settings/components/organization-settings/api-keys";
import { BillingAccessNotice } from "@quieter/app/features/settings/components/organization-settings/billing-access-notice";
import { formatCount } from "@quieter/app/features/settings/components/organization-settings/domain";
import type { FullOrganization } from "@quieter/app/features/settings/components/organization-settings/domain";
import { MutedActionButton } from "@quieter/app/features/settings/components/organization-settings/settings-row";
import {
  SettingsErrorState,
  SettingsLoadingState,
  SettingsPageHeader,
  SettingsRow,
  SettingsRows,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import { authClient } from "@quieter/app/lib/auth";
import { toastError } from "@quieter/app/lib/error-toast";
import {
  ORGANIZATION_API_KEY_CONFIG_ID,
  ORGANIZATION_API_KEY_MAX_EXPIRATION_DAYS,
} from "@quieter/auth/organization-api-key";
import { BILLING_FEATURES } from "@quieter/billing/plans";
import {
  getBlockingQueryError,
  rethrowClassified,
} from "@quieter/orpc-client/client-errors";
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
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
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
import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { z } from "zod";

import { useExpiryClock } from "./use-expiry-clock";

const getMutationErrorMessage = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

const DEFAULT_API_KEY_PREFIX = "quieter_";
const SECONDS_PER_DAY = 86_400;

const expirationOptions = [
  { label: "1 week", seconds: 60 * 60 * 24 * 7, value: "one_week" },
  { label: "1 month", seconds: 60 * 60 * 24 * 30, value: "one_month" },
  { label: "3 months", seconds: 60 * 60 * 24 * 90, value: "three_months" },
  { label: "6 months", seconds: 60 * 60 * 24 * 180, value: "six_months" },
  {
    label: "1 year",
    seconds: SECONDS_PER_DAY * ORGANIZATION_API_KEY_MAX_EXPIRATION_DAYS,
    value: "one_year",
  },
  { label: "Never", seconds: null, value: "never" },
] as const;

type ExpirationValue = (typeof expirationOptions)[number]["value"];

const dateFormatter = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
});

const formatApiKeyDate = (value: Date | string | null) => {
  if (value === null) {
    return "Never";
  }

  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : dateFormatter.format(date);
};

const formatApiKeyPreview = (apiKey: OrganizationApiKey) => {
  const trimmedPrefix = apiKey.prefix?.trim() ?? "";
  const prefix = trimmedPrefix === "" ? DEFAULT_API_KEY_PREFIX : trimmedPrefix;
  const start = apiKey.start ?? "";

  if (start === "") {
    return `${prefix}…`;
  }
  if (start.startsWith(prefix)) {
    return `${start}…`;
  }

  return `${prefix}…`;
};

const formatApiKeyMeta = (apiKey: OrganizationApiKey, now: number) => {
  let status = "Active";
  if (!apiKey.enabled) {
    status = "Disabled";
  } else if (
    apiKey.expiresAt !== null &&
    new Date(apiKey.expiresAt).getTime() <= now
  ) {
    status = "Expired";
  }
  const expiration =
    apiKey.expiresAt === null
      ? "no expiration"
      : `expires ${formatApiKeyDate(apiKey.expiresAt)}`;
  return `${status}, ${expiration}, last used ${formatApiKeyDate(apiKey.lastRequest)}`;
};

const isExpirationValue = (value: string | null): value is ExpirationValue =>
  expirationOptions.some((option) => option.value === value);

const getManageApiKeysReason = ({
  billingAccessUnknown,
  billingPending,
  canManageApiKeys,
  canUseOrganizationApiKeys,
}: {
  billingAccessUnknown: boolean;
  billingPending: boolean;
  canManageApiKeys: boolean;
  canUseOrganizationApiKeys: boolean;
}) => {
  if (billingPending) {
    return "Loading billing access…";
  }
  if (billingAccessUnknown) {
    return "Could not load billing access.";
  }
  if (!canUseOrganizationApiKeys) {
    return `Creating API keys requires ${BILLING_FEATURES.organizationApiKeys.requirementLabel} billing.`;
  }
  if (!canManageApiKeys) {
    return "Only admins and owners can create API keys.";
  }
  return null;
};

const copyText = async (value: string) => {
  try {
    await navigator.clipboard.writeText(value);
    toast.success("Copied API key to clipboard.");
  } catch {
    toast.error("Could not copy to clipboard.");
  }
};

export const CreatedApiKeyReveal = ({
  createdKey,
  onClose,
  title,
}: {
  createdKey: string;
  onClose: () => void;
  title: string;
}) => (
  <>
    <DialogHeader>
      <DialogTitle>{title}</DialogTitle>
      <DialogDescription>
        The full key is shown once. Store it before closing this dialog.
      </DialogDescription>
    </DialogHeader>

    <DialogBody spacing="3">
      <Button
        aria-label="Copy API key"
        fullWidth
        onClick={() => {
          runDetached(async () => {
            await copyText(createdKey);
          });
        }}
        size="auto"
        type="button"
        variant="outline"
      >
        <code className="font-mono text-caption break-all">{createdKey}</code>
      </Button>
      <p className="text-body text-muted-fg">Click the key to copy it.</p>
    </DialogBody>

    <DialogFooter>
      <Button onClick={onClose}>Done</Button>
    </DialogFooter>
  </>
);

const CreateApiKeyDialog = ({
  organizationId,
  disabledReason,
}: {
  organizationId: string;
  disabledReason: string | null;
}) => {
  const [open, setOpen] = useState(false);
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const createMutation = useMutation({
    gcTime: 0,
    mutationFn: async (input: {
      expiresIn: number | null;
      name: string;
      organizationId: string;
    }) => {
      const response = await authClient.apiKey.create({
        configId: ORGANIZATION_API_KEY_CONFIG_ID,
        expiresIn: input.expiresIn,
        name: input.name,
        organizationId: input.organizationId,
        prefix: DEFAULT_API_KEY_PREFIX,
      });

      if (response.error) {
        rethrowClassified(response.error, "Could not create API key.");
      }

      const createdApiKey = response.data?.key;
      if (createdApiKey === undefined || createdApiKey === "") {
        throw new Error("Could not read the created API key.");
      }

      return response.data;
    },
    mutationKey: ["organization-api-keys", organizationId, "create"],
    onSuccess: async (data) => {
      if (data === null || data === undefined) {
        return;
      }
      setCreatedKey(data.key);
      await queryClient.invalidateQueries({
        queryKey: getOrganizationApiKeysQueryKey(organizationId),
      });
    },
  });
  const form = useForm({
    defaultValues: {
      expiration: "one_month" as ExpirationValue,
      name: "",
    },
    onSubmit: async ({ value }) => {
      if (disabledReason !== null) {
        return;
      }
      setSubmitError(null);
      const expiration = expirationOptions.find(
        (option) => option.value === value.expiration
      );

      try {
        await createMutation.mutateAsync({
          expiresIn: expiration?.seconds ?? null,
          name: value.name.trim(),
          organizationId,
        });
      } catch (mutationError: unknown) {
        setSubmitError(
          getMutationErrorMessage(mutationError, "Could not create API key.")
        );
      }
    },
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z.object({
        expiration: z.enum(expirationOptions.map((option) => option.value)),
        name: z
          .string()
          .trim()
          .min(1, "Name is required.")
          .max(64, "Name is too long."),
      }),
    },
  });
  const resetDialog = () => {
    createMutation.reset();
    setCreatedKey(null);
    setSubmitError(null);
    form.reset({
      expiration: "one_month",
      name: "",
    });
  };

  if (disabledReason && !open) {
    return (
      <MutedActionButton
        icon={<Icon aria-hidden icon={Key02Icon} />}
        label="Create"
        reason={disabledReason}
      />
    );
  }

  return (
    <>
      <Button
        onClick={() => {
          resetDialog();
          setOpen(true);
        }}
        size="sm"
      >
        <Icon aria-hidden icon={Add01Icon} />
        Create
      </Button>

      <Dialog
        onOpenChange={(nextOpen, details) => {
          if (!nextOpen && (createdKey !== null || createMutation.isPending)) {
            details.cancel();
            return;
          }
          setOpen(nextOpen);
          if (!nextOpen) {
            resetDialog();
          }
        }}
        open={open}
      >
        <DialogContent className="w-[min(92vw,34rem)]">
          {createdKey === null ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                runDetached(async () => {
                  await form.handleSubmit();
                });
              }}
            >
              <DialogHeader>
                <DialogTitle>Create API key</DialogTitle>
                <DialogDescription>
                  The full key is shown once. Store it before closing this
                  dialog.
                </DialogDescription>
              </DialogHeader>

              <DialogBody spacing="3">
                <form.Field name="name">
                  {(field) => (
                    <TextField>
                      <FieldLabel>Name</FieldLabel>
                      <TextFieldInput
                        aria-invalid={field.state.meta.errors.length > 0}
                        name={field.name}
                        onBlur={() => {
                          field.handleBlur();
                        }}
                        onChange={(event) => {
                          setSubmitError(null);
                          field.handleChange(event.target.value);
                        }}
                        placeholder="Production"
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

                <form.Field name="expiration">
                  {(field) => (
                    <TextField>
                      <FieldLabel>Expiration</FieldLabel>
                      <Select
                        items={expirationOptions.map(({ label, value }) => ({
                          label,
                          value,
                        }))}
                        name={field.name}
                        onValueChange={(next) => {
                          setSubmitError(null);
                          if (isExpirationValue(next)) {
                            field.handleChange(next);
                          }
                        }}
                        value={field.state.value}
                      >
                        <SelectTrigger
                          aria-invalid={field.state.meta.errors.length > 0}
                          onBlur={() => {
                            field.handleBlur();
                          }}
                        >
                          <SelectValue className="text-left" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectScrollUpArrow />
                          <SelectList>
                            {expirationOptions.map((option) => (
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
                      {field.state.meta.errors.map((error) => (
                        <Text key={error?.message} tone="destructive">
                          {error?.message}
                        </Text>
                      ))}
                    </TextField>
                  )}
                </form.Field>

                {disabledReason || submitError ? (
                  <Text tone="destructive">
                    {disabledReason ?? submitError}
                  </Text>
                ) : null}
              </DialogBody>

              <DialogFooter>
                <DialogCloseButton disabled={createMutation.isPending}>
                  Cancel
                </DialogCloseButton>
                <Button
                  disabled={createMutation.isPending || disabledReason !== null}
                  type="submit"
                >
                  {createMutation.isPending ? (
                    <Icon aria-hidden animation="spin" icon={Loading03Icon} />
                  ) : (
                    <Icon aria-hidden icon={Key02Icon} />
                  )}
                  Create
                </Button>
              </DialogFooter>
            </form>
          ) : (
            <CreatedApiKeyReveal
              createdKey={createdKey}
              onClose={() => {
                setOpen(false);
                resetDialog();
              }}
              title="API key created"
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
};

const ResetApiKeyDialog = ({
  apiKey,
  canReset,
  onClosed,
  organizationId,
}: {
  apiKey: OrganizationApiKey;
  canReset: boolean;
  onClosed: () => void;
  organizationId: string;
}) => {
  const [open, setOpen] = useState(true);
  const [replacement, setReplacement] = useState<{
    key: string;
    revoked: boolean;
  } | null>(null);
  const queryClient = useQueryClient();
  const reason = canReset
    ? getKeyResetOptions(apiKey).reason
    : "Reset is currently unavailable.";
  const resetMutation = useMutation({
    gcTime: 0,
    mutationFn: async (expiresIn: number | null) => {
      const createResponse = await authClient.apiKey.create({
        configId: ORGANIZATION_API_KEY_CONFIG_ID,
        expiresIn,
        name: (() => {
          const trimmed = apiKey.name?.trim() ?? "";
          return trimmed === "" ? "API key" : trimmed;
        })(),
        organizationId,
        prefix: (() => {
          const trimmed = apiKey.prefix?.trim() ?? "";
          return trimmed === "" ? DEFAULT_API_KEY_PREFIX : trimmed;
        })(),
      });

      if (createResponse.error) {
        rethrowClassified(
          createResponse.error,
          "Could not create the replacement key."
        );
      }

      const replacementKey = createResponse.data?.key;
      if (replacementKey === undefined || replacementKey === "") {
        throw new Error("Could not read the replacement API key.");
      }

      try {
        const deleteResponse = await authClient.apiKey.delete({
          configId: ORGANIZATION_API_KEY_CONFIG_ID,
          keyId: apiKey.id,
        });
        return { key: replacementKey, revoked: !deleteResponse.error };
      } catch {
        return { key: replacementKey, revoked: false };
      }
    },
    mutationKey: ["organization-api-keys", organizationId, apiKey.id, "reset"],
    onError: async (error: unknown) => {
      try {
        await queryClient.invalidateQueries({
          queryKey: getOrganizationApiKeysQueryKey(organizationId),
        });
      } catch {
        /* cache refresh failures are non-fatal */
      }
      toastError(error, {
        boundary: "organization-api-keys",
        fallback: "Could not reset API key.",
      });
    },
    onSuccess: (data) => {
      setReplacement(data);
    },
  });
  const closeDialog = async () => {
    const shouldRefresh = replacement !== null;
    setOpen(false);
    if (shouldRefresh) {
      try {
        await queryClient.invalidateQueries({
          queryKey: getOrganizationApiKeysQueryKey(organizationId),
        });
      } catch {
        /* cache refresh failures are non-fatal */
      }
    }
  };

  return (
    <AlertDialog
      onOpenChange={(nextOpen, details) => {
        if (!nextOpen && (resetMutation.isPending || replacement !== null)) {
          details.cancel();
          return;
        }
        if (!nextOpen) {
          runDetached(closeDialog);
        }
      }}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) {
          onClosed();
        }
      }}
      open={open}
    >
      <AlertDialogContent>
        {replacement === null ? (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>Reset API key</AlertDialogTitle>
              <AlertDialogDescription>
                Create a new secret for {apiKey.name ?? "this key"} and revoke
                the previous key.
              </AlertDialogDescription>
            </AlertDialogHeader>

            <AlertDialogBody>
              <p className="text-body text-muted-fg">
                Update any integrations that still use the old key.
              </p>
              <p className="text-body text-muted-fg">
                {reason ??
                  (apiKey.expiresAt === null
                    ? "The replacement will have no expiration date."
                    : `The replacement will also expire on ${formatApiKeyDate(apiKey.expiresAt)}.`)}
              </p>
            </AlertDialogBody>

            <AlertDialogFooter>
              <AlertDialogCloseButton disabled={resetMutation.isPending}>
                Cancel
              </AlertDialogCloseButton>
              <Button
                disabled={resetMutation.isPending || reason !== null}
                onClick={() => {
                  const reset = getKeyResetOptions(apiKey);
                  if (reset.reason !== null) {
                    toastError(new Error(reset.reason), {
                      fallback: reset.reason,
                      report: false,
                    });
                    return;
                  }
                  resetMutation.mutate(reset.expiresIn);
                }}
                variant="destructive"
              >
                {resetMutation.isPending ? (
                  <Icon aria-hidden animation="spin" icon={Loading03Icon} />
                ) : (
                  <Icon aria-hidden icon={Refresh01Icon} />
                )}
                Reset
              </Button>
            </AlertDialogFooter>
          </>
        ) : (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {replacement.revoked
                  ? "API key reset"
                  : "Replacement API key created"}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {replacement.revoked
                  ? "The previous key has been revoked. Store the new key before closing."
                  : "The previous key may still work. Store the new key, then check the key list and delete the previous key if it is still there."}
              </AlertDialogDescription>
            </AlertDialogHeader>

            <AlertDialogBody spacing="3">
              <Button
                aria-label="Copy replacement API key"
                fullWidth
                onClick={() => {
                  runDetached(async () => {
                    await copyText(replacement.key);
                  });
                }}
                size="auto"
                type="button"
                variant="outline"
              >
                <code className="font-mono text-caption break-all">
                  {replacement.key}
                </code>
              </Button>
              <p className="text-body text-muted-fg">
                Click the key to copy it.
              </p>
            </AlertDialogBody>

            <AlertDialogFooter>
              <Button
                onClick={() => {
                  runDetached(closeDialog);
                }}
              >
                Done
              </Button>
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
};

const DeleteApiKeyDialog = ({
  apiKey,
  organizationId,
}: {
  apiKey: OrganizationApiKey;
  organizationId: string;
}) => {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const deleteMutation = useMutation({
    mutationFn: async () => {
      const response = await authClient.apiKey.delete({
        configId: ORGANIZATION_API_KEY_CONFIG_ID,
        keyId: apiKey.id,
      });

      if (response.error) {
        rethrowClassified(response.error, "Could not remove API key.");
      }

      return response.data;
    },
    mutationKey: ["organization-api-keys", organizationId, apiKey.id, "delete"],
    onError: (error) => {
      toastError(error, {
        boundary: "organization-api-keys",
        fallback: "Could not remove API key.",
      });
    },
    onSuccess: async () => {
      setOpen(false);
      await queryClient.invalidateQueries({
        queryKey: getOrganizationApiKeysQueryKey(organizationId),
      });
      toast.success("API key removed.");
    },
  });

  return (
    <AlertDialog onOpenChange={setOpen} open={open}>
      <IconButtonTooltip label="Remove key">
        <Button
          aria-label="Remove key"
          disabled={deleteMutation.isPending}
          onClick={() => {
            setOpen(true);
          }}
          size="icon-sm"
          type="button"
          variant="destructive"
        >
          <Icon
            aria-hidden
            animation={deleteMutation.isPending ? "spin" : undefined}
            icon={deleteMutation.isPending ? Loading03Icon : Delete02Icon}
          />
        </Button>
      </IconButtonTooltip>

      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove API key</AlertDialogTitle>
          <AlertDialogDescription>
            This immediately disables access for {apiKey.name ?? "this key"}.
          </AlertDialogDescription>
        </AlertDialogHeader>

        <AlertDialogBody>
          <p className="text-body text-muted-fg">
            This action cannot be undone.
          </p>
        </AlertDialogBody>

        <AlertDialogFooter>
          <AlertDialogCloseButton disabled={deleteMutation.isPending}>
            Cancel
          </AlertDialogCloseButton>
          <Button
            disabled={deleteMutation.isPending}
            onClick={() => {
              deleteMutation.mutate();
            }}
            variant="destructive"
          >
            {deleteMutation.isPending ? (
              <Icon aria-hidden animation="spin" icon={Loading03Icon} />
            ) : (
              <Icon aria-hidden icon={Delete02Icon} />
            )}
            Remove
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

const ResetApiKeyButton = ({
  apiKey,
  onReset,
}: {
  apiKey: OrganizationApiKey;
  onReset: (key: OrganizationApiKey) => void;
}) => {
  const { reason } = getKeyResetOptions(apiKey);
  return (
    <IconButtonTooltip label={reason ?? "Reset key"}>
      <Button
        aria-label={
          reason === null ? "Reset key" : `Reset unavailable: ${reason}`
        }
        disabled={reason !== null}
        onClick={() => {
          onReset(apiKey);
        }}
        size="icon-sm"
        type="button"
        variant="destructive"
      >
        <Icon aria-hidden icon={Refresh01Icon} />
      </Button>
    </IconButtonTooltip>
  );
};

const ApiKeysListSection = ({
  apiKeys,
  canManageApiKeys,
  billingAccess,
  organizationId,
}: {
  apiKeys: OrganizationApiKey[];
  canManageApiKeys: boolean;
  billingAccess: "active" | "paused" | "unknown";
  organizationId: string;
}) => {
  const now = useExpiryClock(apiKeys);
  const [resetKey, setResetKey] = useState<OrganizationApiKey | null>(null);
  const currentKey = resetKey && apiKeys.find((key) => key.id === resetKey.id);
  return (
    <>
      {resetKey && canManageApiKeys && (
        <ResetApiKeyDialog
          apiKey={currentKey ?? resetKey}
          canReset={billingAccess === "active" && currentKey !== undefined}
          onClosed={() => {
            setResetKey(null);
          }}
          organizationId={organizationId}
        />
      )}
      {apiKeys.length === 0 ? (
        <p
          className={cn(
            "text-center text-body text-muted-fg",
            settingsSurfaceVariants({ variant: "padding" })
          )}
        >
          No API keys.
        </p>
      ) : (
        <SettingsRows>
          {apiKeys.map((apiKey) => (
            <SettingsRow
              action={
                canManageApiKeys ? (
                  <div className="flex items-center gap-1">
                    {billingAccess === "active" && (
                      <ResetApiKeyButton
                        apiKey={apiKey}
                        onReset={setResetKey}
                      />
                    )}
                    <DeleteApiKeyDialog
                      apiKey={apiKey}
                      organizationId={organizationId}
                    />
                  </div>
                ) : undefined
              }
              icon={<Icon aria-hidden icon={Key02Icon} />}
              key={apiKey.id}
              title={apiKey.name ?? "API key"}
            >
              <span className="font-mono">{formatApiKeyPreview(apiKey)}</span>
              {`. ${billingAccess === "paused" ? "Paused, subscription required" : formatApiKeyMeta(apiKey, now)}`}
            </SettingsRow>
          ))}
        </SettingsRows>
      )}
    </>
  );
};

export const ApiKeysView = ({
  billingAccessUnknown,
  billingPending,
  canManageApiKeys,
  canUseOrganizationApiKeys,
  organization,
}: {
  billingAccessUnknown: boolean;
  billingPending: boolean;
  canManageApiKeys: boolean;
  canUseOrganizationApiKeys: boolean;
  onBack: () => void;
  organization: FullOrganization;
}) => {
  const keys = useQuery(organizationApiKeysQueryOptions(organization.id));
  const apiKeysError = getBlockingQueryError(keys);
  const apiKeys = keys.data?.apiKeys ?? [];
  const manageApiKeysReason = getManageApiKeysReason({
    billingAccessUnknown,
    billingPending,
    canManageApiKeys,
    canUseOrganizationApiKeys,
  });

  let billingAccess: "active" | "paused" | "unknown" = "unknown";
  if (!billingPending && !billingAccessUnknown) {
    billingAccess = canUseOrganizationApiKeys ? "active" : "paused";
  }

  return (
    <div className={settingsSurfaceVariants({ variant: "page" })}>
      <SettingsPageHeader
        action={
          canManageApiKeys && !apiKeysError && keys.data ? (
            <CreateApiKeyDialog
              disabledReason={manageApiKeysReason}
              organizationId={organization.id}
            />
          ) : (
            <MutedActionButton
              icon={<Icon aria-hidden icon={Key02Icon} />}
              label="Create"
              reason={
                manageApiKeysReason ??
                (keys.isPending
                  ? "Loading API keys…"
                  : "Could not load API keys.")
              }
            />
          )
        }
        title="API keys"
      >
        {!apiKeysError &&
          keys.data &&
          formatCount(apiKeys.length, "Key", "Keys")}
      </SettingsPageHeader>

      {!billingPending &&
        !billingAccessUnknown &&
        !canUseOrganizationApiKeys &&
        apiKeys.length > 0 && (
          <BillingAccessNotice organizationId={organization.id} />
        )}
      {apiKeysError && (
        <SettingsErrorState
          message={apiKeysError.message ?? "Could not load API keys."}
          onRetry={() => {
            void keys.refetch();
          }}
        />
      )}
      {keys.isPending && <SettingsLoadingState label="Loading API keys" />}
      {!apiKeysError && keys.data && (
        <ApiKeysListSection
          billingAccess={billingAccess}
          apiKeys={apiKeys}
          canManageApiKeys={canManageApiKeys}
          organizationId={organization.id}
        />
      )}
    </div>
  );
};
