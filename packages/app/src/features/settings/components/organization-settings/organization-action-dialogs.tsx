"use client";

import {
  Delete02Icon,
  Loading03Icon,
  Logout03Icon,
} from "@hugeicons/core-free-icons";
import { getFullOrganizationQueryKey } from "@quieter/app/features/settings/components/organization-settings/domain";
import type { FullOrganization } from "@quieter/app/features/settings/components/organization-settings/domain";
import { authClient } from "@quieter/app/lib/auth";
import { orpc, rpc } from "@quieter/app/lib/orpc";
import { Button } from "@quieter/ui/button";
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
import { Text } from "@quieter/ui/text";
import { TextField, TextFieldInput } from "@quieter/ui/text-field";
import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { z } from "zod";

export const LeaveOrganizationDialog = ({
  isManager,
  onLeft,
  organization,
}: {
  isManager: boolean;
  onLeft?: () => void;
  organization: FullOrganization;
}) => {
  const queryClient = useQueryClient();
  const organizationsState = authClient.useListOrganizations();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const leaveOrganizationMutation = useMutation({
    mutationFn: async () => {
      const response = await authClient.organization.leave({
        organizationId: organization.id,
      });
      if (response.error) {
        throw new Error(response.error.message ?? "Could not leave team.");
      }
      return response;
    },
    mutationKey: ["auth", "organization", organization.id, "leave"],
    onSuccess: async () => {
      queryClient.removeQueries({
        queryKey: getFullOrganizationQueryKey(organization.id),
      });
      await organizationsState.refetch();
      onLeft?.();
    },
  });
  const form = useForm({
    defaultValues: {
      confirmation: "",
    },
    onSubmit: async () => {
      setSubmitError(null);

      try {
        await leaveOrganizationMutation.mutateAsync();
        setOpen(false);
        setSubmitError(null);
        form.reset({ confirmation: "" });
      } catch (mutationError) {
        setSubmitError(
          mutationError instanceof Error
            ? mutationError.message
            : "Could not leave team."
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
          .regex(/^leave team$/u, 'Type "leave team".'),
      }),
    },
  });
  const resetDialog = () => {
    setSubmitError(null);
    form.reset({ confirmation: "" });
  };

  return (
    <>
      <Button
        onClick={() => {
          resetDialog();
          setOpen(true);
        }}
        size="sm"
        variant="destructive"
      >
        <Icon aria-hidden icon={Logout03Icon} />
        Leave
      </Button>

      <Dialog
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen);
          if (!nextOpen) {
            resetDialog();
          }
        }}
        open={open}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Leave team</DialogTitle>
          </DialogHeader>

          <form
            action={async () => {
              await form.handleSubmit();
            }}
          >
            <DialogBody spacing="3">
              {isManager && (
                <Text tone="muted">
                  Leaving revokes any agent keys you issued and permanently
                  retires their inboxes. Rejoining won’t reactivate them.
                </Text>
              )}
              <p className="text-body text-muted-fg">
                Type <span className="font-medium text-fg">leave team</span>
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
                      placeholder="leave team"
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

              {submitError !== null &&
              submitError !== undefined &&
              submitError !== "" ? (
                <Text tone="destructive">{submitError}</Text>
              ) : null}
            </DialogBody>

            <DialogFooter>
              <DialogCloseButton disabled={leaveOrganizationMutation.isPending}>
                Cancel
              </DialogCloseButton>
              <Button
                disabled={leaveOrganizationMutation.isPending}
                type="submit"
                variant="destructive"
              >
                {leaveOrganizationMutation.isPending ? (
                  <Icon aria-hidden animation="spin" icon={Loading03Icon} />
                ) : (
                  <Icon aria-hidden icon={Logout03Icon} />
                )}
                Leave
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
};

export const DeleteOrganizationDialog = ({
  onDeleted,
  organization,
}: {
  onDeleted?: () => void;
  organization: FullOrganization;
}) => {
  const queryClient = useQueryClient();
  const organizationsState = authClient.useListOrganizations();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const preflight = useQuery({
    ...orpc.billing.deletionPreflight.queryOptions({
      input: { organizationId: organization.id },
    }),
    enabled: open,
    queryFn: async () =>
      await rpc.billing.deletionPreflight({ organizationId: organization.id }),
    staleTime: 0,
  });
  const readyToDelete =
    preflight.isSuccess &&
    !preflight.isFetching &&
    preflight.data.blocker === null;

  const deleteOrganizationMutation = useMutation({
    mutationFn: async () => {
      const response = await authClient.organization.delete({
        organizationId: organization.id,
      });
      if (response.error) {
        throw new Error(response.error.message ?? "Could not delete team.");
      }
      return response;
    },
    mutationKey: ["auth", "organization", organization.id, "delete"],
    onSuccess: async () => {
      queryClient.removeQueries({
        queryKey: getFullOrganizationQueryKey(organization.id),
      });
      await organizationsState.refetch();
      onDeleted?.();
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

      try {
        await deleteOrganizationMutation.mutateAsync();
        setOpen(false);
        setSubmitError(null);
        form.reset({ confirmation: "" });
      } catch (mutationError) {
        setSubmitError(
          mutationError instanceof Error
            ? mutationError.message
            : "Could not delete team."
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
          .regex(/^delete team$/u, 'Type "delete team".'),
      }),
    },
  });
  const resetDialog = () => {
    setSubmitError(null);
    form.reset({ confirmation: "" });
  };

  return (
    <>
      <Button
        onClick={() => {
          resetDialog();
          setOpen(true);
        }}
        size="sm"
        variant="destructive"
      >
        <Icon aria-hidden icon={Delete02Icon} />
        Delete
      </Button>

      <Dialog
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen);
          if (!nextOpen) {
            resetDialog();
          }
        }}
        open={open}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete team</DialogTitle>
          </DialogHeader>

          <form
            action={async () => {
              await form.handleSubmit();
            }}
          >
            <DialogBody spacing="3">
              <Text tone="muted">
                Deleting this team permanently removes its managed mail and
                stops paid services. Move any custom-domain addresses you want
                to keep. Update your DNS to point incoming mail to its new
                destination and confirm it arrives there before deleting the
                team.
              </Text>
              {preflight.isFetching && (
                <Text tone="muted">Checking whether deletion can proceed…</Text>
              )}
              {preflight.data?.blocker && (
                <Text tone="destructive">{preflight.data.blocker}</Text>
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
                Type <span className="font-medium text-fg">delete team</span>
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
                      placeholder="delete team"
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

              {submitError !== null &&
              submitError !== undefined &&
              submitError !== "" ? (
                <Text tone="destructive">{submitError}</Text>
              ) : null}
            </DialogBody>

            <DialogFooter>
              <DialogCloseButton
                disabled={deleteOrganizationMutation.isPending}
              >
                Cancel
              </DialogCloseButton>
              <Button
                disabled={
                  deleteOrganizationMutation.isPending || !readyToDelete
                }
                type="submit"
                variant="destructive"
              >
                {deleteOrganizationMutation.isPending ? (
                  <Icon aria-hidden animation="spin" icon={Loading03Icon} />
                ) : (
                  <Icon aria-hidden icon={Delete02Icon} />
                )}
                Delete
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
};
