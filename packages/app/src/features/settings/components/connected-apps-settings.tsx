"use client";

import { SlidersHorizontalIcon } from "@hugeicons/core-free-icons";
import {
  ConnectionPermissions,
  useConnectionPermissions,
} from "@quieter/app/components/connection-permissions";
import { authClient } from "@quieter/app/lib/auth";
import { toastError } from "@quieter/app/lib/error-toast";
import { mailboxesQueryOptions } from "@quieter/app/lib/mailboxes-query";
import { mcpAccessSchema } from "@quieter/auth/mcp-access";
import { Button } from "@quieter/ui/button";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@quieter/ui/collapsible";
import {
  Dialog,
  DialogBody,
  DialogHeader,
  DialogTitle,
  DialogContent,
  DialogFooter,
  DialogTrigger,
} from "@quieter/ui/dialog";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { SpinnerIcon } from "@quieter/ui/spinner-icon";
import { toast } from "@quieter/ui/toast";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { z } from "zod";

import {
  SettingsCard,
  SettingsFieldRow,
  SettingsSection,
} from "./settings-layout";

const connectionsSchema = z.array(
  z.object({
    access: mcpAccessSchema,
    clientId: z.string(),
    connectedAt: z.coerce.date(),
    consentId: z.string(),
    mailOnly: z.boolean(),
    name: z.string(),
    updatedAt: z.coerce.date(),
  })
);
const connectedAtFormatter = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
});

type Connection = z.infer<typeof connectionsSchema>[number];
const visibleCount = 5;

const PermissionForm = ({
  connection,
  mailboxes,
  saving,
  cancel,
  submit,
}: {
  connection: Connection;
  mailboxes: { id: string; email: string; name: string | null }[];
  saving: boolean;
  cancel: () => void;
  submit: (changes: Pick<Connection, "access" | "updatedAt">) => void;
}) => {
  // oxlint-disable-next-line react/hook-use-state -- Keep the original revision through refetches so stale edits conflict.
  const [initial] = useState({ connection, mailboxes });
  const permissions = useConnectionPermissions(
    initial.connection.access,
    initial.mailboxes,
    initial.connection.mailOnly
  );
  return (
    <>
      <DialogBody className="min-h-0 overflow-y-auto">
        <ConnectionPermissions fields={permissions.fields} isBusy={saving} />
      </DialogBody>
      <DialogFooter>
        <Button disabled={saving} variant="secondary" onClick={cancel}>
          Cancel
        </Button>
        <Button
          disabled={saving}
          onClick={() => {
            submit({
              access: permissions.value,
              updatedAt: initial.connection.updatedAt,
            });
          }}
        >
          {saving && <SpinnerIcon />}Save
        </Button>
      </DialogFooter>
    </>
  );
};

const EditPermissions = ({
  connection,
  userId,
  disabled,
}: {
  connection: Connection;
  userId: string;
  disabled: boolean;
}) => {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const mailboxes = useQuery({ ...mailboxesQueryOptions(), enabled: open });
  const save = useMutation({
    mutationFn: async ({
      access,
      updatedAt,
    }: Pick<Connection, "access" | "updatedAt">) => {
      await authClient.$fetch("/oauth2/permissions", {
        body: { access, consentId: connection.consentId, updatedAt },
        method: "POST",
        throw: true,
      });
    },
    mutationKey: [
      "auth",
      "connected-apps",
      "permissions",
      connection.consentId,
    ],
    onError: (error) => {
      toastError(error, { boundary: "connected-apps" });
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({
        queryKey: ["auth", "connected-apps", userId],
      });
    },
    onSuccess: () => {
      setOpen(false);
      toast.success("Permissions saved.");
    },
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!save.isPending) {
          setOpen(next);
        }
      }}
    >
      <IconButtonTooltip label="Edit permissions">
        <DialogTrigger
          render={
            <Button
              disabled={disabled}
              aria-label={`Edit permissions for ${connection.name}`}
              size="icon-sm"
              variant="ghost"
            />
          }
        >
          <Icon icon={SlidersHorizontalIcon} />
        </DialogTrigger>
      </IconButtonTooltip>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col">
        <DialogHeader>
          <DialogTitle>Permissions for {connection.name}</DialogTitle>
        </DialogHeader>
        {mailboxes.data ? (
          <PermissionForm
            connection={connection}
            mailboxes={mailboxes.data.groups.flatMap((group) =>
              group.mailboxes.map(({ displayName, emailAddress, id }) => ({
                email: emailAddress,
                id,
                name: displayName,
              }))
            )}
            saving={save.isPending}
            cancel={() => {
              setOpen(false);
            }}
            submit={save.mutate}
          />
        ) : (
          <DialogBody>
            {mailboxes.isError ? (
              <Button
                onClick={() => {
                  void mailboxes.refetch();
                }}
                variant="secondary"
              >
                Retry loading mailboxes
              </Button>
            ) : (
              <SpinnerIcon />
            )}
          </DialogBody>
        )}
      </DialogContent>
    </Dialog>
  );
};

