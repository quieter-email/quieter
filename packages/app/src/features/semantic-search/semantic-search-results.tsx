"use client";

import type {
  SemanticSearchItem,
  SemanticSearchState,
} from "@quieter/app/features/semantic-search/use-semantic-search";
import {
  formatMessageDate,
  formatMessageListDate,
} from "@quieter/app/lib/gmail/message-utils";
import {
  SEMANTIC_MAIL_BACKFILL_DAYS,
  SEMANTIC_MAIL_BACKFILL_MAX_MESSAGES,
} from "@quieter/mail/search";
import { Button } from "@quieter/ui/button";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@quieter/ui/collapsible";
import { Text } from "@quieter/ui/text";
import type { ReactNode } from "react";

export const SemanticSearchPayerNotice = ({
  payer,
}: {
  payer: SemanticSearchState["payer"];
}) => {
  let notice = "Checking AI balance…";
  if (payer.isError) {
    notice = "AI balance information is unavailable.";
  } else if (payer.data?.payer === "unlimited") {
    notice = "Search is included with your plan.";
  } else if (payer.data !== undefined) {
    const balance =
      payer.data.payer === "account"
        ? "personal"
        : (payer.data.teamName ?? "team");
    notice = `Search can use included ${balance} AI balance.`;
  }
  return (
    <Text size="caption" tone="muted">
      {notice}
    </Text>
  );
};

