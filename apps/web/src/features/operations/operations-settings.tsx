import { ORPCError } from "@orpc/client";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import type { rpc } from "@quieter/app/lib/orpc";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Pill } from "@quieter/ui/pill";
import {
  SettingsCard,
  SettingsInsetFieldRow,
  SettingsInsetRow,
  SettingsInsetRows,
  SettingsRowText,
  SettingsSectionLayout,
} from "@quieter/ui/settings-layout";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { Text } from "@quieter/ui/text";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

const pulseClass =
  "animate-pulse rounded-md bg-muted motion-reduce:animate-none";

type HistoryPage = Awaited<ReturnType<typeof rpc.operations.waitlistHistory>>;

const SettingsRowSkeleton = ({ label }: { label: string }) => (
  <output aria-label={label} className="flex w-full items-center gap-4">
    <span className="sr-only">{label}</span>
    <span className="min-w-0 flex-1 space-y-2">
      <span
        aria-hidden
        className={cn(pulseClass, "block h-4 w-44 max-w-full")}
      />
      <span
        aria-hidden
        className={cn(pulseClass, "block h-3 w-64 max-w-full")}
      />
    </span>
    <span aria-hidden className={cn(pulseClass, "block h-5 w-14 shrink-0")} />
  </output>
);

const SettingsFailure = ({
  label,
  onRetry,
}: {
  label: string;
  onRetry: () => void;
}) => (
  <SettingsInsetRow className="justify-between">
    <Text role="alert" tone="destructive">
      {label}
    </Text>
    <Button onClick={onRetry} size="sm" type="button" variant="outline">
      Try again
    </Button>
  </SettingsInsetRow>
);

const WaitlistControl = ({
  changing,
  failed,
  onChange,
  onRetry,
  pending,
  hadSnapshot,
  waitlistOpen,
}: {
  changing: boolean;
  failed: boolean;
  hadSnapshot: boolean;
  onChange: (open: boolean) => void;
  onRetry: () => void;
  pending: boolean;
  waitlistOpen: boolean | undefined;
}) => {
  if (pending) {
    return (
      <SettingsInsetFieldRow>
        <SettingsRowSkeleton label="Loading waitlist" />
      </SettingsInsetFieldRow>
    );
  }
  if (failed || waitlistOpen === undefined) {
    return (
      <SettingsFailure
        label={
          hadSnapshot
            ? "Current intake status couldn’t be confirmed."
            : "Couldn’t load the waitlist control."
        }
        onRetry={onRetry}
      />
    );
  }
  return (
    <SettingsInsetFieldRow>
      <SettingsRowText title="Accept waitlist signups">
        Pausing intake stops new signups. Existing entries are kept.
      </SettingsRowText>
      <div className="flex items-center gap-3">
        <Pill size="xs" tone={waitlistOpen ? "success" : "neutral"}>
          {waitlistOpen ? "Open" : "Paused"}
        </Pill>
        <Switch
          aria-label="Accept waitlist signups"
          checked={waitlistOpen}
          onCheckedChange={onChange}
          pending={changing}
          size="sm"
        >
          <SwitchThumb />
        </Switch>
      </div>
    </SettingsInsetFieldRow>
  );
};

const ChangeHistory = ({
  failed,
  history,
  onRetry,
  pending,
}: {
  failed: boolean;
  history: HistoryPage["rows"] | undefined;
  onRetry: () => void;
  pending: boolean;
}) => {
  if (pending) {
    return (
      <SettingsInsetRows>
        {["history-1", "history-2", "history-3"].map((key) => (
          <SettingsInsetRow key={key}>
            <SettingsRowSkeleton label="Loading change history" />
          </SettingsInsetRow>
        ))}
      </SettingsInsetRows>
    );
  }
  if (failed || history === undefined) {
    return (
      <SettingsFailure
        label="Couldn’t load change history."
        onRetry={onRetry}
      />
    );
  }
  if (history.length === 0) {
    return (
      <SettingsInsetRow>
        <SettingsRowText title="No changes yet">
          The waitlist accepts signups by default.
        </SettingsRowText>
      </SettingsInsetRow>
    );
  }
  return (
    <SettingsInsetRows>
      {history.map((change) => (
        <SettingsInsetRow className="justify-between" key={change.id}>
          <SettingsRowText
            title={
              change.waitlistOpen
                ? "Waitlist set to open"
                : "Waitlist set to paused"
            }
          >
            {change.actorName === null || change.actorReference === null ? (
              "Operator attribution unavailable"
            ) : (
              <>
                {change.actorName}{" "}
                <span className="font-mono">({change.actorReference})</span>
              </>
            )}
          </SettingsRowText>
          <time
            className="shrink-0 text-right text-caption text-muted-fg"
            dateTime={new Date(change.changedAt).toISOString()}
          >
            {new Date(change.changedAt).toLocaleString(undefined, {
              dateStyle: "medium",
              timeStyle: "short",
            })}
          </time>
        </SettingsInsetRow>
      ))}
    </SettingsInsetRows>
  );
};

