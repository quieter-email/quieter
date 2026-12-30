"use client";

import {
  Add01Icon,
  CheckmarkCircle02Icon,
  Copy01Icon,
  Delete02Icon,
  Key02Icon,
  Refresh01Icon,
} from "@hugeicons/core-free-icons";
import { appName } from "@quieter/app/env";
import {
  SettingsCard,
  SettingsErrorState,
  SettingsInsetRow,
  SettingsInsetRows,
  SettingsLoadingState,
  SettingsRow,
  SettingsSection,
} from "@quieter/app/features/settings/components/settings-layout";
import {
  describeActionError,
  reportActionError,
  toastError,
} from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import type { RouterOutputs } from "@quieter/orpc";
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
import { Pill } from "@quieter/ui/pill";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { Text } from "@quieter/ui/text";
import { TextField, TextFieldInput } from "@quieter/ui/text-field";
import { toast } from "@quieter/ui/toast";
import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { z } from "zod";

type EmailAppSettings = RouterOutputs["mail"]["getManagedImapSettings"];
type AppPassword = EmailAppSettings["credentials"][number];
type IssuedAppPassword = RouterOutputs["mail"]["createManagedImapCredential"];

type PasswordStep = { username: string } & (
  | { kind: "create" }
  | { credential: AppPassword; kind: "replace" }
  | (IssuedAppPassword & { kind: "reveal" })
);

type Confirmation =
  | { credential: AppPassword; kind: "revoke" }
  | { kind: "turn-off" };

type AppPasswordAccessState =
  | "read_only"
  | "read_only_can_create_full"
  | "read_only_role_limited"
  | "read_write";

const getAppPasswordAccessState = (
  scope: AppPassword["scope"],
  canWrite: boolean
): AppPasswordAccessState => {
  if (scope === "read_write") {
    return canWrite ? "read_write" : "read_only_role_limited";
  }
  return canWrite ? "read_only_can_create_full" : "read_only";
};

const getAppPasswordAccessNote = (
  accessState: AppPasswordAccessState,
  canConnect: boolean
) => {
  if (accessState === "read_only_can_create_full") {
    return canConnect
      ? "Create a new password to organize messages or edit drafts. Replacing keeps this one read-only."
      : "Created with read-only access. Replacing keeps this one read-only.";
  }
  if (accessState === "read_only_role_limited") {
    return "Limited to read-only by your current mailbox role.";
  }
  return null;
};

const dateFormatter = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

const formatAppPasswordMeta = ({ expiresAt, lastUsedAt }: AppPassword) => {
  const expiration = new Date(expiresAt);
  const expirationLabel = `${expiration.getTime() <= Date.now() ? "expired" : "expires"} ${dateFormatter.format(expiration)}`;
  return lastUsedAt === null
    ? `Never used, ${expirationLabel}`
    : `Last used ${dateFormatter.format(new Date(lastUsedAt))}, ${expirationLabel}`;
};

const copyValue = async (label: string, value: string) => {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(`${label} copied.`);
  } catch {
    toast.error("Could not copy to clipboard.");
  }
};

// Toasts render behind an open dialog's backdrop, so dialog failures show inline.
const getDialogError = (error: unknown, fallback: string) =>
  error === null ? null : describeActionError(error, { fallback }).message;

const DialogError = ({ message }: { message: string | null }) =>
  message === null ? null : (
    <Text as="p" role="alert" tone="destructive">
      {message}
    </Text>
  );

const ConnectionDetailRow = ({
  copyable = true,
  label,
  value,
}: {
  copyable?: boolean;
  label: string;
  value: string;
}) => (
  <SettingsInsetRow className="justify-between">
    <span className="shrink-0 text-body-sm text-muted-fg">{label}</span>
    {copyable ? (
      <Button
        aria-label={`Copy ${label.toLowerCase()} ${value}`}
        className="-mr-2 min-w-0 shrink"
        onClick={() => {
          void copyValue(label, value);
        }}
        size="xs"
        title={value}
        variant="ghost"
      >
        <code className="truncate font-mono text-caption text-fg">{value}</code>
        <Icon aria-hidden icon={Copy01Icon} tone="muted" />
      </Button>
    ) : (
      <span className="min-w-0 text-right text-caption/6 text-fg">{value}</span>
    )}
  </SettingsInsetRow>
);

