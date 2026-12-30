"use client";

import { orpc } from "@quieter/app/lib/orpc";
import { useQueries } from "@tanstack/react-query";
import { useState } from "react";

import type { ScheduledMessage } from "../domain/demo-scheduled-messages";

export type ScheduledSentSource = {
  mailboxName?: string;
  demo: boolean;
  emailAddress?: string;
  mailboxId: string;
};

export const useScheduledSentRows = (
  sources: readonly ScheduledSentSource[] = []
) => {
  const hasSources = sources.length > 0;
  const queries = useQueries({
    queries: sources.map((source) => ({
      ...orpc.scheduledSends.list.queryOptions({
        input: { mailboxId: source.mailboxId },
      }),
      enabled: !source.demo,
      refetchInterval: (query: { state: { data?: ScheduledMessage[] } }) =>
        query.state.data?.some(
          (message) =>
            message.deliveryKind === "undo" &&
            (message.status === "preparing" ||
              message.status === "scheduled" ||
              message.status === "sending")
        ) === true
          ? 1000
          : 15_000,
    })),
  });

  const initialLoadPending =
    hasSources &&
    sources.some(
      (source, index) =>
        !source.demo &&
        queries[index]?.isPending &&
        !queries[index]?.isFetched &&
        !queries[index]?.isPaused
    );
  // Once the list has painted without scheduled rows, keep it visible even if
  // a paused request resumes later. A different set of mailboxes starts over.
  const sourcesKey = sources
    .map((source) => `${source.mailboxId}:${source.demo ? "demo" : "live"}`)
    .join("\u0000");
  const [settledSourcesKey, setSettledSourcesKey] = useState<string | null>(
    null
  );
  const initialLoadSettled = settledSourcesKey === sourcesKey;
  if (hasSources && !initialLoadPending && !initialLoadSettled) {
    setSettledSourcesKey(sourcesKey);
  }

  return {
    isPending: hasSources && initialLoadPending && !initialLoadSettled,
    queries,
  };
};
