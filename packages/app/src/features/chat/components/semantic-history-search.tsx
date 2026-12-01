"use client";

import { ArrowLeft01Icon, Search01Icon } from "@hugeicons/core-free-icons";
import { useAgentWorkspace } from "@quieter/app/features/chat/domain/workspace-context";
import { useMailboxSearchActions } from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import { toastError } from "@quieter/app/lib/error-toast";
import {
  formatMessageDate,
  formatMessageListDate,
} from "@quieter/app/lib/gmail/message-utils";
import { rpc } from "@quieter/app/lib/orpc";
import { SEMANTIC_MAIL_LOOKBACK_DAYS } from "@quieter/mail/search";
import { Button } from "@quieter/ui/button";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@quieter/ui/collapsible";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import { InputGroup } from "@quieter/ui/input-group";
import { Text } from "@quieter/ui/text";
import { WorkspaceHeader } from "@quieter/ui/workspace-section";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { SubmitEvent } from "react";

type SearchKind = "chat" | "mail";
type HistorySearchItem = Awaited<
  ReturnType<typeof rpc.search.history>
>["items"][number];
type SubmittedSearch = { kind: SearchKind; query: string; request: number };

// Stable identity so the field is focused once when the view opens, after the
// conversation menu that opened it has finished returning focus.
const focusOnMount = (node: HTMLInputElement | null) => {
  if (node !== null) {
    window.requestAnimationFrame(() => {
      node.focus({ preventScroll: true });
    });
  }
};