const CreateAppPasswordForm = ({
  canSubmit,
  canWrite,
  errorMessage,
  isPending,
  onCreate,
}: {
  canSubmit: boolean;
  canWrite: boolean;
  errorMessage: string | null;
  isPending: boolean;
  onCreate: (label: string) => void;
}) => {
  const form = useForm({
    defaultValues: { label: "" },
    onSubmit: ({ value }) => {
      if (canSubmit && !isPending) {
        onCreate(value.label.trim());
      }
    },
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z.object({
        label: z
          .string()
          .trim()
          .min(1, "Name is required.")
          .max(64, "Name is too long."),
      }),
    },
  });

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogHeader>
        <DialogTitle>Create app password</DialogTitle>
        <DialogDescription>
          {canWrite
            ? "Name the app so you can recognize it later."
            : "Name the app so you can recognize it later. With your current mailbox role, this password will be read-only."}
        </DialogDescription>
      </DialogHeader>
      <DialogBody spacing="3">
        <form.Field name="label">
          {(field) => (
            <TextField>
              <FieldLabel>App name</FieldLabel>
              <TextFieldInput
                aria-invalid={field.state.meta.errors.length > 0}
                disabled={isPending}
                name={field.name}
                onBlur={() => {
                  field.handleBlur();
                }}
                onChange={(event) => {
                  field.handleChange(event.target.value);
                }}
                placeholder="Phone"
                value={field.state.value}
              />
              {field.state.meta.errors.map((error) => (
                <Text key={error?.message} role="alert" tone="destructive">
                  {error?.message}
                </Text>
              ))}
            </TextField>
          )}
        </form.Field>
        <DialogError message={errorMessage} />
      </DialogBody>
      <DialogFooter>
        <DialogCloseButton disabled={isPending}>Cancel</DialogCloseButton>
        <Button
          disabled={!canSubmit}
          pending={isPending}
          pendingLabel="Creating…"
          type="submit"
        >
          Create password
        </Button>
      </DialogFooter>
    </form>
  );
};

