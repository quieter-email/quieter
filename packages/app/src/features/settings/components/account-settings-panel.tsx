"use client";

import type { Passkey as AuthPasskey } from "@better-auth/passkey";
import {
  Delete02Icon,
  Edit01Icon,
  Key02Icon,
  Logout03Icon,
} from "@hugeicons/core-free-icons";
import { mailFeatures, privacyUrl } from "@quieter/app/env";
import { setDemoModeEnabled } from "@quieter/app/features/settings/domain/demo-mode-setting";
import { setManagedDemoModeEnabled } from "@quieter/app/features/settings/domain/managed-demo-mode-setting";
import {
  authClient,
  captureBrowserSessionCleanup,
  deviceCleanupNotice,
  signOutSession,
} from "@quieter/app/lib/auth";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc, rpc } from "@quieter/app/lib/orpc";
import {
  clearPreviewPersonaCookie,
  setPreviewPersona,
} from "@quieter/app/lib/preview-personas";
import { appRuntime, openExternalUrl } from "@quieter/app/runtime";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import {
  Dialog,
  DialogBody,
  DialogCloseButton,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@quieter/ui/dialog";
import { Icon } from "@quieter/ui/icon";
import { SpinnerIcon } from "@quieter/ui/spinner-icon";
import { Text } from "@quieter/ui/text";
import { TextField, TextFieldInput } from "@quieter/ui/text-field";
import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useContext, useState, useSyncExternalStore } from "react";
import { z } from "zod";

import { AuthorizedSessionContext } from "../../../components/authorized-session-context";
import { PublicSiteLink } from "../../../components/public-site-link";
import { ConnectedAppsSettings } from "./connected-apps-settings";
import { PictureSettingsRow } from "./picture-settings-row";
import {
  SettingsCard,
  SettingsFieldRow,
  SettingsSection,
  settingsSurfaceVariants,
} from "./settings-layout";

const getMutationErrorMessage = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

type SettingsUser = {
  email: string;
  name: string;
};

type AccountSettingsPanelProps = {
  initialUser: SettingsUser;
};

const passkeyDateFormatter = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
});

const formatPasskeyDate = (value: AuthPasskey["createdAt"]) => {
  if (value === undefined || value === null) {
    return "Recently added";
  }

  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "Recently added";
  }

  return passkeyDateFormatter.format(date);
};

const getPasskeyLabel = (passkey: AuthPasskey) => {
  const trimmedName = passkey.name?.trim() ?? "";
  return trimmedName === "" ? passkey.deviceType : trimmedName;
};

const renderPasskeyList = (
  isPasskeysPending: boolean,
  passkeys: AuthPasskey[],
  removingPasskeyId: string | null,
  onRemovePasskey: (passkeyId: string) => void
) => {
  if (isPasskeysPending) {
    return (
      <p
        className={cn(
          settingsSurfaceVariants({ variant: "padding" }),
          settingsSurfaceVariants({ variant: "value" })
        )}
      >
        Loading passkeys…
      </p>
    );
  }

  if (passkeys.length === 0) {
    return (
      <p
        className={cn(
          settingsSurfaceVariants({ variant: "padding" }),
          settingsSurfaceVariants({ variant: "value" })
        )}
      >
        No passkeys.
      </p>
    );
  }

  return passkeys.map((passkey) => (
    <SettingsFieldRow
      key={passkey.id}
      label={getPasskeyLabel(passkey)}
      value={formatPasskeyDate(passkey.createdAt)}
      action={
        <Button
          disabled={removingPasskeyId === passkey.id}
          onClick={() => {
            onRemovePasskey(passkey.id);
          }}
          size="sm"
          variant="destructive"
        >
          {removingPasskeyId === passkey.id ? (
            <SpinnerIcon />
          ) : (
            <Icon aria-hidden icon={Delete02Icon} />
          )}
          Remove
        </Button>
      }
    />
  ));
};

