"use client";

import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import { isGmailSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import { appRuntime } from "@quieter/app/runtime";
import type { RouterInputs, RouterOutputs } from "@quieter/orpc";
import { useDateTimePreferences } from "@quieter/ui/date-time-preferences";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

type GmailLiveStatus = NonNullable<RouterOutputs["mail"]["gmailLive"]>;
export type MovableGmailLive = Extract<GmailLiveStatus, { kind: "movable" }>;
type HostedEnvironment = RouterInputs["mail"]["moveGmailLive"]["to"];

const DRAINING_POLL_MS = 5000;
const STATUS_POLL_MS = 30_000;

export const getGmailLiveSwitchTarget = (
  status: MovableGmailLive
): HostedEnvironment | null => {
  if (!status.canMove) {
    return null;
  }
  return status.holder === "production" ? "staging" : "production";
};

export const useGmailLiveTime = () => {
  const { timeFormat } = useDateTimePreferences();
  return (value: string) =>
    new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      hour12: timeFormat === "12h",
      minute: "2-digit",
    }).format(new Date(value));
};

export const useGmailLive = (
  mailboxId: string,
  boundary: "mailbox-settings" | "inbox"
) => {
  const queryClient = useQueryClient();
  const supported =
    appRuntime.platform !== "desktop" && !isGmailSandboxMailboxId(mailboxId);
  const access = useQuery({
    ...orpc.operations.access.queryOptions({ gcTime: 0 }),
    enabled: supported,
  });
  const visible = supported && access.data?.gmailLiveVisible === true;
  const options = orpc.mail.gmailLive.queryOptions({ input: { mailboxId } });
  // Most production accounts never have a status to read, so access comes first.
  const live = useQuery({
    ...options,
    enabled: visible,
    gcTime: 0,
    refetchInterval: ({ state: { data, status } }) => {
      if (status === "error" || !data) {
        return false;
      }
      return data.kind === "movable" && data.finishingBy !== null
        ? DRAINING_POLL_MS
        : STATUS_POLL_MS;
    },
  });

  const [open, setOpen] = useState(false);
  // The dialog keeps its copy while it closes, even after the status changes.
  const [request, setRequest] = useState<{
    here: HostedEnvironment;
    target: HostedEnvironment;
  } | null>(null);
  const move = useMutation(
    orpc.mail.moveGmailLive.mutationOptions({
      mutationKey: ["mail", "move-gmail-live", mailboxId],
      onError: (error) => {
        toastError(error, {
          boundary,
          fallback: "Could not switch live updates. Try again.",
        });
      },
      onSettled: async () => {
        setOpen(false);
        await queryClient.invalidateQueries({ queryKey: options.queryKey });
      },
      onSuccess: (status) => {
        queryClient.setQueryData(options.queryKey, status);
      },
    })
  );

  return {
    failed: visible && live.isError,
    refetch: live.refetch,
    status: visible ? (live.data ?? null) : null,
    switcher: {
      confirm: () => {
        if (request !== null) {
          move.mutate({ mailboxId, to: request.target });
        }
      },
      isPending: move.isPending,
      open,
      request,
      setOpen,
      start: (here: HostedEnvironment, target: HostedEnvironment) => {
        setRequest({ here, target });
        setOpen(true);
      },
    },
  };
};

export type GmailLiveSwitcher = ReturnType<typeof useGmailLive>["switcher"];
