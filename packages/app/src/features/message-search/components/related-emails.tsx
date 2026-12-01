"use client";

import { Cancel01Icon } from "@hugeicons/core-free-icons";
import {
  SemanticSearchResults,
  SemanticSearchStatus,
} from "@quieter/app/features/semantic-search/semantic-search-results";
import { useSemanticSearch } from "@quieter/app/features/semantic-search/use-semantic-search";
import type { SubmittedSemanticSearch } from "@quieter/app/features/semantic-search/use-semantic-search";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { mailListRowParts } from "@quieter/ui/mail-list-row";
import { Text } from "@quieter/ui/text";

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
  const state = useSemanticSearch({
    active,
    kind: "mail",
    mailboxId,
    submitted: submitted.query === "" ? null : submitted,
  });

  return (
    <section
      aria-label="Related emails"
      className="flex min-h-0 flex-1 flex-col outline-none"
      ref={focusIfOrphaned}
      tabIndex={-1}
    >
      <div className="px-2 pb-2 @sm:px-4">
        <div className="flex min-w-0 items-center gap-2 px-3">
          <Text as="h2" className="min-w-0 flex-1" size="sm" truncate>
            Related emails
          </Text>
          <SemanticSearchStatus state={state} />
          {state.search.isFetching ? (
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
          )}
        </div>
      </div>
      <div className={cn(mailListRowParts.viewport, "px-2")}>
        <SemanticSearchResults
          activeKey={activeThreadId === null ? null : `mail:${activeThreadId}`}
          idleHint="Search for what you remember to find related emails."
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
