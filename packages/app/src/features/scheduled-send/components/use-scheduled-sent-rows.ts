"use client";

import { orpc } from "@quieter/app/lib/orpc";
import { useQueries } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";

import type { ScheduledMessage } from "../domain/demo-scheduled-messages";
import type { ScheduledSentRows as ScheduledSentRowsView } from "./scheduled-sent-rows";

export type ScheduledSentSource = {
  badge?: ReactNode;
  demo: boolean;
  emailAddress?: string;
  mailboxId: string;
};

type ScheduledRowsComponent = typeof ScheduledSentRowsView;

type ScheduledRowsModule =
  | { kind: "ready"; component: ScheduledRowsComponent }
  | { kind: "error"; error: unknown };

let loadedRowsComponent: ScheduledRowsComponent | undefined;

export const useScheduledSentRows = (
  sources: readonly ScheduledSentSource[] = []
) => {
  const hasSources = sources.length > 0;
  const [module, setModule] = useState<ScheduledRowsModule | null>(() =>
    loadedRowsComponent === undefined
      ? null
      : { component: loadedRowsComponent, kind: "ready" }
  );
  const component = module?.kind === "ready" ? module.component : undefined;
  useEffect((): (() => void) | undefined => {
    if (!hasSources || component !== undefined) {
      return undefined;
    }
    let active = true;
    const load = async () => {
      try {
        const { ScheduledSentRows } = await import("./scheduled-sent-rows");
        loadedRowsComponent = ScheduledSentRows;
        if (active) {
          setModule({ component: ScheduledSentRows, kind: "ready" });
        }
      } catch (error) {
        if (active) {
          setModule({ error, kind: "error" });
        }
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [hasSources, component]);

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
    (component === undefined ||
      sources.some(
        (source, index) =>
          !source.demo &&
          queries[index]?.isPending &&
          !queries[index]?.isFetched &&
          !queries[index]?.isPaused
      ));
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

  if (hasSources && module?.kind === "error") {
    throw module.error;
  }

  return {
    component,
    isPending: hasSources && initialLoadPending && !initialLoadSettled,
    queries,
  };
};
