"use client";

import {
  prefetchMailboxSettingsDetail,
  prefetchPersonalSettings,
  prefetchTeamSettings,
  prefetchTeamSettingsPages,
} from "@quieter/app/features/settings/components/settings-prefetch";
import { useSettingsTeam } from "@quieter/app/features/settings/components/use-settings-team";
import { authClient } from "@quieter/app/lib/auth";
import { scheduleBackgroundPrefetch } from "@quieter/app/lib/background-prefetch";
import { mailboxesQueryOptions } from "@quieter/app/lib/mailboxes-query";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

/** Rows beyond this fetch their page when the pointer or focus reaches them. */
const MAX_PREFETCHED_MAILBOXES = 8;

const usePrefetchTeamId = () => {
  const { isTeamPending, lockedEnvironment, team } = useSettingsTeam();
  return isTeamPending || lockedEnvironment ? undefined : team?.id;
};

const PasskeysPrefetch = () => {
  authClient.useListPasskeys();
  return null;
};

/**
 * Fetches what settings opens with while mail or Console is idle, so the dialog
 * never has to show a loading state.
 */
export const SettingsBackgroundPrefetch = ({ userId }: { userId: string }) => {
  const queryClient = useQueryClient();
  const teamId = usePrefetchTeamId();
  const [isIdle, setIsIdle] = useState(false);
  useEffect(
    () =>
      scheduleBackgroundPrefetch(queryClient, async (signal) => {
        setIsIdle(true);
        await prefetchPersonalSettings(queryClient, userId);
        if (teamId !== undefined && !signal.aborted) {
          await prefetchTeamSettings(queryClient, teamId);
        }
      }),
    [queryClient, teamId, userId]
  );
  return isIdle ? <PasskeysPrefetch /> : null;
};

/** Fetches the pages that can be reached from the open dialog. */
export const SettingsDataPrefetch = ({ userId }: { userId: string }) => {
  const queryClient = useQueryClient();
  const teamId = usePrefetchTeamId();
  const { data } = useQuery(mailboxesQueryOptions());
  useEffect(() => {
    void prefetchPersonalSettings(queryClient, userId);
  }, [queryClient, userId]);
  useEffect(() => {
    if (teamId === undefined || data === undefined) {
      return;
    }
    const mailboxes = data.groups
      .filter(
        (group) =>
          group.organizationId === teamId || group.kind === "unassigned"
      )
      .flatMap((group) => group.mailboxes);
    void Promise.allSettled([
      prefetchTeamSettings(queryClient, teamId),
      prefetchTeamSettingsPages(queryClient, {
        mailboxes,
        organizationId: teamId,
        userId,
      }),
      ...mailboxes.slice(0, MAX_PREFETCHED_MAILBOXES).map(async (mailbox) => {
        await prefetchMailboxSettingsDetail(queryClient, mailbox, userId);
      }),
    ]);
  }, [data, queryClient, teamId, userId]);
  return null;
};