export const OperationsSettings = () => {
  const [historyPages, setHistoryPages] = useState<number[]>([]);
  const queryClient = useQueryClient();
  const settingsOptions = orpc.operations.settings.queryOptions({ gcTime: 0 });
  const settings = useQuery(settingsOptions);
  const history = useQuery(
    orpc.operations.waitlistHistory.queryOptions({
      gcTime: 0,
      input: { before: historyPages.at(-1) },
    })
  );
  const setWaitlist = useMutation(
    orpc.operations.setWaitlistOpen.mutationOptions({
      onError: async (error) => {
        toastError(error, { boundary: "operations-waitlist" });
        await settings.refetch();
      },
      onSettled: async () => {
        await queryClient.invalidateQueries({
          queryKey: orpc.operations.waitlistHistory.key(),
        });
      },
      onSuccess: async (data) => {
        await queryClient.cancelQueries({ queryKey: settingsOptions.queryKey });
        queryClient.setQueryData(settingsOptions.queryKey, (current) =>
          (current?.revisionId ?? 0) > (data.revisionId ?? 0) ? current : data
        );
      },
    })
  );

  const accessChanged = [settings.error, history.error, setWaitlist.error].some(
    (error) =>
      error instanceof ORPCError &&
      (error.code === "FORBIDDEN" || error.code === "UNAUTHORIZED")
  );
  if (accessChanged) {
    return <Text role="alert">Your access to Operations has changed.</Text>;
  }
  const nextBefore = history.data?.nextBefore;
  return (
    <div className="max-w-180 space-y-6">
      <SettingsSectionLayout title="Waitlist intake">
        <SettingsCard>
          <WaitlistControl
            changing={setWaitlist.isPending || settings.isFetching}
            failed={settings.isError}
            hadSnapshot={settings.data !== undefined}
            onChange={(open) => {
              if (settings.data !== undefined && !settings.isError) {
                setWaitlist.mutate({
                  revisionId: settings.data.revisionId,
                  waitlistOpen: open,
                });
              }
            }}
            onRetry={() => void settings.refetch()}
            pending={settings.isPending}
            waitlistOpen={settings.data?.waitlistOpen}
          />
        </SettingsCard>
      </SettingsSectionLayout>
      <SettingsSectionLayout title="Change history">
        <SettingsCard>
          <ChangeHistory
            failed={history.isError}
            history={history.data?.rows}
            onRetry={() => void history.refetch()}
            pending={history.isPending}
          />
          {historyPages.length > 0 ||
          (nextBefore !== undefined && !history.isError) ? (
            <SettingsInsetRow className="justify-end">
              <Button
                disabled={historyPages.length === 0}
                onClick={() => {
                  setHistoryPages((pages) => pages.slice(0, -1));
                }}
                size="sm"
                variant="secondary"
              >
                Newer
              </Button>
              <Button
                disabled={nextBefore === undefined || history.isError}
                onClick={() => {
                  if (nextBefore !== undefined) {
                    setHistoryPages((pages) => [...pages, nextBefore]);
                  }
                }}
                size="sm"
                variant="secondary"
              >
                Older
              </Button>
            </SettingsInsetRow>
          ) : null}
        </SettingsCard>
      </SettingsSectionLayout>
    </div>
  );
};