const RevealedAppPassword = ({
  credential,
  onClose,
  password,
  username,
}: {
  credential: AppPassword;
  onClose: () => void;
  password: string;
  username: string;
}) => {
  const [copyState, setCopyState] = useState<"copied" | "failed" | "idle">(
    "idle"
  );
  const copyPassword = async () => {
    try {
      await navigator.clipboard.writeText(password);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Password for {credential.label}</DialogTitle>
        <DialogDescription>
          This password is shown once. Enter it in your email app before
          closing.
        </DialogDescription>
      </DialogHeader>
      <DialogBody spacing="3">
        <SettingsInsetRow>
          <code className="min-w-0 flex-1 font-mono text-caption break-all select-text">
            {password}
          </code>
          <IconButtonTooltip label="Copy app password">
            <Button
              aria-label="Copy app password"
              onClick={() => {
                void copyPassword();
              }}
              size="icon-sm"
              variant="ghost"
            >
              <Icon
                aria-hidden
                icon={
                  copyState === "copied" ? CheckmarkCircle02Icon : Copy01Icon
                }
                tone={copyState === "copied" ? "success" : "muted"}
              />
            </Button>
          </IconButtonTooltip>
        </SettingsInsetRow>
        <output className="sr-only">
          {copyState === "copied" ? "App password copied." : ""}
        </output>
        <DialogError
          message={
            copyState === "failed"
              ? "Could not copy. Select the password and copy it yourself."
              : null
          }
        />
        <p className="text-body wrap-anywhere text-muted-fg">
          Use it with the username {username}.{" "}
          {credential.scope === "read_write"
            ? "It can read and organize mail."
            : "It has read-only access."}{" "}
          It expires {dateFormatter.format(new Date(credential.expiresAt))}.
        </p>
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>Done</Button>
      </DialogFooter>
    </>
  );
};

const AppPasswordDialogContent = ({
  canSubmit,
  canWrite,
  errorMessage,
  isCreating,
  isReplacing,
  onClose,
  onCreate,
  onReplace,
  step,
}: {
  canSubmit: boolean;
  canWrite: boolean;
  errorMessage: string | null;
  isCreating: boolean;
  isReplacing: boolean;
  onClose: () => void;
  onCreate: (label: string) => void;
  onReplace: (credentialId: string) => void;
  step: PasswordStep;
}) => {
  if (step.kind === "create") {
    return (
      <CreateAppPasswordForm
        canSubmit={canSubmit}
        canWrite={canWrite}
        errorMessage={errorMessage}
        isPending={isCreating}
        onCreate={onCreate}
      />
    );
  }

  if (step.kind === "replace") {
    const accessState = getAppPasswordAccessState(
      step.credential.scope,
      canWrite
    );
    return (
      <>
        <DialogHeader>
          <DialogTitle>Replace app password</DialogTitle>
          <DialogDescription>
            Get a new password for {step.credential.label}. The current one
            stops working right away.
          </DialogDescription>
        </DialogHeader>
        <DialogBody spacing="3">
          <p className="text-body text-muted-fg">
            The app can&apos;t check for mail until you enter the new password.
          </p>
          {accessState === "read_only_can_create_full" ? (
            <p className="text-body text-muted-fg">
              Replacing keeps this password read-only. Create a new password
              instead to organize messages or edit drafts.
            </p>
          ) : null}
          {accessState === "read_only_role_limited" ? (
            <p className="text-body text-muted-fg">
              Your current mailbox role is read-only, so the replacement stays
              read-only even if your role changes later.
            </p>
          ) : null}
          <DialogError message={errorMessage} />
        </DialogBody>
        <DialogFooter>
          <DialogCloseButton disabled={isReplacing}>Cancel</DialogCloseButton>
          <Button
            disabled={!canSubmit}
            onClick={() => {
              onReplace(step.credential.id);
            }}
            pending={isReplacing}
            pendingLabel="Replacing…"
            variant="destructive"
          >
            Replace password
          </Button>
        </DialogFooter>
      </>
    );
  }

  return (
    <RevealedAppPassword
      credential={step.credential}
      onClose={onClose}
      password={step.password}
      username={step.username}
    />
  );
};

const AppPasswordDialog = ({
  canSubmit,
  canWrite,
  invalidateSettings,
  mailboxId,
  onComplete,
  onIssued,
  onOpenChange,
  open,
  step,
}: {
  canSubmit: boolean;
  canWrite: boolean;
  invalidateSettings: () => Promise<void>;
  mailboxId: string;
  onComplete: () => void;
  onIssued: (issued: IssuedAppPassword) => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  step: PasswordStep | null;
}) => {
  // Both responses carry a secret, so neither stays in the mutation cache.
  const createMutation = useMutation({
    ...orpc.mail.createManagedImapCredential.mutationOptions(),
    gcTime: 0,
    onError: (error) => {
      reportActionError(error, { boundary: "mailbox-settings" });
    },
    onSettled: () => {
      void invalidateSettings();
    },
    onSuccess: onIssued,
  });
  const replaceMutation = useMutation({
    ...orpc.mail.rotateManagedImapCredential.mutationOptions(),
    gcTime: 0,
    onError: (error) => {
      reportActionError(error, { boundary: "mailbox-settings" });
    },
    onSettled: () => {
      void invalidateSettings();
    },
    onSuccess: onIssued,
  });
  const isPending = createMutation.isPending || replaceMutation.isPending;

  return (
    <Dialog
      onOpenChange={(nextOpen, details) => {
        // The password cannot be shown again, so only Done closes this step.
        if (!nextOpen && (isPending || step?.kind === "reveal")) {
          details.cancel();
          return;
        }
        onOpenChange(nextOpen);
      }}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) {
          onComplete();
          createMutation.reset();
          replaceMutation.reset();
        }
      }}
      open={open}
    >
      <DialogContent className="w-[min(92vw,34rem)]">
        {step === null ? null : (
          <AppPasswordDialogContent
            canSubmit={canSubmit}
            canWrite={canWrite}
            errorMessage={
              getDialogError(
                createMutation.error,
                "Could not create app password. Please try again."
              ) ??
              getDialogError(
                replaceMutation.error,
                "Could not replace app password. Please try again."
              ) ??
              (canSubmit ? null : "Email apps are currently unavailable.")
            }
            isCreating={createMutation.isPending}
            isReplacing={replaceMutation.isPending}
            onClose={() => {
              onOpenChange(false);
            }}
            onCreate={(label) => {
              createMutation.mutate({ label, mailboxId });
            }}
            onReplace={(credentialId) => {
              replaceMutation.mutate({ credentialId, mailboxId });
            }}
            step={step}
          />
        )}
      </DialogContent>
    </Dialog>
  );
};

