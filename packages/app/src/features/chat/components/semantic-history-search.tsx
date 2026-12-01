"use client";

import { ArrowLeft01Icon, Search01Icon } from "@hugeicons/core-free-icons";
import {
  SemanticSearchCoverage,
  SemanticSearchPayerNotice,
  SemanticSearchResults,
} from "@quieter/app/features/semantic-search/semantic-search-results";
import { useSemanticSearch } from "@quieter/app/features/semantic-search/use-semantic-search";
import type { SubmittedSemanticSearch } from "@quieter/app/features/semantic-search/use-semantic-search";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import { InputGroup } from "@quieter/ui/input-group";
import { WorkspaceHeader } from "@quieter/ui/workspace-section";
import { useState } from "react";
import type { SubmitEvent } from "react";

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
}: {
  active: boolean;
  mailboxId: string;
  onBack: () => void;
  onChatSelect: (chatId: string, messageId: string) => void;
}) => {
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState<SubmittedSemanticSearch | null>(
    null
  );
  const state = useSemanticSearch({
    active,
    kind: "chat",
    mailboxId,
    submitted,
  });
  const { search } = state;
  const submitSearch = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalizedQuery = query.trim();
    if (
      normalizedQuery === "" ||
      search.isFetching ||
      state.payer.data === undefined
    ) {
      return;
    }
    setSubmitted((previous) => ({
      query: normalizedQuery,
      request: (previous?.request ?? 0) + 1,
    }));
  };

  return (
    <section
      aria-label="Search conversations"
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
                onClick={() => {
                  void state.cancelSearch();
                  onBack();
                }}
                size="icon-sm"
                type="button"
                variant="ghost"
              >
                <Icon aria-hidden icon={ArrowLeft01Icon} />
              </Button>
            </IconButtonTooltip>
            <InputGroup chrome="toolbar" className="min-w-0 flex-1">
              <Input
                aria-label="Search conversations"
                chrome="attached"
                enterKeyHint="search"
                maxLength={2000}
                onChange={(event) => {
                  setQuery(event.target.value);
                }}
                placeholder="Search conversations"
                ref={focusOnMount}
                value={query}
              />
              <IconButtonTooltip label="Search">
                <Button
                  aria-label="Search"
                  className="me-1"
                  disabled={
                    query.trim() === "" ||
                    search.isFetching ||
                    state.payer.data === undefined
                  }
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
        <div className="mt-2">
          <SemanticSearchPayerNotice payer={state.payer} />
        </div>
        {state.coverage === undefined ? null : (
          <div className="mt-3">
            <SemanticSearchCoverage state={state} />
          </div>
        )}
      </WorkspaceHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <SemanticSearchResults
          idleHint="Describe what you remember, then press Enter."
          onOpen={(item) => {
            if (item.kind === "chat") {
              onChatSelect(item.chatId, item.messageId);
            }
          }}
          onRetry={() => {
            setSubmitted((previous) =>
              previous === null
                ? null
                : { ...previous, request: previous.request + 1 }
            );
          }}
          state={state}
        />
      </div>
    </section>
  );
};
