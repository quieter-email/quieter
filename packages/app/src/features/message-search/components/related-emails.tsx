"use client";

import { Cancel01Icon } from "@hugeicons/core-free-icons";
import {
  SemanticSearchCoverage,
  SemanticSearchPayerNotice,
  SemanticSearchResults,
} from "@quieter/app/features/semantic-search/semantic-search-results";
import { useSemanticSearch } from "@quieter/app/features/semantic-search/use-semantic-search";
import type { SubmittedSemanticSearch } from "@quieter/app/features/semantic-search/use-semantic-search";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { mailListRowParts } from "@quieter/ui/mail-list-row";
import { Text } from "@quieter/ui/text";
import { useState } from "react";

// Starting from the empty-results action unmounts the focused button, so move
// focus into the results instead of leaving it on the document body.
const focusIfOrphaned = (node: HTMLElement | null) => {
  if (
    node !== null &&
    (document.activeElement === null ||
      document.activeElement === document.body)
  ) {
    node.focus({ preventScroll: true });
  }
};

export const RelatedEmails = ({
  active,
  activeThreadId,
  mailboxId,
  onClose,
  onOpen,
  onRetry,
  submitted,
}: {
  active: boolean;
  activeThreadId: string | null;
  mailboxId: string;
  onClose: () => void;
  onOpen: (messageId: string, threadId: string) => void;
  onRetry: () => void;
  submitted: SubmittedSemanticSearch;
}) => {
  const [approved, setApproved] = useState(false);
  const state = useSemanticSearch({
    active,
    kind: "mail",
    mailboxId,
    submitted: approved && submitted.query !== "" ? submitted : null,
  });

  return (
    <section
      aria-label="Related emails"
      className="flex min-h-0 flex-1 flex-col outline-none"
      ref={focusIfOrphaned}
      tabIndex={-1}
    >
      <div className="px-2 pb-2 @sm:px-4">
        <div className="px-3">
          <SemanticSearchCoverage
            leading={
              <Text as="h2" className="min-w-0" size="sm" truncate>
                Related emails
              </Text>
            }
            state={state}
            trailing={
              state.search.isFetching ? (
                <Button
                  className="shrink-0"
                  onClick={() => {
                    void state.cancelSearch();
                    onClose();
                  }}
                  size="compact"
                  type="button"
                  variant="secondary"
                >
                  Cancel
                </Button>
              ) : (
                <IconButtonTooltip label="Close related emails">
                  <Button
                    aria-label="Close related emails"
                    className="-me-1.5 shrink-0"
                    onClick={onClose}
                    size="icon-xs"
                    type="button"
                    variant="ghost"
                  >
                    <Icon aria-hidden icon={Cancel01Icon} />
                  </Button>
                </IconButtonTooltip>
              )
            }
          />
        </div>
      </div>
      <div className={cn(mailListRowParts.viewport, "px-2")}>
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
          <SemanticSearchPayerNotice payer={state.payer} />
          {!approved && submitted.query !== "" ? (
            <Button
              disabled={state.payer.data === undefined}
              onClick={() => {
                setApproved(true);
              }}
              size="sm"
              type="button"
              variant="default"
            >
              Search once
            </Button>
          ) : null}
        </div>
        <SemanticSearchResults
          activeKey={activeThreadId === null ? null : `mail:${activeThreadId}`}
          onOpen={(item) => {
            if (item.kind === "mail") {
              onOpen(item.messageId, item.threadId);
            }
          }}
          onRetry={onRetry}
          state={state}
        />
      </div>
    </section>
  );
};