const AccountNameSettings = ({
  currentName,
  handleSessionRefresh,
}: {
  currentName: string;
  handleSessionRefresh: () => Promise<unknown>;
}) => {
  const [submitError, setSubmitError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const updateUserMutation = useMutation({
    mutationFn: async (input: { name: string }) => {
      const response: unknown = await authClient.$fetch("/update-user", {
        body: input,
        method: "POST",
        throw: false,
      });
      if (
        typeof response === "object" &&
        response !== null &&
        "error" in response &&
        response.error !== null &&
        response.error !== undefined
      ) {
        const authError = response.error;
        const message =
          typeof authError === "object" &&
          authError !== null &&
          "message" in authError &&
          typeof authError.message === "string"
            ? authError.message
            : "Could not update name.";
        throw new Error(message);
      }
      return response;
    },
    mutationKey: ["auth", "update-user"],
    onSuccess: async () => {
      await handleSessionRefresh();
      await queryClient.invalidateQueries();
    },
  });
  const form = useForm({
    defaultValues: {
      name: currentName,
    },
    onSubmit: async ({ value }) => {
      setSubmitError(null);

      try {
        await updateUserMutation.mutateAsync({ name: value.name.trim() });
        setSubmitError(null);
        form.reset({ name: value.name.trim() });
      } catch (mutationError) {
        setSubmitError(
          getMutationErrorMessage(mutationError, "Could not update name.")
        );
      }
    },
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z.object({
        name: z.string().trim().min(1, "Name cannot be empty."),
      }),
    },
  });

  return (
    <div className="w-full min-w-0 @md:w-72">
      <form
        className={settingsSurfaceVariants({ variant: "form" })}
        action={async () => {
          await form.handleSubmit();
        }}
      >
        <div className="space-y-3">
          <form.Field name="name">
            {(field) => (
              <TextField>
                <TextFieldInput
                  aria-label="Name"
                  aria-invalid={field.state.meta.errors.length > 0}
                  name={field.name}
                  onBlur={() => {
                    field.handleBlur();
                  }}
                  onChange={(event) => {
                    setSubmitError(null);
                    field.handleChange(event.target.value);
                  }}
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

          {submitError === null ? null : (
            <Text tone="destructive">{submitError}</Text>
          )}
        </div>

        <div>
          <Button
            aria-label="Save name"
            disabled={updateUserMutation.isPending}
            type="submit"
          >
            {updateUserMutation.isPending ? (
              <SpinnerIcon />
            ) : (
              <Icon aria-hidden icon={Edit01Icon} />
            )}
            Save
          </Button>
        </div>
      </form>
    </div>
  );
};

const AccountEmailSettings = ({ currentEmail }: { currentEmail: string }) => {
  const [submitError, setSubmitError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const changeEmailMutation = useMutation({
    mutationFn: async (input: { callbackURL: string; newEmail: string }) => {
      const response = await authClient.changeEmail(input);
      if (response.error) {
        throw new Error(
          response.error.message ?? "Could not start email change."
        );
      }
      return response;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries();
    },
  });
  const form = useForm({
    defaultValues: {
      email: currentEmail,
    },
    onSubmit: async ({ value }) => {
      setSubmitError(null);

      try {
        await changeEmailMutation.mutateAsync({
          callbackURL: "/settings?tab=account",
          newEmail: value.email.trim().toLowerCase(),
        });
      } catch (mutationError) {
        setSubmitError(
          getMutationErrorMessage(
            mutationError,
            "Could not start email change."
          )
        );
      }
    },
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z.object({
        email: z
          .string()
          .trim()
          .min(1, "Email is required.")
          .refine(
            (value) => z.email().safeParse(value).success,
            "Enter a valid email."
          )
          .refine(
            (value) =>
              new RegExp(
                `^(?!${currentEmail.trim().replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&")}$).+$`,
                "iu"
              ).test(value),
            "Enter a different email."
          ),
      }),
    },
  });

  return (
    <div className="w-full min-w-0 @md:w-72">
      <form
        className={settingsSurfaceVariants({ variant: "form" })}
        action={async () => {
          await form.handleSubmit();
        }}
      >
        <div className="space-y-3">
          <form.Field name="email">
            {(field) => (
              <TextField>
                <TextFieldInput
                  aria-label="Email"
                  aria-invalid={field.state.meta.errors.length > 0}
                  autoCapitalize="none"
                  autoCorrect="off"
                  name={field.name}
                  onBlur={() => {
                    field.handleBlur();
                  }}
                  onChange={(event) => {
                    setSubmitError(null);
                    field.handleChange(event.target.value);
                  }}
                  type="email"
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

          {submitError === null ? null : (
            <Text tone="destructive">{submitError}</Text>
          )}
        </div>

        <div>
          <Button
            aria-label="Change email"
            disabled={changeEmailMutation.isPending}
            type="submit"
          >
            {changeEmailMutation.isPending ? (
              <SpinnerIcon />
            ) : (
              <Icon aria-hidden icon={Edit01Icon} />
            )}
            Save
          </Button>
        </div>
      </form>
      {changeEmailMutation.isSuccess && (
        <output className="mt-2 block text-caption text-muted-fg">
          If the new address can be used, a confirmation email will arrive
          there. Check spam, then submit the address again or try a different
          address if nothing arrives.
        </output>
      )}
    </div>
  );
};

const subscribeToPasskeySupport = () => () => {
  // Browser support stays fixed during this page's lifetime.
};

const PasskeySettings = () => {
  const passkeys = authClient.useListPasskeys();
  const [removingPasskeyId, setRemovingPasskeyId] = useState<string | null>(
    null
  );
  const [submitError, setSubmitError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const addPasskeyMutation = useMutation({
    mutationFn: async (name: string) => {
      const trimmedName = name.trim();
      const response = await authClient.passkey.addPasskey({
        name: trimmedName === "" ? undefined : trimmedName,
      });
      if (
        typeof response === "object" &&
        response !== null &&
        "error" in response &&
        response.error !== null &&
        response.error !== undefined
      ) {
        const authError = response.error;
        const message =
          typeof authError === "object" &&
          authError !== null &&
          "message" in authError &&
          typeof authError.message === "string"
            ? authError.message
            : "Could not create a passkey.";
        throw new Error(message);
      }
      return response;
    },
    mutationKey: ["auth", "passkeys", "add"],
    onSuccess: async () => {
      await queryClient.invalidateQueries();
    },
  });
  const deletePasskeyMutation = useMutation({
    mutationFn: async (input: { id: string }) => {
      const response = await authClient.$fetch("/passkey/delete-passkey", {
        body: input,
        method: "POST",
        throw: false,
      });

      if (
        typeof response === "object" &&
        response !== null &&
        "error" in response &&
        response.error !== null &&
        response.error !== undefined
      ) {
        const errorMessage =
          typeof response.error === "object" &&
          response.error !== null &&
          "message" in response.error &&
          typeof response.error.message === "string"
            ? response.error.message
            : "Could not remove the passkey.";
        throw new Error(errorMessage);
      }
      return response;
    },
    mutationKey: ["auth", "passkeys", "delete"],
    onSuccess: async () => {
      await queryClient.invalidateQueries();
    },
  });

  const supportsPasskeys = useSyncExternalStore(
    subscribeToPasskeySupport,
    () => window.isSecureContext && window.PublicKeyCredential !== undefined,
    () => true
  );
  const form = useForm({
    defaultValues: {
      label: "",
    },
    onSubmit: async ({ value }) => {
      setSubmitError(null);

      if (!supportsPasskeys) {
        setSubmitError("Passkeys are not supported in this browser.");
        return;
      }

      try {
        await addPasskeyMutation.mutateAsync(value.label);
        form.reset({ label: "" });
      } catch (mutationError) {
        setSubmitError(
          getMutationErrorMessage(mutationError, "Could not create a passkey.")
        );
      }
    },
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z.object({
        label: z.string(),
      }),
    },
  });

  const handlePasskeyDelete = async (passkeyId: string) => {
    setSubmitError(null);
    try {
      setRemovingPasskeyId(passkeyId);
      await deletePasskeyMutation.mutateAsync({ id: passkeyId });
      setRemovingPasskeyId(null);
    } catch (mutationError) {
      setSubmitError(
        getMutationErrorMessage(mutationError, "Could not remove the passkey.")
      );
      setRemovingPasskeyId(null);
    }
  };

  const handleRemovePasskeyClick = (passkeyId: string) => {
    void handlePasskeyDelete(passkeyId);
  };

  return (
    <>
      <SettingsFieldRow
        label="Passkeys"
        value={
          supportsPasskeys ? null : "Passkeys are unavailable in this browser."
        }
        action={
          <div className="w-full min-w-0 @md:w-72">
            <form
              className={settingsSurfaceVariants({ variant: "form" })}
              action={async () => {
                await form.handleSubmit();
              }}
            >
              <form.Field name="label">
                {(field) => (
                  <TextField>
                    <TextFieldInput
                      aria-label="Passkey label"
                      name={field.name}
                      onBlur={() => {
                        field.handleBlur();
                      }}
                      onChange={(event) => {
                        setSubmitError(null);
                        field.handleChange(event.target.value);
                      }}
                      placeholder="Passkey label"
                      value={field.state.value}
                    />
                  </TextField>
                )}
              </form.Field>

              <Button
                disabled={addPasskeyMutation.isPending || !supportsPasskeys}
                type="submit"
              >
                {addPasskeyMutation.isPending ? (
                  <SpinnerIcon />
                ) : (
                  <Icon aria-hidden icon={Key02Icon} />
                )}
                Add passkey
              </Button>
            </form>
          </div>
        }
      />
      {submitError === null ? null : (
        <div className={settingsSurfaceVariants({ variant: "padding" })}>
          <Text tone="destructive">{submitError}</Text>
        </div>
      )}
      {passkeys.error ? (
        <SettingsFieldRow
          action={
            <Button
              onClick={() => {
                void passkeys.refetch();
              }}
              size="sm"
              type="button"
              variant="outline"
            >
              Try again
            </Button>
          }
          label="Saved passkeys"
          value={<Text role="alert">Could not load passkeys.</Text>}
        />
      ) : (
        renderPasskeyList(
          passkeys.isPending,
          passkeys.data ?? [],
          removingPasskeyId,
          handleRemovePasskeyClick
        )
      )}
    </>
  );
};

const creditFormatter = new Intl.NumberFormat("en-US", {
  currency: "USD",
  style: "currency",
});

const DeleteAccountDialog = () => {
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [requiresSignIn, setRequiresSignIn] = useState(false);
  const [confirmationSessionId, setConfirmationSessionId] = useState<
    string | null
  >(null);
  const preflight = useQuery({
    ...orpc.billing.deletionPreflight.queryOptions({ input: {} }),
    enabled: confirmationSessionId !== null,
    queryFn: async () => await rpc.billing.deletionPreflight({}),
    staleTime: 0,
  });
  const readyToDelete =
    preflight.isSuccess &&
    !preflight.isFetching &&
    preflight.data.blocker === null;

  const navigate = useNavigate();
  const session = useContext(AuthorizedSessionContext);
  // oxlint-disable-next-line react-doctor/query-mutation-missing-invalidation -- Sign-out clears the captured session before navigation.
  const reauthenticate = useMutation({
    mutationFn: signOutSession,
    onError: (error) => {
      toastError(error, { boundary: "account-deletion-sign-in" });
    },
    onSuccess: async (deviceCleanup) => {
      const search = new URLSearchParams({ returnTo: "/settings?tab=account" });
      if (deviceCleanup === "unavailable") {
        search.set("deviceCleanup", deviceCleanup);
      }
      await navigate({ href: `/auth?${search}` });
    },
  });
  // oxlint-disable-next-line react-doctor/query-mutation-missing-invalidation -- Account deletion clears only the captured session's queries.
  const deleteAccountMutation = useMutation({
    mutationFn: async (sessionId: string) => {
      const cleanup = captureBrowserSessionCleanup(sessionId);
      const desktop = appRuntime.platform === "desktop";
      if (desktop && !(await cleanup.isDurableAuthorityCurrent())) {
        throw new Error("Your session is still loading. Please try again.");
      }
      const response = await authClient.deleteUser(
        {
          callbackURL: "/home",
        },
        { headers: { "x-quieter-expected-session": sessionId } }
      );
      if (response.error) {
        throw new Error(
          response.error.message ?? "Could not delete the account.",
          { cause: response.error }
        );
      }
      return await cleanup.finish();
    },
    mutationKey: ["auth", "delete-user"],
    onSuccess: async (deviceCleanup) => {
      if (
        deviceCleanup === "unavailable" &&
        appRuntime.platform === "desktop"
      ) {
        toastError(new Error(deviceCleanupNotice), {
          fallback: deviceCleanupNotice,
          report: false,
        });
      }
      await navigate({
        href:
          deviceCleanup === "unavailable" && appRuntime.platform !== "desktop"
            ? "/auth?deviceCleanup=unavailable"
            : "/home",
        reloadDocument: appRuntime.platform !== "desktop",
      });
    },
  });
  const form = useForm({
    defaultValues: {
      confirmation: "",
    },
    onSubmit: async () => {
      if (!readyToDelete) {
        return;
      }

      setSubmitError(null);
      if (confirmationSessionId === null) {
        return;
      }
      try {
        await deleteAccountMutation.mutateAsync(confirmationSessionId);
      } catch (mutationError) {
        const cause =
          mutationError instanceof Error ? mutationError.cause : null;
        if (
          cause !== null &&
          typeof cause === "object" &&
          "code" in cause &&
          cause.code === "SESSION_EXPIRED"
        ) {
          setRequiresSignIn(true);
          setSubmitError(
            "Sign in again, then return here to confirm deletion."
          );
          return;
        }
        setSubmitError(
          getMutationErrorMessage(
            mutationError,
            "Could not delete the account."
          )
        );
      }
    },
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z.object({
        confirmation: z
          .string()
          .trim()
          .toLowerCase()
          .regex(/^delete my account$/u, 'Type "delete my account".'),
      }),
    },
  });
  const resetDialog = () => {
    setSubmitError(null);
    setRequiresSignIn(false);
    form.reset({ confirmation: "" });
  };

  return (
    <>
      <Button
        disabled={session.kind !== "authorized"}
        onClick={() => {
          if (session.kind !== "authorized") {
            return;
          }
          resetDialog();
          setConfirmationSessionId(session.sessionId);
        }}
        size="sm"
        variant="destructive"
      >
        <Icon aria-hidden icon={Delete02Icon} />
        Delete account
      </Button>

      <Dialog
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setConfirmationSessionId(null);
            resetDialog();
          }
        }}
        open={confirmationSessionId !== null}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete account</DialogTitle>
          </DialogHeader>

          <form
            action={async () => {
              await form.handleSubmit();
            }}
          >
            <DialogBody spacing="3">
              <Text tone="muted">
                Deleting your account permanently removes its data. Billing and
                paid services for the teams you fund stop when deletion begins.
              </Text>
              {privacyUrl && (
                <Text tone="muted">
                  To request a copy of your data before deleting your account,
                  see our{" "}
                  <PublicSiteLink
                    className="rounded-sm underline underline-offset-2 hover:text-fg focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden"
                    href="/privacy"
                    target="_blank"
                  >
                    Privacy Policy
                  </PublicSiteLink>
                  .
                </Text>
              )}
              {preflight.isFetching && (
                <Text tone="muted">Checking whether deletion can proceed…</Text>
              )}
              {preflight.data?.blocker && (
                <Text tone="destructive">{preflight.data.blocker}</Text>
              )}
              {readyToDelete && preflight.data.endsPlan && (
                <Text tone="muted">
                  Your plan is canceled right away. The rest of the period you
                  paid for is lost.
                </Text>
              )}
              {readyToDelete && preflight.data.unusedCreditCents > 0 && (
                <Text tone="destructive">
                  {`You still have ${creditFormatter.format(preflight.data.unusedCreditCents / 100)} of added credits. They are deleted with your account and cannot be refunded afterwards.`}
                </Text>
              )}
              {(preflight.isError || preflight.data?.blocker) && (
                <Button
                  onClick={() => {
                    void preflight.refetch();
                  }}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Check again
                </Button>
              )}
              <p className="text-body text-muted-fg">
                Type{" "}
                <span className="font-medium text-fg">delete my account</span>
              </p>

              <form.Field name="confirmation">
                {(field) => (
                  <TextField>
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
                      placeholder="delete my account"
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

              {submitError === null ? null : (
                <Text tone="destructive">{submitError}</Text>
              )}
            </DialogBody>

            <DialogFooter>
              <DialogCloseButton disabled={deleteAccountMutation.isPending}>
                Cancel
              </DialogCloseButton>
              {requiresSignIn ? (
                <Button
                  onClick={() => {
                    if (confirmationSessionId !== null) {
                      reauthenticate.mutate(confirmationSessionId);
                    }
                  }}
                  pending={reauthenticate.isPending}
                  pendingLabel="Signing out…"
                  type="button"
                >
                  Sign in again
                </Button>
              ) : (
                <Button
                  disabled={deleteAccountMutation.isPending || !readyToDelete}
                  type="submit"
                  variant="destructive"
                >
                  {deleteAccountMutation.isPending ? (
                    <SpinnerIcon />
                  ) : (
                    <Icon aria-hidden icon={Delete02Icon} />
                  )}
                  Delete
                </Button>
              )}
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
};

const handleManagePasskeys = async () => {
  try {
    await openExternalUrl("/settings?tab=account");
  } catch (error) {
    toastError(error, { boundary: "account-passkeys" });
  }
};

export const AccountSettingsPanel = ({
  initialUser,
}: AccountSettingsPanelProps) => {
  const [sessionError, setSessionError] = useState<string | null>(null);
  const navigate = useNavigate();
  const session = useContext(AuthorizedSessionContext);
  const sessionState = authClient.useSession();
  const sessionUser = sessionState.data?.user;
  const user = {
    email: sessionUser?.email ?? initialUser.email,
    name: sessionUser?.name ?? initialUser.name,
  };
  // oxlint-disable-next-line react-doctor/query-mutation-missing-invalidation -- Sign-out clears only the captured session's queries.
  const signOutMutation = useMutation({
    mutationFn: signOutSession,
    mutationKey: ["auth", "sign-out"],
    onSuccess: async (deviceCleanup) => {
      try {
        setPreviewPersona(null);
        setDemoModeEnabled(false);
        setManagedDemoModeEnabled(false);
        await clearPreviewPersonaCookie();
      } catch {
        // Best-effort cleanup; sign-out teardown must continue.
      }
      await navigate({
        href:
          deviceCleanup === "unavailable"
            ? "/auth?deviceCleanup=unavailable"
            : "/home",
        reloadDocument: appRuntime.platform !== "desktop",
      });
    },
  });

  const handleSignOut = async () => {
    if (session.kind !== "authorized") {
      return;
    }
    setSessionError(null);
    try {
      await signOutMutation.mutateAsync(session.sessionId);
    } catch (mutationError) {
      toastError(mutationError, { boundary: "account-sign-out" });
      setSessionError(
        getMutationErrorMessage(mutationError, "Could not sign out.")
      );
    }
  };

  const handleSignOutClick = () => {
    void handleSignOut();
  };

  return (
    <div className={settingsSurfaceVariants({ variant: "page" })}>
      <SettingsSection title="Profile">
        <SettingsCard>
          {mailFeatures.objectStorage && (
            <PictureSettingsRow name={user.name} target={{ kind: "account" }} />
          )}
          <SettingsFieldRow
            action={
              <AccountNameSettings
                currentName={user.name}
                handleSessionRefresh={sessionState.refetch}
              />
            }
            label="Name"
            value={null}
          />

          <SettingsFieldRow
            action={
              mailFeatures.changeEmail ? (
                <AccountEmailSettings currentEmail={user.email} />
              ) : null
            }
            label="Email"
            value={mailFeatures.changeEmail ? null : user.email}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Security">
        <SettingsCard>
          {appRuntime.platform === "desktop" ? (
            <SettingsFieldRow
              action={
                <Button
                  onClick={() => {
                    void handleManagePasskeys();
                  }}
                  size="sm"
                  variant="subtle-link"
                >
                  Manage in browser
                </Button>
              }
              label="Passkeys"
              value="Use your browser to manage passkeys."
            />
          ) : (
            <PasskeySettings />
          )}

          <SettingsFieldRow
            action={
              <Button
                disabled={
                  signOutMutation.isPending || session.kind !== "authorized"
                }
                onClick={handleSignOutClick}
                size="sm"
                variant="outline"
              >
                {signOutMutation.isPending ? (
                  <SpinnerIcon />
                ) : (
                  <Icon aria-hidden icon={Logout03Icon} />
                )}
                Sign out
              </Button>
            }
            label="Session"
            value="Current browser session"
          />
        </SettingsCard>
        {sessionError === null ? null : (
          <p className="px-1 text-body text-destructive">{sessionError}</p>
        )}
      </SettingsSection>

      {sessionUser === undefined || !mailFeatures.mcp ? null : (
        <ConnectedAppsSettings userId={sessionUser.id} />
      )}

      <SettingsSection title="Delete account">
        <SettingsCard>
          <SettingsFieldRow
            action={<DeleteAccountDialog />}
            label="Delete account"
            value="Permanent"
          />
        </SettingsCard>
      </SettingsSection>
    </div>
  );
};