export const SemanticSearchCoverage = ({
  leading,
  state,
  trailing,
}: {
  leading?: ReactNode;
  state: SemanticSearchState;
  trailing?: ReactNode;
}) => {
  const {
    coverage,
    coverageReady,
    isImportingMail,
    isLimitedToSavedMail,
    kind,
    pausePreparation,
    preparation,
    prepare,
    payer,
  } = state;
  let coverageLabel = "";
  let coverageDetail = "";
  if (coverage !== undefined) {
    if (coverage.totalSources === 0) {
      coverageLabel =
        kind === "mail" ? "No mail to prepare" : "Nothing to search";
      coverageDetail =
        kind === "mail"
          ? "There are no emails in this preparation window."
          : "There are no saved conversations to search yet.";
    } else {
      if (coverageReady) {
        coverageLabel = kind === "mail" ? "Preparation complete" : "All ready";
      } else {
        coverageLabel = `${coverage.indexedSources} of ${coverage.totalSources} ready`;
      }
      let sourceLabel = "saved messages";
      if (kind === "mail") {
        sourceLabel = isLimitedToSavedMail
          ? "saved emails in this preparation window"
          : "emails in this preparation window";
      }
      coverageDetail = `${coverage.indexedSources} of ${coverage.totalSources} ${sourceLabel} are ready to search.${
        !coverageReady && preparation.data?.active === true
          ? " The rest keeps preparing in the background."
          : ""
      }`;
    }
    if (kind === "mail" && isLimitedToSavedMail) {
      if (isImportingMail) {
        coverageLabel = "Preparing mail";
      } else if (coverage.totalSources === 0) {
        coverageLabel = "No saved mail to prepare";
      } else if (coverageReady) {
        coverageLabel = "Saved mail prepared";
      }
    }
  }
  const isPreparing = preparation.data?.active === true;
  const canImport =
    preparation.data?.canImport === true && !preparation.data.importComplete;
  const canStart =
    payer.data !== undefined &&
    preparation.data !== undefined &&
    (!isPreparing || (coverageReady && !isImportingMail));
  const backfillLimitReached = preparation.data?.backfillLimitReached;
  const backfillLimit =
    SEMANTIC_MAIL_BACKFILL_MAX_MESSAGES.toLocaleString("en-US");

  return (
    <Collapsible>
      <div className="flex flex-col gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {leading}
          {coverage === undefined ? null : (
            <div className="ms-auto shrink-0">
              <CollapsibleTrigger
                aria-label={`Search coverage: ${coverageLabel}`}
                variant="text"
              >
                {coverageLabel}
              </CollapsibleTrigger>
            </div>
          )}
          {trailing}
        </div>
        {kind === "mail" ? (
          <Text size="caption" tone="muted">
            {isLimitedToSavedMail
              ? "Searches saved mail, including older emails already prepared for search."
              : "Includes older emails already prepared for search."}{" "}
            Regular search can find other messages.
          </Text>
        ) : null}
        {coverage === undefined ? null : (
          <CollapsiblePanel>
            <div className="flex flex-col gap-2 pt-1">
              <Text size="caption" tone="muted">
                {coverageDetail}
              </Text>
              {kind === "mail" ? (
                <Text size="caption" tone="muted">
                  {backfillLimitReached === true
                    ? `This backfill reached its ${backfillLimit}-email limit.`
                    : `Backfills prepare up to ${backfillLimit} emails from the ${SEMANTIC_MAIL_BACKFILL_DAYS} days before they start.`}
                </Text>
              ) : null}
              {preparation.data?.waiting === true ? (
                <Text size="caption" tone="muted">
                  Preparation is waiting for access or available usage. It will
                  retry automatically.
                </Text>
              ) : null}
              {kind === "mail" &&
              preparation.data?.canImport === true &&
              preparation.data.importRequested ? (
                <Text size="caption" tone="muted">
                  {preparation.data.importComplete
                    ? "Gmail backfill finished."
                    : "Recent mail is being prepared. Results may be incomplete."}
                </Text>
              ) : null}
              {preparation.data?.paused === true ? (
                <Text size="caption" tone="muted">
                  Preparation is paused. Resume to continue from the saved
                  checkpoint.
                </Text>
              ) : null}
              {payer.data === undefined ? null : (
                <Text size="caption" tone="muted">
                  Preparation runs in background batches and can use included AI
                  balance. A batch that has started may finish after you pause.
                </Text>
              )}
              <div className="flex flex-wrap gap-2">
                {isPreparing ? (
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
                {canStart ? (
                  <Button
                    disabled={prepare.isPending || pausePreparation.isPending}
                    onClick={() => {
                      prepare.mutate(false);
                    }}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    {preparation.data?.paused
                      ? "Resume preparation"
                      : "Prepare saved history"}
                  </Button>
                ) : null}
                {canImport &&
                !isImportingMail &&
                payer.data !== undefined &&
                preparation.data?.importRequested === false ? (
                  <Button
                    disabled={prepare.isPending || pausePreparation.isPending}
                    onClick={() => {
                      prepare.mutate(true);
                    }}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Prepare recent mail
                  </Button>
                ) : null}
              </div>
            </div>
          </CollapsiblePanel>
        )}
      </div>
    </Collapsible>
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
  const { coverage, coverageReady, isImportingMail, kind, search } = state;
  const snapshot = search.data?.coverage;
  const hasNewMailToSearch =
    kind === "mail" &&
    snapshot !== undefined &&
    coverage !== undefined &&
    coverage.indexedSources > snapshot.indexedSources;
  const mayHaveMoreResults =
    snapshot?.complete === false || isImportingMail || hasNewMailToSearch;
  let coverageNotice =
    "Some related results may be missing until search preparation is complete.";
  if (kind === "mail") {
    coverageNotice = hasNewMailToSearch
      ? "More recent emails are ready to search."
      : "Some related emails may be missing until search preparation is complete.";
  }
  let announcement = "";
  if (search.isFetching) {
    announcement = kind === "mail" ? "Finding related emails" : "Searching";
  } else if (search.isError) {
    announcement = "Search could not finish.";
  } else if (search.data !== undefined) {
    if (search.data.items.length === 0) {
      announcement = "No matches found.";
    } else {
      announcement = search.data.truncated
        ? `Top ${search.data.items.length} results shown.`
        : `${search.data.items.length} results.`;
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <output aria-live="polite" className="sr-only">
        {announcement}
      </output>
      {idleHint !== undefined && !search.isFetched && !search.isFetching ? (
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
          <Button
            onClick={onRetry}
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
          {search.data.truncated ? (
            <Text className="mx-3 my-2" size="caption" tone="muted">
              Showing the top {search.data.items.length} matches. Use more
              specific terms to narrow your search.
            </Text>
          ) : null}
          {mayHaveMoreResults ? (
            <div className="flex items-center justify-between gap-3 px-3 py-2">
              <Text size="caption" tone="muted">
                {coverageNotice}
              </Text>
              <Button
                className="shrink-0"
                onClick={onRetry}
                size="compact"
                type="button"
                variant="secondary"
              >
                {coverageReady || hasNewMailToSearch
                  ? "Refresh"
                  : "Keep preparing"}
              </Button>
            </div>
          ) : null}
          {search.data.items.length === 0 ? (
            <Text className="mx-3 my-2" size="sm" tone="muted">
              {kind === "mail"
                ? "No related emails found."
                : "No matches found."}
            </Text>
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
