"use client";

import { toastError } from "@quieter/app/lib/error-toast";
import {
  getMailboxesQueryKey,
  mailboxesQueryOptions,
} from "@quieter/app/lib/mailboxes-query";
import { orpc } from "@quieter/app/lib/orpc";
import { persistQueryByKey } from "@quieter/app/lib/query-persister";
import type { RouterOutputs } from "@quieter/orpc";
import { Button } from "@quieter/ui/button";
import { useDateTimePreferences } from "@quieter/ui/date-time-preferences";
import { DropdownMenuItem } from "@quieter/ui/dropdown-menu";
import {
  SettingsCard,
  SettingsInsetFieldRow,
  SettingsPageHeader,
  SettingsRowText,
  settingsSurfaceVariants,
} from "@quieter/ui/settings-layout";
import { useMutation, useQueryClient } from "@tanstack/react-query";

export type TeamEnvironment = NonNullable<
  RouterOutputs["mail"]["teamEnvironment"]
>;

export const lockedTeamEnvironment = (status?: TeamEnvironment | null) =>
  status?.kind === "unknown" ||
  (status?.kind === "linked" && status.holder !== status.here)
    ? status
    : undefined;

const otherEnvironment = {
  production: "staging",
  staging: "production",
} as const;

const EnvironmentStatus = ({ status }: { status: TeamEnvironment }) => {
  const { timeFormat } = useDateTimePreferences();
  if (status.kind === "unknown") {
    return <>Could not check where this team is active.</>;
  }
  const { finishingBy, holder, here } = status;
  return (
    <>
      This team is only available in {holder}.
      {finishingBy !== null && (
        <>
          {" "}
          Mail updates will finish switching by{" "}
          <time className="tabular-nums" dateTime={finishingBy}>
            {new Intl.DateTimeFormat(undefined, {
              hour: "numeric",
              hour12: timeFormat === "12h",
              minute: "2-digit",
            }).format(new Date(finishingBy))}
          </time>
          .
        </>
      )}
      {status.canMove &&
        holder === here &&
        " Switching makes all team mailboxes unavailable here."}
    </>
  );
};

export const TeamEnvironmentRow = ({
  organizationId,
  status,
  menu = false,
  title = "Environment",
}: {
  organizationId: string;
  status: TeamEnvironment;
  menu?: boolean;
  title?: string;
}) => {
  const client = useQueryClient();
  const options = orpc.mail.teamEnvironment.queryOptions({
    input: { organizationId },
  });
  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: getMailboxesQueryKey() }),
      client.invalidateQueries({ queryKey: options.queryKey }),
    ]);
  };
  const move = useMutation(
    orpc.mail.moveTeamEnvironment.mutationOptions({
      mutationKey: ["mail", "move-team-environment", organizationId],
      onError: (error) => {
        toastError(error, {
          boundary: "team-environment",
          fallback: "Could not switch this team. Try again.",
        });
      },
      onSettled: refresh,
      onSuccess: async (result) => {
        client.setQueryData(options.queryKey, result);
        const locked = lockedTeamEnvironment(result);
        if (!locked) {
          return;
        }
        // Publish access loss immediately, even if the following refresh fails.
        const { queryKey } = mailboxesQueryOptions();
        await client.cancelQueries({ exact: true, queryKey });
        client.setQueryData(queryKey, (previous) => {
          if (!previous) {
            return previous;
          }
          const groups = previous.groups.map((group) =>
            group.organizationId === organizationId
              ? { ...group, environment: locked, mailboxes: [] }
              : group
          );
          return {
            ...previous,
            defaultMailboxId: groups.some((group) =>
              group.mailboxes.some(
                (item) => item.id === previous.defaultMailboxId
              )
            )
              ? previous.defaultMailboxId
              : null,
            groups,
          };
        });
        await persistQueryByKey(queryKey, client);
      },
    })
  );
  const target =
    status.kind === "linked" && status.canMove
      ? otherEnvironment[status.holder]
      : null;
  const label = target ? `Switch to ${target}` : "Try again";
  const activate = () => {
    if (target) {
      move.mutate({ organizationId, to: target });
    } else {
      void refresh();
    }
  };
  const actionable = target !== null || status.kind === "unknown";
  if (menu) {
    return (
      <DropdownMenuItem
        data-mailbox-switcher-navigation-item
        closeOnSelect={false}
        disabled={!actionable || move.isPending}
        onSelect={activate}
      >
        {actionable ? label : <EnvironmentStatus status={status} />}
      </DropdownMenuItem>
    );
  }
  return (
    <SettingsInsetFieldRow>
      <SettingsRowText title={title}>
        <output>
          <EnvironmentStatus status={status} />
        </output>
      </SettingsRowText>
      {actionable && (
        <Button
          size="sm"
          variant="secondary"
          pending={move.isPending}
          onClick={activate}
        >
          {label}
        </Button>
      )}
    </SettingsInsetFieldRow>
  );
};

export const LockedTeamSettings = ({
  team,
  status,
}: {
  team: { id: string; name: string };
  status: TeamEnvironment;
}) => (
  <div className={settingsSurfaceVariants({ variant: "page" })}>
    <SettingsPageHeader title={team.name} />
    <SettingsCard>
      <TeamEnvironmentRow
        key={team.id}
        organizationId={team.id}
        status={status}
      />
    </SettingsCard>
  </div>
);
