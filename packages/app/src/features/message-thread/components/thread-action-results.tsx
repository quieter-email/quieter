"use client";

import { toastError } from "@quieter/app/lib/error-toast";
import type { MessageListItem } from "@quieter/app/lib/mail";
import { getMessagesQueryKey } from "@quieter/app/lib/mail/inbox-query/index";
import { getThreadQueryKey } from "@quieter/app/lib/mail/thread-query-keys";
import { orpc } from "@quieter/app/lib/orpc";
import type { RouterOutputs } from "@quieter/orpc";
import { Button, LinkButton } from "@quieter/ui/button";
import {
  Dialog,
  DialogBody,
  DialogCloseButton,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@quieter/ui/dialog";
import { Pill } from "@quieter/ui/pill";
import type { PillTone } from "@quieter/ui/pill";
import {
  SettingsCard,
  settingsSurfaceVariants,
} from "@quieter/ui/settings-layout";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

type ActionRun = RouterOutputs["mailAgent"]["threadResults"]["runs"][number];

const runStatus = {
  needs_attention: {
    label: "Needs attention",
    summary: "The action stopped. Review its results before running it again.",
    tone: "orange",
  },
  queued: {
    label: "Waiting",
    summary: "The action is waiting to start.",
    tone: "neutral",
  },
  running: {
    label: "Working",
    summary: "The action is working on this thread.",
    tone: "purple",
  },
  skipped: {
    label: "Skipped",
    summary: "No action was needed for this thread.",
    tone: "neutral",
  },
  succeeded: {
    label: "Completed",
    summary: "The action completed.",
    tone: "success",
  },
} satisfies Record<
  ActionRun["status"],
  { label: string; summary: string; tone: PillTone }
>;

export const ThreadActionResults = ({
  mailboxId,
  onOpenDraft,
  threadId,
  threadMessages,
}: {
  mailboxId: string;
  onOpenDraft?: (message: MessageListItem) => void;
  threadId: string;
  threadMessages: MessageListItem[];
}) => {
  const queryClient = useQueryClient();
  const target = threadMessages.findLast(
    (message) =>
      !message.draftId &&
      message.labelIds?.includes("DRAFT") !== true &&
      message.labelIds?.includes("SENT") !== true &&
      message.direction !== "outbound"
  );
  const [repeat, setRepeat] = useState<{
    from: string;
    messageId: string;
    repeatRunId: string;
    revisionId: string;
    subject: string;
  } | null>(null);
  const [invocationId, setInvocationId] = useState(() => crypto.randomUUID());
  const options = orpc.mailAgent.threadResults.queryOptions({
    input: { mailboxId, messageId: target?.id, threadId },
  });
  const query = useQuery({
    ...options,
    refetchInterval: (current) =>
      current.state.data?.runs.some(
        (run) => run.status === "queued" || run.status === "running"
      ) === true
        ? 2500
        : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
  });
  const run = useMutation({
    ...orpc.mailAgent.run.mutationOptions(),
    onError: (error) => {
      toastError(error, { boundary: "thread-action-run" });
    },
    onSuccess: async () => {
      setInvocationId(crypto.randomUUID());
      setRepeat(null);
      await queryClient.invalidateQueries({ queryKey: options.queryKey });
    },
  });
  const completedRuns = query.data?.runs
    .filter((entry) => entry.status !== "queued" && entry.status !== "running")
    .map((entry) => `${entry.id}:${entry.status}:${entry.draftId ?? ""}`)
    .join("|");

  useEffect(() => {
    if (completedRuns) {
      void queryClient.invalidateQueries({
        queryKey: getThreadQueryKey(mailboxId, threadId),
      });
      void queryClient.invalidateQueries({
        queryKey: getMessagesQueryKey(mailboxId, "drafts").slice(0, 3),
      });
    }
  }, [completedRuns, mailboxId, queryClient, threadId]);

  if (query.isError && query.data === undefined) {
    return (
      <section aria-label="Action results" className="m-3 @sm:mx-5 @sm:my-4">
        <SettingsCard variant="error">
          <p className="text-body-sm text-fg" role="alert">
            Could not load actions for this thread.
          </p>
          <Button
            onClick={() => {
              void query.refetch();
            }}
            size="sm"
            type="button"
          >
            Try again
          </Button>
        </SettingsCard>
      </section>
    );
  }

  const { data } = query;
  if (!data || (!data.activeRevisionId && data.runs.length === 0)) {
    return null;
  }
  const pending = data.runs.some(
    (entry) => entry.status === "queued" || entry.status === "running"
  );
  // The reviewed action leads because it owns the manual controls; other
  // actions follow in the order of their latest result.
  const groups: {
    key: string;
    name: string;
    runs: ActionRun[];
  }[] = data.activeRevisionId
    ? [{ key: "reviewed", name: data.activeActionName ?? "Action", runs: [] }]
    : [];
  for (const entry of data.runs) {
    const key = entry.actionId ?? "reviewed";
    const group = groups.find((candidate) => candidate.key === key);
    if (group) {
      group.runs.push(entry);
    } else {
      groups.push({ key, name: entry.actionName, runs: [entry] });
    }
  }
  const [onlyGroup] = groups.length === 1 ? groups : [];

  const renderRun = (entry: ActionRun) => {
    const status = runStatus[entry.status];
    const draftMessage = entry.draftId
      ? threadMessages.find((message) => message.draftId === entry.draftId)
      : undefined;
    return (
      <article className="space-y-2" key={entry.id}>
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone={status.tone}>{status.label}</Pill>
          <time
            className="text-caption text-muted-fg"
            dateTime={entry.createdAt.toISOString()}
          >
            {entry.createdAt.toLocaleString(undefined, {
              dateStyle: "medium",
              timeStyle: "short",
            })}
          </time>
        </div>
        <p className="text-body-sm whitespace-pre-wrap text-fg">
          {entry.summary || status.summary}
        </p>
        {entry.errorMessage ? (
          <p className="text-body-sm text-warning">{entry.errorMessage}</p>
        ) : null}
        {entry.effects.length > 0 ? (
          <ul className="space-y-2">
            {entry.effects.map((effect) => (
              <li className="space-y-1" key={effect.id}>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-body-sm text-fg">{effect.label}</p>
                  <Pill
                    tone={effect.status === "completed" ? "success" : "orange"}
                  >
                    {effect.status === "completed"
                      ? "Confirmed"
                      : "Check before retrying"}
                  </Pill>
                  {effect.url ? (
                    <LinkButton
                      rel="noreferrer"
                      size="sm"
                      target="_blank"
                      to={effect.url}
                      variant="subtle-link"
                    >
                      Open result
                    </LinkButton>
                  ) : null}
                </div>
                {effect.title ? (
                  <p className="text-body-sm text-muted-fg">{effect.title}</p>
                ) : null}
                {effect.externalId && effect.externalId !== entry.draftId ? (
                  <p className="text-caption break-all text-muted-fg">
                    Reference {effect.externalId}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {entry.draftId ? (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-caption text-muted-fg">
              A reply draft was prepared. Review it before sending.
            </p>
            {onOpenDraft && draftMessage ? (
              <Button
                onClick={() => {
                  onOpenDraft(draftMessage);
                }}
                size="sm"
                type="button"
                variant="subtle-link"
              >
                Open draft
              </Button>
            ) : null}
          </div>
        ) : null}
      </article>
    );
  };

  return (
    <section
      aria-label={onlyGroup?.name ?? "Action results"}
      className="m-3 @sm:mx-5 @sm:my-4"
    >
      <SettingsCard>
        <div className={settingsSurfaceVariants({ variant: "body" })}>
          <div className="space-y-6">
            {groups.map((group) => {
              const isActiveReviewed =
                group.key === "reviewed" && data.activeRevisionId !== null;
              return (
                <div className="space-y-3" key={group.key}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-body-sm font-medium text-fg">
                      {group.name}
                    </h2>
                    {isActiveReviewed ? (
                      <Button
                        disabled={
                          !data.canRun ||
                          !target ||
                          run.isPending ||
                          pending ||
                          (data.previousRunId !== null &&
                            data.repeatRunId === null)
                        }
                        onClick={() => {
                          const revisionId = data.activeRevisionId;
                          if (!target || !revisionId) {
                            return;
                          }
                          if (data.repeatRunId) {
                            setRepeat({
                              from: target.from ?? "Unknown sender",
                              messageId: target.id,
                              repeatRunId: data.repeatRunId,
                              revisionId,
                              subject: target.subject || "(No subject)",
                            });
                            return;
                          }
                          run.mutate({
                            invocationId,
                            mailboxId,
                            messageId: target.id,
                            revisionId,
                            threadId,
                          });
                        }}
                        pending={run.isPending}
                        pendingLabel="Starting…"
                        size="sm"
                        type="button"
                        variant={data.repeatRunId ? "secondary" : "default"}
                      >
                        {data.repeatRunId ? "Repeat action…" : "Run action"}
                      </Button>
                    ) : null}
                  </div>
                  {isActiveReviewed ? (
                    <>
                      {target && (
                        <p className="text-caption text-muted-fg">
                          Run on {target.subject || "(No subject)"} from{" "}
                          {target.from ?? "Unknown sender"}
                          {target.date &&
                            ` on ${new Date(target.date).toLocaleString()}`}
                          .
                        </p>
                      )}
                      {!target && (
                        <p className="text-caption text-muted-fg">
                          This conversation has no incoming message available
                          for this action.
                        </p>
                      )}
                      {data.repeatRunId ? (
                        <p className="text-caption text-muted-fg">
                          Review the previous results before repeating changes
                          for this message.
                        </p>
                      ) : null}
                      <Dialog
                        open={repeat !== null}
                        onOpenChange={(open) => {
                          if (!open) {
                            setRepeat(null);
                          }
                        }}
                      >
                        <DialogContent>
                          <DialogHeader>
                            <DialogTitle>Repeat this action?</DialogTitle>
                            <DialogDescription>
                              Run again on {repeat?.subject} from {repeat?.from}
                              .
                            </DialogDescription>
                          </DialogHeader>
                          <DialogBody>
                            <p className="text-body-sm text-fg">
                              This may duplicate a change or draft. Check the
                              existing results and connected accounts before
                              repeating it.
                            </p>
                          </DialogBody>
                          <DialogFooter>
                            <DialogCloseButton disabled={run.isPending}>
                              Cancel
                            </DialogCloseButton>
                            <Button
                              onClick={() => {
                                if (repeat) {
                                  run.mutate({
                                    invocationId,
                                    mailboxId,
                                    messageId: repeat.messageId,
                                    repeatRunId: repeat.repeatRunId,
                                    revisionId: repeat.revisionId,
                                    threadId,
                                  });
                                }
                              }}
                              pending={run.isPending}
                              type="button"
                            >
                              Repeat action
                            </Button>
                          </DialogFooter>
                        </DialogContent>
                      </Dialog>
                      {data.canRun ? null : (
                        <p className="text-caption text-muted-fg">
                          {data.runBlockedReason ??
                            "Review this action in Actions before running it again."}
                        </p>
                      )}
                      {group.runs.length === 0 ? (
                        <p className="text-body-sm text-muted-fg">
                          Run your active instructions on the selected message.
                        </p>
                      ) : null}
                    </>
                  ) : null}
                  <div aria-live="polite" className="space-y-4 empty:hidden">
                    {group.runs.map(renderRun)}
                  </div>
                </div>
              );
            })}
          </div>
          <p className="text-caption text-muted-fg">
            Only you can see these action results here.
          </p>
        </div>
      </SettingsCard>
    </section>
  );
};
