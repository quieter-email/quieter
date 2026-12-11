"use client";

import {
  personalMemoriesQueryOptions,
  prefetchSettingsTab,
} from "@quieter/app/features/settings/components/settings-prefetch";
import type { SettingsTab } from "@quieter/app/features/settings/domain/settings-tab";
import { authClient } from "@quieter/app/lib/auth";
import {
  usePrefetchInfiniteQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";

const AccountDataPrefetch = () => {
  authClient.useListPasskeys();
  return null;
};

const MemoriesDataPrefetch = () => {
  usePrefetchInfiniteQuery(personalMemoriesQueryOptions({ query: "" }));
  return null;
};

export const SettingsDataPrefetch = ({ tab }: { tab: SettingsTab }) => {
  const queryClient = useQueryClient();
  useEffect(() => {
    void prefetchSettingsTab(queryClient, tab);
  }, [queryClient, tab]);

  if (tab === "account") {
    return <AccountDataPrefetch />;
  }
  return tab === "ai" ? <MemoriesDataPrefetch /> : null;
};