const EmailAppsConfirmation = ({
  canSubmit,
  confirmation,
  errorMessage,
  isPending,
  onConfirm,
  onOpenChange,
  open,
}: {
  canSubmit: boolean;
  confirmation: Confirmation | null;
  errorMessage: string | null;
  isPending: boolean;
  onConfirm: (confirmation: Confirmation) => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) => (
  <AlertDialog
    onOpenChange={(nextOpen, details) => {
      if (!nextOpen && isPending) {
        details.cancel();
        return;
      }
      onOpenChange(nextOpen);
    }}
    open={open}
  >
    <AlertDialogContent>
      {confirmation === null ? null : (
        <>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmation.kind === "turn-off"
                ? "Turn off email apps?"
                : "Revoke app password?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmation.kind === "turn-off"
                ? "Every connected app loses access, and everyone’s app passwords for this mailbox are revoked."
                : `${confirmation.credential.label} loses access to this mailbox right away.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogBody spacing="3">
            <p className="text-body text-muted-fg">
              {confirmation.kind === "turn-off"
                ? "If you turn this on again, everyone needs new passwords. Mail already downloaded stays on their devices."
                : "To reconnect it, create a new password. Mail already downloaded stays on the device."}
            </p>
            <DialogError message={errorMessage} />
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCloseButton disabled={isPending}>
              Cancel
            </AlertDialogCloseButton>
            <Button
              disabled={!canSubmit}
              onClick={() => {
                onConfirm(confirmation);
              }}
              pending={isPending}
              pendingLabel={
                confirmation.kind === "turn-off" ? "Turning off…" : "Revoking…"
              }
              variant="destructive"
            >
              {confirmation.kind === "turn-off"
                ? "Turn off"
                : "Revoke password"}
            </Button>
          </AlertDialogFooter>
        </>
      )}
    </AlertDialogContent>
  </AlertDialog>
);

const getAccessDescription = ({
  available,
  canManage,
  enabled,
}: EmailAppSettings) => {
  if (!available) {
    return enabled
      ? "Email apps can’t connect right now. App passwords are kept for when they can."
      : "Not available for this mailbox.";
  }
  if (enabled) {
    return "Anyone with access to this mailbox can connect their own apps.";
  }
  return canManage
    ? "Let people with access to this mailbox connect their own apps."
    : "A mailbox manager can turn this on.";
};

const EmailAppsAccessCard = ({
  isPending,
  onEnabledChange,
  settings,
}: {
  isPending: boolean;
  onEnabledChange: (enabled: boolean) => void;
  settings: EmailAppSettings;
}) => {
  const { available, canManage, enabled, endpoint, username } = settings;
  const isPaused = enabled && !available;

  return (
    <SettingsCard>
      <SettingsRow
        action={
          <div className="flex items-center gap-3">
            {isPaused ? <Pill tone="orange">Paused</Pill> : null}
            {canManage ? (
              <Switch
                aria-label="Allow email apps"
                checked={enabled}
                disabled={!available && !enabled}
                onCheckedChange={onEnabledChange}
                pending={isPending}
                size="sm"
              >
                <SwitchThumb />
              </Switch>
            ) : null}
            {canManage || isPaused ? null : (
              <Pill tone={enabled ? "success" : "neutral"}>
                {enabled ? "On" : "Off"}
              </Pill>
            )}
          </div>
        }
        title="Allow email apps"
      >
        {getAccessDescription(settings)}
      </SettingsRow>
      {enabled && available && endpoint !== null ? (
        <SettingsInsetRows className="mb-2.5" density="compact">
          <ConnectionDetailRow
            label="Incoming server (IMAP)"
            value={endpoint.host}
          />
          <ConnectionDetailRow label="Port" value={String(endpoint.port)} />
          <ConnectionDetailRow
            copyable={false}
            label="Security"
            value="SSL/TLS"
          />
          <ConnectionDetailRow label="Username" value={username} />
          <ConnectionDetailRow
            copyable={false}
            label="Password"
            value="One of your app passwords"
          />
          <ConnectionDetailRow
            copyable={false}
            label="Outgoing mail"
            value="Skip if your email app allows it"
          />
        </SettingsInsetRows>
      ) : null}
    </SettingsCard>
  );
};

const AppPasswordsCard = ({
  canConnect,
  canWrite,
  credentials,
  disabled,
  onCreate,
  onReplace,
  onRevoke,
}: {
  canConnect: boolean;
  canWrite: boolean;
  credentials: AppPassword[];
  disabled: boolean;
  onCreate: () => void;
  onReplace: (credential: AppPassword) => void;
  onRevoke: (credential: AppPassword) => void;
}) => {
  let description = "Only you can see yours.";
  if (canConnect) {
    description = canWrite
      ? "Create one for each email app. Only you can see yours."
      : "New passwords are read-only with your current mailbox role. Only you can see yours.";
  }

  return (
    <SettingsCard>
      <SettingsRow
        action={
          canConnect ? (
            <Button onClick={onCreate} size="sm">
              <Icon aria-hidden icon={Add01Icon} />
              Create
            </Button>
          ) : undefined
        }
        title="Your app passwords"
      >
        {description}
      </SettingsRow>
      {credentials.map((credential) => {
        const accessState = getAppPasswordAccessState(
          credential.scope,
          canWrite
        );
        const accessNote = getAppPasswordAccessNote(accessState, canConnect);
        return (
          <SettingsRow
            action={
              <div className="flex items-center gap-1">
                {canConnect ? (
                  <IconButtonTooltip label="Replace password">
                    <Button
                      aria-label={`Replace password for ${credential.label}`}
                      onClick={() => {
                        onReplace(credential);
                      }}
                      size="icon-sm"
                      variant="destructive"
                    >
                      <Icon aria-hidden icon={Refresh01Icon} />
                    </Button>
                  </IconButtonTooltip>
                ) : null}
                <IconButtonTooltip label="Revoke password">
                  <Button
                    aria-label={`Revoke password for ${credential.label}`}
                    disabled={disabled}
                    onClick={() => {
                      onRevoke(credential);
                    }}
                    size="icon-sm"
                    variant="destructive"
                  >
                    <Icon aria-hidden icon={Delete02Icon} />
                  </Button>
                </IconButtonTooltip>
              </div>
            }
            icon={<Icon aria-hidden icon={Key02Icon} />}
            key={credential.id}
            title={credential.label}
          >
            <div className="mt-1 space-y-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Pill
                  size="xs"
                  tone={
                    accessState === "read_only_can_create_full"
                      ? "orange"
                      : "neutral"
                  }
                >
                  {accessState === "read_write"
                    ? "Read and organize"
                    : "Read-only"}
                </Pill>
                <span>{formatAppPasswordMeta(credential)}</span>
              </div>
              {accessNote === null ? null : <p>{accessNote}</p>}
            </div>
          </SettingsRow>
        );
      })}
    </SettingsCard>
  );
};

export const MailboxEmailAppsSettings = ({
  isManager,
  mailboxId,
}: {
  isManager: boolean;
  mailboxId: string;
}) => {
  const queryClient = useQueryClient();
  const settingsQuery = useQuery({
    ...orpc.mail.getManagedImapSettings.queryOptions({ input: { mailboxId } }),
    refetchOnMount: "always",
  });
  const settings = settingsQuery.data;
  // Keep the one-time reveal mounted independently of the settings query.
  const [passwordStep, setPasswordStep] = useState<PasswordStep | null>(null);
  const [isPasswordOpen, setIsPasswordOpen] = useState(false);
  const [dialogAttempt, setDialogAttempt] = useState(0);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [isConfirmationOpen, setIsConfirmationOpen] = useState(false);
  const invalidateSettings = async () => {
    await queryClient.invalidateQueries({
      queryKey: orpc.mail.getManagedImapSettings.queryKey({
        input: { mailboxId },
      }),
    });
  };
  const enabledMutation = useMutation({
    ...orpc.mail.setManagedImapEnabled.mutationOptions(),
    onError: (error, { enabled }) => {
      if (enabled) {
        toastError(error, {
          boundary: "mailbox-settings",
          fallback: "Could not turn on email apps. Please try again.",
        });
        return;
      }
      reportActionError(error, { boundary: "mailbox-settings" });
    },
    onSettled: invalidateSettings,
    onSuccess: () => {
      setIsConfirmationOpen(false);
    },
  });
  const revokeMutation = useMutation({
    ...orpc.mail.revokeManagedImapCredential.mutationOptions(),
    onError: (error) => {
      reportActionError(error, { boundary: "mailbox-settings" });
    },
    onSettled: invalidateSettings,
    onSuccess: () => {
      setIsConfirmationOpen(false);
      toast.success("App password revoked.");
    },
  });
  const policyUnavailable = settings === undefined || settingsQuery.isError;
  const canManage = !policyUnavailable && isManager && settings.canManage;
  const canWrite = settings?.canWrite ?? false;
  const canConnect =
    !policyUnavailable && settings.enabled && settings.available;
  const canSubmitPassword =
    canConnect &&
    (passwordStep?.kind !== "replace" ||
      settings.credentials.some(
        (credential) => credential.id === passwordStep.credential.id
      ));
  const canConfirm =
    !policyUnavailable &&
    (confirmation?.kind === "turn-off"
      ? canManage && settings.enabled
      : settings.credentials.some(
          (credential) => credential.id === confirmation?.credential.id
        ));
  const openPasswordDialog = (step: PasswordStep) => {
    setDialogAttempt((previous) => previous + 1);
    setPasswordStep(step);
    setIsPasswordOpen(true);
  };
  const openConfirmation = (next: Confirmation) => {
    enabledMutation.reset();
    revokeMutation.reset();
    setConfirmation(next);
    setIsConfirmationOpen(true);
  };

  return (
    <SettingsSection
      anchor="email-apps"
      description={`Read this mailbox in another email app. Your mailbox role controls whether you can organize messages or edit drafts. Sending stays in ${appName}.`}
      title="Email apps"
    >
      {settingsQuery.isError ? (
        <SettingsErrorState
          message={
            settings === undefined
              ? "Could not load email app settings."
              : "Could not refresh email app settings."
          }
          onRetry={() => {
            void settingsQuery.refetch();
          }}
        />
      ) : null}
      {settings === undefined && !settingsQuery.isError ? (
        <SettingsCard>
          <SettingsLoadingState label="Loading email app settings" />
        </SettingsCard>
      ) : null}
      {settings !== undefined && (
        <>
          <EmailAppsAccessCard
            isPending={enabledMutation.isPending}
            onEnabledChange={(enabled) => {
              if (enabled) {
                enabledMutation.mutate({ enabled, mailboxId });
                return;
              }
              openConfirmation({ kind: "turn-off" });
            }}
            settings={{
              ...settings,
              available: !policyUnavailable && settings.available,
              canManage,
            }}
          />
          {canConnect || settings.credentials.length > 0 ? (
            <AppPasswordsCard
              canConnect={canConnect}
              canWrite={canWrite}
              credentials={settings.credentials}
              disabled={policyUnavailable}
              onCreate={() => {
                openPasswordDialog({
                  kind: "create",
                  username: settings.username,
                });
              }}
              onReplace={(credential) => {
                openPasswordDialog({
                  credential,
                  kind: "replace",
                  username: settings.username,
                });
              }}
              onRevoke={(credential) => {
                openConfirmation({ credential, kind: "revoke" });
              }}
            />
          ) : null}
        </>
      )}
      <AppPasswordDialog
        canSubmit={canSubmitPassword}
        canWrite={canWrite}
        invalidateSettings={invalidateSettings}
        key={dialogAttempt}
        mailboxId={mailboxId}
        onComplete={() => {
          setPasswordStep(null);
        }}
        onIssued={(issued) => {
          setPasswordStep((previous) =>
            previous === null
              ? null
              : { ...issued, kind: "reveal", username: previous.username }
          );
        }}
        onOpenChange={setIsPasswordOpen}
        open={isPasswordOpen}
        step={passwordStep}
      />
      <EmailAppsConfirmation
        canSubmit={canConfirm}
        confirmation={confirmation}
        errorMessage={
          getDialogError(
            enabledMutation.error,
            "Could not turn off email apps. Please try again."
          ) ??
          getDialogError(
            revokeMutation.error,
            "Could not revoke app password. Please try again."
          ) ??
          (canConfirm ? null : "This action is currently unavailable.")
        }
        isPending={enabledMutation.isPending || revokeMutation.isPending}
        onConfirm={(confirmed) => {
          if (confirmed.kind === "turn-off") {
            enabledMutation.mutate({ enabled: false, mailboxId });
            return;
          }
          revokeMutation.mutate({
            credentialId: confirmed.credential.id,
            mailboxId,
          });
        }}
        onOpenChange={setIsConfirmationOpen}
        open={isConfirmationOpen}
      />
    </SettingsSection>
  );
};