export const ConnectedAppsSettings = ({ userId }: { userId: string }) => {
  const queryClient = useQueryClient();
  const queryKey = ["auth", "connected-apps", userId];
  const [expanded, setExpanded] = useState(false);
  const connectionsQuery = useQuery({
    queryFn: async () =>
      connectionsSchema.parse(
        await authClient.$fetch("/oauth2/connections", { throw: true })
      ),
    queryKey,
  });
  const disconnectMutation = useMutation({
    mutationFn: async (clientId: string) => {
      await authClient.$fetch("/oauth2/disconnect", {
        body: { clientId },
        method: "POST",
        throw: true,
      });
    },
    mutationKey: ["auth", "connected-apps", "disconnect"],
    onError: (error) => {
      toastError(error, { boundary: "connected-apps" });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey });
      toast.success("App disconnected.");
    },
  });
  const connections = connectionsQuery.data ?? [];

  if (connections.length === 0 && !connectionsQuery.isError) {
    return null;
  }

  const rows = connections.map((connection) => {
    const isDisconnecting =
      disconnectMutation.isPending &&
      disconnectMutation.variables === connection.clientId;
    return (
      <SettingsFieldRow
        action={
          <div className="flex items-center gap-2">
            <EditPermissions
              connection={connection}
              userId={userId}
              disabled={disconnectMutation.isPending}
            />
            <Button
              disabled={disconnectMutation.isPending}
              onClick={() => {
                disconnectMutation.mutate(connection.clientId);
              }}
              size="sm"
              variant="destructive"
            >
              {isDisconnecting && <SpinnerIcon />}
              Disconnect
            </Button>
          </div>
        }
        key={connection.consentId}
        label={connection.name}
        value={`Connected ${connectedAtFormatter.format(connection.connectedAt)}`}
      />
    );
  });
  return (
    <SettingsSection
      description="Apps that can act as you in quieter."
      title="Connected apps"
    >
      <SettingsCard>
        {connectionsQuery.isError && (
          <SettingsFieldRow
            action={
              <Button
                disabled={connectionsQuery.isFetching}
                onClick={() => {
                  void connectionsQuery.refetch();
                }}
                size="sm"
                variant="secondary"
              >
                Retry
              </Button>
            }
            label="Could not load connected apps"
            value="Try again to view or disconnect your apps."
          />
        )}
        {rows.slice(0, visibleCount)}
        {rows.length > visibleCount && (
          <Collapsible open={expanded} onOpenChange={setExpanded}>
            <CollapsiblePanel keepMounted={false}>
              {rows.slice(visibleCount)}
            </CollapsiblePanel>
            <div className="flex justify-center py-3">
              <CollapsibleTrigger variant="text">
                {expanded
                  ? "Show less"
                  : `Show ${rows.length - visibleCount} more`}
              </CollapsibleTrigger>
            </div>
          </Collapsible>
        )}
      </SettingsCard>
    </SettingsSection>
  );
};
