import {
  connectionResultMessage,
  CONNECTORS_QUERY_KEY,
} from "@quieter/app/lib/connectors-query";
import { getMailboxesQueryKey } from "@quieter/app/lib/mailboxes-query";
import { orpc, rpc } from "@quieter/app/lib/orpc";
import type { configureAppRuntime } from "@quieter/app/runtime";
import { toast } from "@quieter/ui/toast";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";

type OpenDesktopSetup = NonNullable<
  Parameters<typeof configureAppRuntime>[0]["openDesktopSetup"]
>;
type DesktopSetup = Parameters<OpenDesktopSetup>[0];

let activeSetup: DesktopSetup | null = null;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const openDesktopSetup: OpenDesktopSetup = async (setup) => {
  await window.quieterDesktop.openExternal(setup.path);
  activeSetup = setup;
  for (const listener of listeners) {
    listener();
  }
};

export const DesktopSetupEvents = ({ userId }: { userId: string }) => {
  const setup = useSyncExternalStore(subscribe, () => activeSetup);
  const queryClient = useQueryClient();
  const status = useQuery({
    enabled: setup !== null,
    queryFn: async ({ signal }) =>
      setup === null || setup.expiresAt <= new Date()
        ? ("expired" as const)
        : await rpc.connectors.desktopSetupResult({ id: setup.id }, { signal }),
    queryKey: ["desktop-setup", userId, setup?.id],
    refetchInterval: 3000,
  });

  useEffect(() => {
    const result = status.data;
    if (!setup || activeSetup !== setup || !result || result === "pending") {
      return;
    }
    activeSetup = null;
    for (const listener of listeners) {
      listener();
    }
    if (result === "connected" || result === "refreshed") {
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: CONNECTORS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: getMailboxesQueryKey() }),
        queryClient.invalidateQueries({ queryKey: ["calendar"] }),
        queryClient.invalidateQueries({
          queryKey: orpc.onboarding.getState.key(),
        }),
      ]);
      toast.success(connectionResultMessage[result]);
    } else {
      toast.error(connectionResultMessage[result], {
        action: {
          label: "Back to setup",
          onClick: () => {
            const target = new URL(setup.returnTo, window.location.href);
            if (target.origin === window.location.origin) {
              window.location.assign(target.href);
            }
          },
        },
      });
    }
  }, [setup, status.data, queryClient]);

  return null;
};
