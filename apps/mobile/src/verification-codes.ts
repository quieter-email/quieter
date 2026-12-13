import type { ThreadListEntry } from "@quieter/mail/thread-list";
import type { RouterOutputs } from "@quieter/orpc-client";
import { verificationCodesQueryOptions } from "@quieter/orpc-client/query";
import { useQueries } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import type { MobileClient } from "./data";

export type VerificationCode =
  RouterOutputs["mail"]["listVerificationCodes"]["items"][number];

export const useThreadVerificationCodes = (
  client: MobileClient,
  mailboxId: string,
  threads: readonly ThreadListEntry[]
) => {
  const batches = [];
  for (let offset = 0; offset < threads.length; offset += 100) {
    const threadIds = threads
      .slice(offset, offset + 100)
      .map(({ threadId }) => threadId);
    batches.push(
      verificationCodesQueryOptions(
        client.rpc,
        client.queryClient,
        mailboxId,
        { mode: "threads", threadIds },
        true
      )
    );
  }
  const results = useQueries({ queries: batches });
  const [clock, setClock] = useState(Date.now);
  // oxlint-disable-next-line react/purity -- Recheck cached codes on arrival, including after app suspension.
  const now = Math.max(clock, Date.now());
  let expiry = Number.POSITIVE_INFINITY;
  const codes = new Map<string, VerificationCode>();
  for (const result of results) {
    for (const item of result.data?.items ?? []) {
      const expiresAt = new Date(item.expiresAt).getTime();
      if (expiresAt > now) {
        expiry = Math.min(expiry, expiresAt);
        codes.set(item.threadId, item);
      }
    }
  }
  useEffect((): (() => void) | undefined => {
    if (!Number.isFinite(expiry)) {
      return undefined;
    }
    const timer = setTimeout(
      () => {
        setClock(Date.now());
      },
      Math.min(2_147_483_647, Math.max(0, expiry - Date.now()))
    );
    return () => {
      clearTimeout(timer);
    };
  }, [expiry]);
  return codes;
};
