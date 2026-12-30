"use client";

import {
  Add01Icon,
  Delete02Icon,
  Edit01Icon,
  Loading03Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";
import {
  getOrganizationDivisionsQueryKey,
  organizationDivisionsQueryOptions,
} from "@quieter/app/features/settings/components/organization-settings/divisions-query";
import { formatCount } from "@quieter/app/features/settings/components/organization-settings/domain";
import type {
  FullOrganization,
  OrganizationMember,
} from "@quieter/app/features/settings/components/organization-settings/domain";
import { SettingsRow } from "@quieter/app/features/settings/components/organization-settings/settings-row";
import {
  SettingsCard,
  SettingsInsetRows,
  SettingsNavigationRow,
  SettingsPageHeader,
  SettingsRows,
  SettingsSection,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import { useSettingsLocation } from "@quieter/app/features/settings/components/settings-location-context";
import { openSettings } from "@quieter/app/features/settings/domain/settings-location";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import { ActionFooter } from "@quieter/ui/action-footer";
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
import { Icon } from "@quieter/ui/icon";
import { SettingsRowsLoading } from "@quieter/ui/settings-layout";
import { Text } from "@quieter/ui/text";
import { TextField, TextFieldInput } from "@quieter/ui/text-field";
import { toast } from "@quieter/ui/toast";
import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useId, useState } from "react";
import type { ReactNode } from "react";
import { z } from "zod";

const getMutationErrorMessage = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

type OrganizationDivision = {
  description: string | null;
  id: string;
  mailboxCount: number;
  members: { memberId: string }[];
  name: string;
};

const CreateDivisionForm = ({
  onCancel,
  onCreated,
  organizationId,
}: {
  onCancel: () => void;
  onCreated: (divisionId: string) => void;
  organizationId: string;
}) => {
  const queryClient = useQueryClient();
  const focusInput = useCallback((input: HTMLInputElement | null) => {
    input?.focus({ preventScroll: true });
  }, []);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const createMutation = useMutation({
    ...orpc.organization.createDivision.mutationOptions(),
  });
  const form = useForm({
    defaultValues: {
      description: "",
      name: "",
    },
    onSubmit: async ({ value }) => {
      setSubmitError(null);
      try {
        const result = await createMutation.mutateAsync({
          description: value.description,
          name: value.name,
          organizationId,
        });
        await queryClient.invalidateQueries({
          queryKey: getOrganizationDivisionsQueryKey(organizationId),
        });
        onCreated(result.divisionId);
      } catch (error) {
        setSubmitError(
          getMutationErrorMessage(error, "Could not create division.")
        );
      }
    },
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z.object({
        description: z.string(),
        name: z.string().trim().min(1, "Name is required."),
      }),
    },
  });

  return (
    <SettingsCard>
      <form
        className={cn(
          settingsSurfaceVariants({ variant: "padding" }),
          "space-y-3"
        )}
        action={async () => {
          await form.handleSubmit();
        }}
      >
        <div className="space-y-3">
          <form.Field name="name">
            {(field) => (
              <TextField>
                <TextFieldInput
                  aria-invalid={field.state.meta.errors.length > 0}
                  aria-label="Division name"
                  ref={focusInput}
                  name={field.name}
                  onBlur={() => {
                    field.handleBlur();
                  }}
                  onChange={(event) => {
                    setSubmitError(null);
                    field.handleChange(event.target.value);
                  }}
                  placeholder="Engineering"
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

          <form.Field name="description">
            {(field) => (
              <TextField>
                <TextFieldInput
                  aria-label="Division description"
                  name={field.name}
                  onBlur={() => {
                    field.handleBlur();
                  }}
                  onChange={(event) => {
                    setSubmitError(null);
                    field.handleChange(event.target.value);
                  }}
                  placeholder="Optional description"
                  value={field.state.value}
                />
              </TextField>
            )}
          </form.Field>

          {submitError !== null &&
          submitError !== undefined &&
          submitError !== "" ? (
            <Text tone="destructive">{submitError}</Text>
          ) : null}
        </div>

        <ActionFooter>
          <Button
            disabled={createMutation.isPending}
            onClick={onCancel}
            type="button"
            variant="secondary"
          >
            Cancel
          </Button>
          <Button disabled={createMutation.isPending} type="submit">
            {createMutation.isPending ? (
              <Icon aria-hidden animation="spin" icon={Loading03Icon} />
            ) : (
              <Icon aria-hidden icon={Add01Icon} />
            )}
            Add
          </Button>
        </ActionFooter>
      </form>
    </SettingsCard>
  );
};

const EditDivisionField = ({
  division,
  field,
  onClose,
  organizationId,
}: {
  division: OrganizationDivision;
  onClose: () => void;
  field: "name" | "description";
  organizationId: string;
}) => {
  const queryClient = useQueryClient();
  const focusInput = useCallback((input: HTMLInputElement | null) => {
    input?.focus({ preventScroll: true });
  }, []);
  const label = field === "name" ? "Name" : "Description";
  const currentValue =
    field === "name" ? division.name : (division.description ?? "");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const updateMutation = useMutation({
    ...orpc.organization.updateDivision.mutationOptions(),
  });
  const form = useForm({
    defaultValues: { value: currentValue },
    onSubmit: async ({ value: next }) => {
      setSubmitError(null);
      try {
        await updateMutation.mutateAsync(
          field === "name"
            ? { divisionId: division.id, name: next.value }
            : { description: next.value, divisionId: division.id }
        );
        await queryClient.invalidateQueries({
          queryKey: getOrganizationDivisionsQueryKey(organizationId),
        });
        onClose();
      } catch (error) {
        setSubmitError(
          getMutationErrorMessage(error, "Could not update division.")
        );
      }
    },
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: z.object({
        value:
          field === "name"
            ? z.string().trim().min(1, "Name is required.")
            : z.string(),
      }),
    },
  });

  return (
    <form
      action={async () => {
        await form.handleSubmit();
      }}
    >
      <SettingsRow
        label={label}
        value={null}
        action={
          <div className="grid gap-2 @lg:grid-cols-[minmax(12rem,1fr)_auto] @lg:items-start">
            <div className="space-y-3">
              <form.Field name="value">
                {(formField) => (
                  <TextField>
                    <TextFieldInput
                      aria-invalid={formField.state.meta.errors.length > 0}
                      aria-label={label}
                      ref={focusInput}
                      name={formField.name}
                      onBlur={() => {
                        formField.handleBlur();
                      }}
                      onChange={(event) => {
                        setSubmitError(null);
                        formField.handleChange(event.target.value);
                      }}
                      placeholder={
                        field === "description"
                          ? "Optional description"
                          : undefined
                      }
                      value={formField.state.value}
                    />
                    {formField.state.meta.errors.map((error) => (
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
            </div>
            <ActionFooter>
              <Button
                disabled={updateMutation.isPending}
                onClick={onClose}
                type="button"
                variant="secondary"
              >
                Cancel
              </Button>
              <Button disabled={updateMutation.isPending} type="submit">
                {updateMutation.isPending ? (
                  <Icon aria-hidden animation="spin" icon={Loading03Icon} />
                ) : null}
                Save
              </Button>
            </ActionFooter>
          </div>
        }
      />
    </form>
  );
};

const DeleteDivisionDialog = ({
  division,
  onDeleted,
  organizationId,
}: {
  division: OrganizationDivision;
  onDeleted: () => void;
  organizationId: string;
}) => {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const deleteMutation = useMutation({
    ...orpc.organization.deleteDivision.mutationOptions(),
    onError: (error) => {
      toastError(error, {
        boundary: "organization-divisions",
        fallback: "Could not delete division.",
      });
    },
    onSuccess: async () => {
      setOpen(false);
      await queryClient.invalidateQueries({
        queryKey: getOrganizationDivisionsQueryKey(organizationId),
      });
      toast.success("Division removed.");
      onDeleted();
    },
  });

  return (
    <AlertDialog onOpenChange={setOpen} open={open}>
      <Button
        onClick={() => {
          setOpen(true);
        }}
        size="sm"
        variant="destructive"
      >
        <Icon aria-hidden icon={Delete02Icon} />
        Delete
      </Button>

      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete division</AlertDialogTitle>
          <AlertDialogDescription>
            Removes {division.name} and its member assignments. Mailbox access
            granted through this division will no longer apply.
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
              deleteMutation.mutate({ divisionId: division.id });
            }}
            variant="destructive"
          >
            {deleteMutation.isPending ? (
              <Icon aria-hidden animation="spin" icon={Loading03Icon} />
            ) : (
              <Icon aria-hidden icon={Delete02Icon} />
            )}
            Delete
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

const DivisionDetailView = ({
  onDeleted,
  canManageDivisions,
  division,
  members,
  organization,
}: {
  canManageDivisions: boolean;
  division: OrganizationDivision;
  members: OrganizationMember[];
  onDeleted: () => void;
  organization: FullOrganization;
}) => {
  const queryClient = useQueryClient();
  const setMemberMutation = useMutation({
    ...orpc.organization.setDivisionMember.mutationOptions(),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: getOrganizationDivisionsQueryKey(organization.id),
      });
    },
  });
  const selectedMemberIds = new Set(
    division.members.map((member) => member.memberId)
  );
  const fieldId = useId();
  const description = division.description?.trim();

  const [editingField, setEditingField] = useState<
    "name" | "description" | null
  >(null);
  return (
    <div className={settingsSurfaceVariants({ variant: "page" })}>
      <SettingsPageHeader title={division.name}>
        {formatCount(division.members.length, "Member")},{" "}
        {formatCount(division.mailboxCount, "Mailbox", "Mailboxes")}
      </SettingsPageHeader>

      <SettingsSection>
        <SettingsCard>
          {(["name", "description"] as const).map((field) => {
            const label = field === "name" ? "Name" : "Description";
            if (editingField === field) {
              return (
                <EditDivisionField
                  division={division}
                  field={field}
                  key={field}
                  onClose={() => {
                    setEditingField(null);
                    requestAnimationFrame(() => {
                      document
                        .querySelector<HTMLElement>(
                          `#${CSS.escape(`${fieldId}-${field}`)}`
                        )
                        ?.focus();
                    });
                  }}
                  organizationId={organization.id}
                />
              );
            }
            return (
              <SettingsRow
                key={field}
                action={
                  canManageDivisions ? (
                    <Button
                      aria-label={
                        field === "name" ? "Edit name" : "Edit description"
                      }
                      disabled={editingField !== null}
                      id={`${fieldId}-${field}`}
                      onClick={() => {
                        setEditingField(field);
                      }}
                      size="sm"
                      variant="outline"
                    >
                      <Icon aria-hidden icon={Edit01Icon} />
                      Edit
                    </Button>
                  ) : null
                }
                label={label}
                value={field === "name" ? division.name : description || "None"}
              />
            );
          })}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        description="Members share this division’s access. To give the division access, open a mailbox in Mailboxes."
        title="Members"
      >
        <SettingsCard>
          {members.length > 0 ? (
            <SettingsInsetRows>
              {members.map((memberRecord) => {
                const checked = selectedMemberIds.has(memberRecord.id);
                return (
                  <label
                    className={cn(
                      settingsSurfaceVariants({ variant: "insetRow" }),
                      "cursor-default gap-3"
                    )}
                    htmlFor={`division-member-${memberRecord.id}`}
                    key={memberRecord.id}
                  >
                    <Checkbox
                      checked={checked}
                      disabled={
                        !canManageDivisions || setMemberMutation.isPending
                      }
                      id={`division-member-${memberRecord.id}`}
                      onCheckedChange={(nextChecked) => {
                        setMemberMutation.mutate(
                          {
                            divisionId: division.id,
                            included: nextChecked,
                            memberId: memberRecord.id,
                          },
                          {
                            onError: (error) => {
                              toastError(error, {
                                boundary: "organization-divisions",
                                fallback: "Could not update members.",
                              });
                            },
                          }
                        );
                      }}
                    >
                      <CheckboxIndicator />
                    </Checkbox>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body text-fg">
                        {memberRecord.user.name || memberRecord.user.email}
                      </span>
                      <span className="mt-0.5 block truncate text-caption text-muted-fg">
                        {memberRecord.user.email}
                      </span>
                    </span>
                  </label>
                );
              })}
            </SettingsInsetRows>
          ) : (
            <p
              className={cn(
                "text-body text-muted-fg",
                settingsSurfaceVariants({ variant: "padding" })
              )}
            >
              No team members yet.
            </p>
          )}
        </SettingsCard>
      </SettingsSection>

      {canManageDivisions ? (
        <SettingsSection>
          <SettingsCard>
            <SettingsRow
              action={
                <DeleteDivisionDialog
                  division={division}
                  onDeleted={onDeleted}
                  organizationId={organization.id}
                />
              }
              label="Delete division"
              value="Permanent"
            />
          </SettingsCard>
        </SettingsSection>
      ) : null}
    </div>
  );
};

export const DivisionsView = ({
  canManageDivisions,
  members,
  organization,
}: {
  canManageDivisions: boolean;
  members: OrganizationMember[];
  organization: FullOrganization;
}) => {
  const navigate = useNavigate();
  const { divisionId } = useSettingsLocation();
  const openDivision = (nextDivisionId: string) => {
    void navigate({
      resetScroll: false,
      search: openSettings({
        divisionId: nextDivisionId,
        organizationId: organization.id,
        organizationView: "divisions",
        tab: "organization",
      }),
      to: ".",
    });
  };
  const {
    data: divisionsData,
    error: divisionsError,
    isError: isDivisionsError,
    isPending: isDivisionsPending,
  } = useQuery(organizationDivisionsQueryOptions(organization.id));
  const divisions = divisionsData?.divisions ?? [];
  const [creating, setCreating] = useState(false);
  const selectedDivision =
    divisions.find((division) => division.id === divisionId) ?? null;

  if (selectedDivision) {
    return (
      <DivisionDetailView
        canManageDivisions={canManageDivisions}
        division={selectedDivision}
        key={selectedDivision.id}
        members={members}
        onDeleted={() => {
          openDivision("");
        }}
        organization={organization}
      />
    );
  }

  let divisionsContent: ReactNode;
  if (isDivisionsPending) {
    divisionsContent = <SettingsRowsLoading label="Loading divisions" />;
  } else if (isDivisionsError) {
    divisionsContent = (
      <p
        className={cn(
          "text-body text-destructive",
          settingsSurfaceVariants({ variant: "padding" })
        )}
      >
        {divisionsError?.message ?? "Could not load divisions."}
      </p>
    );
  } else if (divisions.length > 0) {
    divisionsContent = (
      <SettingsRows>
        {divisions.map((division) => (
          <SettingsNavigationRow
            description={`${formatCount(division.members.length, "Member")}, ${formatCount(division.mailboxCount, "Mailbox", "Mailboxes")}`}
            icon={<Icon aria-hidden icon={UserGroupIcon} />}
            key={division.id}
            onClick={() => {
              openDivision(division.id);
            }}
            title={division.name}
          />
        ))}
      </SettingsRows>
    );
  } else {
    divisionsContent = (
      <p
        className={cn(
          "text-center text-body text-muted-fg",
          settingsSurfaceVariants({ variant: "padding" })
        )}
      >
        No divisions yet.
      </p>
    );
  }

  return (
    <div className={settingsSurfaceVariants({ variant: "page" })}>
      <SettingsPageHeader
        action={
          canManageDivisions && !creating ? (
            <Button
              onClick={() => {
                setCreating(true);
              }}
              size="sm"
            >
              <Icon aria-hidden icon={Add01Icon} />
              Add
            </Button>
          ) : null
        }
        title="Divisions"
      >
        {formatCount(divisions.length, "Division")}
      </SettingsPageHeader>

      {creating && canManageDivisions && (
        <CreateDivisionForm
          onCancel={() => {
            setCreating(false);
          }}
          onCreated={(createdDivisionId) => {
            setCreating(false);
            openDivision(createdDivisionId);
          }}
          organizationId={organization.id}
        />
      )}
      {divisionsContent}
    </div>
  );
};