export const SemanticHistorySearch = ({
  active,
  mailboxId,
  onBack,
  onChatSelect,
  onMailOpened,
}: {
  active: boolean;
  mailboxId: string;
  onBack: () => void;
  onChatSelect: (chatId: string) => void;
  onMailOpened?: () => void;
}) => {
  const setMailboxSearch = useMailboxSearchActions();
  const workspace = useAgentWorkspace();
  const [kind, setKind] = useState<SearchKind>("chat");
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState<SubmittedSearch | null>(null);
  const search = useQuery({
    enabled: submitted !== null,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      if (submitted === null) {
        throw new Error("Submit a history search first.");
      }
      try {
        return await rpc.search.history(
          { kind: submitted.kind, mailboxId, query: submitted.query },
          { signal }
        );
      } catch (error) {
        if (!signal.aborted) {
          toastError(error, {
            boundary: "semantic-history-search",
            fallback: "Could not search your history. Try again.",
          });
        }
        throw error;
      }
    },
    queryKey: ["mailbox", mailboxId, "semantic-history", submitted],
    refetchOnMount: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: Infinity,
  });
  const preparation = useQuery({
    enabled: active && (submitted !== null || kind === "mail"),
    queryFn: async ({ signal }) =>
      await rpc.search.status({ kind, mailboxId }, { signal }),
    queryKey: ["mailbox", mailboxId, "semantic-index-status", kind],
    refetchInterval: active ? 5000 : false,
    retry: false,
  });
  const coverage =
    preparation.data !== undefined &&
    preparation.dataUpdatedAt > search.dataUpdatedAt
      ? preparation.data
      : search.data?.coverage;
  const prepareMail = useMutation({
    mutationFn: async () => await rpc.search.prepareMail({ mailboxId }),
    onError: (error) => {
      toastError(error, {
        boundary: "semantic-mail-prepare",
        fallback: "Could not prepare recent mail. Try again.",
      });
    },
    onSuccess: async () => {
      await preparation.refetch();
    },
  });
  const pausePreparation = useMutation({
    mutationFn: async () => await rpc.search.pause({ kind, mailboxId }),
    onError: (error) => {
      toastError(error, {
        boundary: "semantic-index-pause",
        fallback: "Could not stop preparation. Try again.",
      });
    },
    onSuccess: async () => {
      await preparation.refetch();
    },
  });
  const rerunSearch = () => {
    setSubmitted((previous) =>
      previous === null ? null : { ...previous, request: previous.request + 1 }
    );
  };
  const openResult = async (item: HistorySearchItem) => {
    if (item.kind === "chat") {
      onChatSelect(item.chatId);
      return;
    }
    workspace?.control.cancel();
    try {
      await setMailboxSearch(
        {
          mailbox: "inbox",
          mailboxId,
          messageId: item.messageId,
          query: "",
          threadId: item.threadId,
          view: "inbox",
          workspace: null,
        },
        { replace: false }
      );
      onMailOpened?.();
    } catch (error) {
      toastError(error, {
        boundary: "semantic-history-open-mail",
        fallback: "Could not open this email. Try again.",
      });
    }
  };
  const submitSearch = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalizedQuery = query.trim();
    if (normalizedQuery === "" || search.isFetching) {
      return;
    }
    setSubmitted((previous) => ({
      kind,
      query: normalizedQuery,
      request: (previous?.request ?? 0) + 1,
    }));
  };
  const selectKind = (nextKind: SearchKind) => {
    if (nextKind === kind) {
      return;
    }
    setKind(nextKind);
    setSubmitted(null);
  };

  const coverageReady =
    coverage !== undefined && coverage.indexedSources >= coverage.totalSources;
  const sourceLabel = kind === "mail" ? "recent" : "saved";
  let coverageLabel = "";
  let coverageDetail = "";
  if (coverage !== undefined) {
    if (coverage.totalSources === 0) {
      coverageLabel = kind === "mail" ? "No recent mail" : "Nothing to search";
      coverageDetail =
        kind === "mail"
          ? "There is no recent mail to search yet."
          : "There are no saved conversations to search yet.";
    } else if (coverageReady) {
      coverageLabel = "All ready";
    } else {
      coverageLabel = `${coverage.indexedSources} of ${coverage.totalSources} ready`;
    }
    if (coverage.totalSources > 0) {
      coverageDetail = `${coverage.indexedSources} of ${coverage.totalSources} ${sourceLabel} messages are ready to search by meaning.${
        !coverageReady && preparation.data?.active === true
          ? " The rest keeps preparing in the background."
          : ""
      }`;
    }
  }
  const canPrepareMail =
    kind === "mail" &&
    preparation.data?.canImport === true &&
    !preparation.data.importRequested;
  let searchAnnouncement = "";
  if (search.isFetching) {
    searchAnnouncement = "Searching";
  } else if (search.isError) {
    searchAnnouncement = "Search could not finish.";
  } else if (search.data !== undefined) {
    searchAnnouncement =
      search.data.items.length === 0
        ? "No matches found."
        : `${search.data.items.length} results.`;
  }
  const placeholder =
    kind === "chat" ? "Search conversations" : "Search recent mail";

  return (
    <section
      aria-label="Search conversations and mail"
      className="flex min-h-0 flex-1 flex-col"
      data-history-search
    >
      <WorkspaceHeader className="mt-0">
        <search className="block min-w-0">
          <form
            className="flex min-w-0 items-center gap-2"
            onSubmit={submitSearch}
          >
            <IconButtonTooltip label="Back to conversation">
              <Button
                aria-label="Back to conversation"
                chrome="toolbar"
                className="-ms-1.75"
                onClick={onBack}
                size="icon-sm"
                type="button"
                variant="ghost"
              >
                <Icon aria-hidden icon={ArrowLeft01Icon} />
              </Button>
            </IconButtonTooltip>
            <InputGroup chrome="toolbar" className="min-w-0 flex-1">
              <Input
                aria-label={placeholder}
                chrome="attached"
                enterKeyHint="search"
                maxLength={2000}
                onChange={(event) => {
                  setQuery(event.target.value);
                }}
                placeholder={placeholder}
                ref={focusOnMount}
                value={query}
              />
              <IconButtonTooltip label="Search">
                <Button
                  aria-label="Search"
                  className="me-1"
                  disabled={query.trim() === "" || search.isFetching}
                  pending={search.isFetching}
                  size="icon-xs"
                  type="submit"
                  variant="ghost"
                >
                  <Icon aria-hidden icon={Search01Icon} />
                </Button>
              </IconButtonTooltip>
            </InputGroup>
          </form>
        </search>
        <Collapsible key={kind}>
          <div className="mt-3 flex flex-col gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <fieldset className="flex gap-1">
                <legend className="sr-only">Search in</legend>
                {(["chat", "mail"] satisfies SearchKind[]).map((searchKind) => (
                  <Button
                    aria-pressed={kind === searchKind}
                    key={searchKind}
                    onClick={() => {
                      selectKind(searchKind);
                    }}
                    type="button"
                    variant="chip"
                  >
                    {searchKind === "chat" ? "Conversations" : "Mail"}
                  </Button>
                ))}
              </fieldset>
              {coverage === undefined ? null : (
                <div className="ms-auto">
                  <CollapsibleTrigger
                    aria-label={`Search coverage: ${coverageLabel}`}
                    variant="text"
                  >
                    {coverageLabel}
                  </CollapsibleTrigger>
                </div>
              )}
            </div>
            {kind === "mail" ? (
              <Text size="caption" tone="muted">
                Covers mail from the last {SEMANTIC_MAIL_LOOKBACK_DAYS} days.
                Use mail search for older messages.
              </Text>
            ) : null}
            {coverage === undefined ? null : (
              <CollapsiblePanel>
                <div className="flex flex-col gap-2 pt-1">
                  <Text size="caption" tone="muted">
                    {coverageDetail}
                  </Text>
                  {preparation.data?.waiting === true ? (
                    <Text size="caption" tone="muted">
                      Preparation is waiting for access or available usage. It
                      will retry automatically.
                    </Text>
                  ) : null}
                  {kind === "mail" &&
                  preparation.data?.canImport === true &&
                  preparation.data.importRequested ? (
                    <Text size="caption" tone="muted">
                      {preparation.data.importComplete
                        ? "Recent mail is prepared."
                        : "Recent mail is being prepared. Results may be incomplete."}
                    </Text>
                  ) : null}
                  {canPrepareMail ? (
                    <Text size="caption" tone="muted">
                      Preparing mail from the last {SEMANTIC_MAIL_LOOKBACK_DAYS}{" "}
                      days uses your AI balance.
                    </Text>
                  ) : null}
                  {preparation.data?.active === true ? (
                    <Text size="caption" tone="muted">
                      Pausing lets the current batch finish. Search again to
                      resume.
                    </Text>
                  ) : null}
                  {canPrepareMail || preparation.data?.active === true ? (
                    <div className="flex flex-wrap gap-2">
                      {preparation.data?.active === true ? (
                        <Button
                          disabled={pausePreparation.isPending}
                          onClick={() => {
                            pausePreparation.mutate();
                          }}
                          size="sm"
                          type="button"
                          variant="secondary"
                        >
                          Pause preparation
                        </Button>
                      ) : null}
                      {canPrepareMail ? (
                        <Button
                          disabled={prepareMail.isPending || search.isFetching}
                          onClick={() => {
                            prepareMail.mutate();
                          }}
                          pending={prepareMail.isPending}
                          pendingLabel="Starting"
                          size="sm"
                          type="button"
                          variant="secondary"
                        >
                          Prepare recent mail
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </CollapsiblePanel>
            )}
          </div>
        </Collapsible>
      </WorkspaceHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <output aria-live="polite" className="sr-only">
          {searchAnnouncement}
        </output>
        <div className="flex flex-col gap-1">
          {submitted === null ? (
            <Text className="mx-3 my-2" size="sm" tone="muted">
              Describe what you remember, then press Enter.
            </Text>
          ) : null}
          {search.isFetching ? (
            <Text className="mx-3 my-2" size="sm" tone="muted">
              Searching…
            </Text>
          ) : null}
          {search.isError && !search.isFetching ? (
            <div className="flex items-center justify-between gap-3 px-3 py-2">
              <Text size="sm" tone="muted">
                Search could not finish.
              </Text>
              <Button
                onClick={rerunSearch}
                size="compact"
                type="button"
                variant="secondary"
              >
                Try again
              </Button>
            </div>
          ) : null}
          {search.data && !search.isFetching ? (
            <>
              {search.data.coverage.complete ? null : (
                <div className="flex items-center justify-between gap-3 px-3 py-2">
                  <Text size="caption" tone="muted">
                    Some results may be missing while search is prepared.
                  </Text>
                  <Button
                    className="shrink-0"
                    onClick={rerunSearch}
                    size="compact"
                    type="button"
                    variant="secondary"
                  >
                    {coverageReady ? "Refresh" : "Keep preparing"}
                  </Button>
                </div>
              )}
              {search.data.items.length === 0 ? (
                <Text className="mx-3 my-2" size="sm" tone="muted">
                  No matches found.
                </Text>
              ) : (
                <ul className="flex flex-col gap-0.5">
                  {search.data.items.map((item) => {
                    const title = item.title.replaceAll(/\s+/gu, " ").trim();
                    const snippet = item.snippet
                      .replaceAll(/\s+/gu, " ")
                      .trim();
                    let preview = snippet;
                    if (item.kind === "mail" && title !== "") {
                      if (snippet === title) {
                        preview = "";
                      } else if (snippet.startsWith(`${title} `)) {
                        preview = snippet.slice(title.length + 1);
                      }
                    }
                    return (
                      <li
                        key={
                          item.kind === "chat"
                            ? `chat:${item.chatId}:${item.messageId}`
                            : `mail:${item.messageId}`
                        }
                      >
                        <Button
                          fullWidth
                          onClick={() => {
                            void openResult(item);
                          }}
                          size="auto"
                          type="button"
                          variant="ghost"
                        >
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="flex min-w-0 items-baseline gap-3">
                              <Text
                                as="span"
                                className="min-w-0 flex-1"
                                size="sm"
                                truncate
                              >
                                {title ||
                                  (item.kind === "chat"
                                    ? "New chat"
                                    : "Untitled mail")}
                              </Text>
                              <time
                                className="shrink-0 text-caption text-muted-fg"
                                dateTime={item.updatedAt}
                                title={formatMessageDate(
                                  { date: item.updatedAt },
                                  "full"
                                )}
                              >
                                {formatMessageListDate({
                                  date: item.updatedAt,
                                })}
                              </time>
                            </span>
                            {preview === "" ? null : (
                              <span className="line-clamp-2 text-caption font-normal text-muted-fg">
                                {preview}
                              </span>
                            )}
                          </span>
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          ) : null}
        </div>
      </div>
    </section>
  );
};
