"use client";

import type {
  SemanticSearchItem,
  SemanticSearchState,
} from "@quieter/app/features/semantic-search/use-semantic-search";
import {
  formatMessageDate,
  formatMessageListDate,
} from "@quieter/app/lib/gmail/message-utils";
import { Button } from "@quieter/ui/button";
import { Text } from "@quieter/ui/text";

export const SemanticSearchStatus = ({
  state,
}: {
  state: SemanticSearchState;
}) => {
  const { coverage, coverageReady, indexing, kind, payer, preparation } = state;
  if (coverage === undefined) {
    return null;
  }
  const indexed = coverage.indexedSources.toLocaleString();
  const total = coverage.totalSources.toLocaleString();
  let status = `Indexing ${indexed} of ${total}`;
  if (preparation.data?.paused === true) {
    status = `Indexing paused, ${indexed} of ${total} indexed`;
  } else if (preparation.data?.waiting === true) {
    status = "Indexing will retry";
  } else if (coverageReady && preparation.data?.complete !== false) {
    if (coverage.totalSources === 0) {
      status = "Nothing to search yet";
    } else {
      status = kind === "mail" ? "All mail indexed" : "All indexed";
    }
  } else if (preparation.data?.active === false) {
    status = `${indexed} of ${total} indexed`;
  } else if (coverage.totalSources === 0) {
    status = "Indexing…";
  }
  const action = preparation.data?.paused === true ? "resume" : "pause";
  return (
    <div className="flex shrink-0 items-center gap-2">
      <Text size="caption" tone="muted">
        {status}
      </Text>
      {preparation.data !== undefined && (
        <Button
          disabled={
            indexing.isPending ||
            (action === "resume" && payer.data === undefined)
          }
          onClick={() => {
            indexing.mutate(action);
          }}
          size="xs"
          type="button"
          variant="ghost"
        >
          {action === "pause" ? "Pause indexing" : "Resume indexing"}
        </Button>
      )}
    </div>
  );
};

export const SemanticSearchResults = ({
  activeKey = null,
  idleHint,
  onOpen,
  onRetry,
  state,
}: {
  activeKey?: string | null;
  idleHint?: string;
  onOpen: (item: SemanticSearchItem) => void;
  onRetry: () => void;
  state: SemanticSearchState;
}) => {
  const { kind, payer, preparation, search } = state;
  const isUnavailable =
    payer.data === undefined && payer.isError && !payer.isFetching;
  const importPending =
    preparation.data?.importRequested === true &&
    !preparation.data.importComplete;
  let announcement = "";
  if (isUnavailable) {
    announcement = "Search is unavailable right now.";
  } else if (search.isFetching) {
    announcement = kind === "mail" ? "Finding related emails" : "Searching";
  } else if (search.isError) {
    announcement = "Search could not finish.";
  } else if (search.data !== undefined) {
    const count = search.data.items.length;
    if (count === 0) {
      announcement = "No matches found.";
    } else if (count === 1) {
      announcement = search.data.truncated ? "Top result shown." : "1 result.";
    } else {
      announcement = search.data.truncated
        ? `Top ${count} results shown.`
        : `${count} results.`;
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <output aria-live="polite" className="sr-only">
        {announcement}
      </output>
      {isUnavailable ? (
        <div className="flex items-center justify-between gap-3 px-3 py-2">
          <Text size="sm" tone="muted">
            Search is unavailable right now.
          </Text>
          <Button
            onClick={() => {
              void payer.refetch();
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            Try again
          </Button>
        </div>
      ) : null}
      {idleHint !== undefined &&
      !isUnavailable &&
      !search.isFetched &&
      !search.isFetching ? (
        <Text className="mx-3 my-2" size="sm" tone="muted">
          {idleHint}
        </Text>
      ) : null}
      {search.isFetching ? (
        <Text className="mx-3 my-2" size="sm" tone="muted">
          {kind === "mail" ? "Finding related emails…" : "Searching…"}
        </Text>
      ) : null}
      {search.isError && !search.isFetching ? (
        <div className="flex items-center justify-between gap-3 px-3 py-2">
          <Text size="sm" tone="muted">
            Search could not finish.
          </Text>
          <Button onClick={onRetry} size="sm" type="button" variant="secondary">
            Try again
          </Button>
        </div>
      ) : null}
      {search.data && !search.isFetching ? (
        <>
          {search.data.truncated ? (
            <Text className="mx-3 my-2" size="caption" tone="muted">
              {search.data.items.length === 1
                ? "Showing the top match."
                : `Showing the top ${search.data.items.length} matches.`}{" "}
              Use more specific terms to narrow your search.
            </Text>
          ) : null}
          {search.data.items.length === 0 ? (
            <div className="mx-3 my-2 flex flex-col gap-0.5">
              <Text size="sm" tone="muted">
                {kind === "mail"
                  ? "No related emails found."
                  : "No matches found."}
              </Text>
              {kind === "mail" &&
              (!search.data.coverage.complete || importPending) ? (
                <Text size="caption" tone="muted">
                  Some emails aren&apos;t searchable yet.
                </Text>
              ) : null}
            </div>
          ) : (
            <ul className="flex flex-col gap-0.5">
              {search.data.items.map((item) => {
                const title = item.title.replaceAll(/\s+/gu, " ").trim();
                const snippet = item.snippet.replaceAll(/\s+/gu, " ").trim();
                let preview = snippet;
                if (item.kind === "mail" && title !== "") {
                  if (snippet === title) {
                    preview = "";
                  } else if (snippet.startsWith(`${title} `)) {
                    preview = snippet.slice(title.length + 1);
                  }
                }
                const key =
                  item.kind === "chat"
                    ? `chat:${item.chatId}:${item.messageId}`
                    : `mail:${item.threadId}`;
                return (
                  <li key={key}>
                    <Button
                      aria-current={activeKey === key ? "true" : undefined}
                      fullWidth
                      onClick={() => {
                        onOpen(item);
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
                                : "(No subject)")}
                          </Text>
                          <time
                            className="shrink-0 text-caption text-muted-fg"
                            dateTime={item.updatedAt}
                            title={formatMessageDate(
                              { date: item.updatedAt },
                              "full"
                            )}
                          >
                            {formatMessageListDate({ date: item.updatedAt })}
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
  );
};
