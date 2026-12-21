"use client";

import { Add01Icon } from "@hugeicons/core-free-icons";
import { LoadingState } from "@quieter/app/components/loading-page";
import { ActionEditorDialog } from "@quieter/app/features/mail-actions/components/action-composer";
import type { ActionEditorTarget } from "@quieter/app/features/mail-actions/components/action-composer";
import { AutomationGroup } from "@quieter/app/features/mail-actions/components/automation-group";
import type { AutomationFilters } from "@quieter/app/features/mail-actions/components/automation-group";
import { MailActionRow } from "@quieter/app/features/mail-actions/components/mail-action-row";
import { ReviewedActionDialog } from "@quieter/app/features/mail-actions/components/reviewed-action-editor";
import {
  describeTrigger,
  getActionGate,
  summaryOnlyReason,
} from "@quieter/app/features/mail-actions/domain/action-capabilities";
import type { MailActionList } from "@quieter/app/features/mail-actions/domain/action-capabilities";
import { describeActionRestrictions } from "@quieter/app/features/mail-actions/domain/action-restrictions";
import { orpc } from "@quieter/app/lib/orpc";
import { isManagedSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { Text } from "@quieter/ui/text";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import { useRef, useState } from "react";
import type { ReactNode } from "react";

import { actionAccessLost, ActionNotice } from "./action-notice";

const TITLE_POLL_MS = 2000;
const TITLE_POLL_WINDOW_MS = 60_000;
const RUN_POLL_MS = 5000;

// The demo inbox lets people try the editor without saving or running.
const sandboxList: MailActionList = {
  actions: [],
  automationEnabled: false,
  availability: {
    allowed: false,
    message: "AI automation is disabled in this environment.",
    reason: "environment_disabled",
  },
  canManage: true,
  canSaveDraft: true,
  shared: false,
};

export const MailActionsWorkspace = ({
  filters,
  mailboxId,
}: {
  filters: AutomationFilters;
  mailboxId: string;
}) => {
  const queryClient = useQueryClient();
  const returnTo = useLocation({ select: (location) => location.href });
  // Titles arrive shortly after a save; poll only for a bounded window.
  const titlePollUntil = useRef<number | null>(null);
  const [editor, setEditor] = useState<ActionEditorTarget | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const listOptions = orpc.mailAgent.list.queryOptions({
    input: { mailboxId },
  });
  const query = useQuery({
    ...listOptions,
    ...(isManagedSandboxMailboxId(mailboxId) && {
      queryFn: () => sandboxList,
    }),
    refetchInterval: ({ state }) => {
      const actions = state.data?.actions ?? [];
      titlePollUntil.current ??= Date.now() + TITLE_POLL_WINDOW_MS;
      if (
        actions.some((action) => action.titlePending) &&
        Date.now() < titlePollUntil.current
      ) {
        return TITLE_POLL_MS;
      }
      return actions.some(
        (action) =>
          action.status?.status === "queued" ||
          action.status?.status === "running"
      )
        ? RUN_POLL_MS
        : false;
    },
  });
  const list = query.data;
  const retry = () => {
    void query.refetch();
  };
  const loadFailed = query.isLoadingError || actionAccessLost(query.error);

  let description =
    "Summaries, reply drafts, and actions that run on new mail.";
  let action: ReactNode = null;
  if (list && !loadFailed) {
    const gate = getActionGate(list);
    const summaryOnly = summaryOnlyReason(list);
    if (!list.canManage) {
      description = "Only people who manage this inbox can change these.";
    } else if (gate) {
      description = gate.message;
    } else if (summaryOnly) {
      description = `You can summarize mail and extract details here. ${summaryOnly}`;
    } else {
      description =
        "Only you manage these. Each run uses your team’s AI balance. Actions run independently.";
    }
    if (list.canManage && (gate?.kind === "plan" || gate?.kind === "balance")) {
      action = (
        <Button
          nativeButton={false}
          render={
            <Link search={{ from: returnTo, tab: "billing" }} to="/settings" />
          }
          size="sm"
          variant="secondary"
        >
          {gate.kind === "plan" ? "View plans" : "View usage"}
        </Button>
      );
    } else if (list.canManage) {
      action = (
        <Button
          onClick={() => {
            setEditor({ kind: "add" });
          }}
          size="sm"
          type="button"
          variant={list.actions.length === 0 && !gate ? "default" : "secondary"}
        >
          <Icon aria-hidden icon={Add01Icon} />
          New AI action
        </Button>
      );
    }
  }

  let empty: ReactNode;
  if (query.isPending) {
    empty = <LoadingState label="Loading AI actions" />;
  } else if (loadFailed) {
    empty = (
      <ActionNotice
        message="Could not load AI actions."
        onRetry={retry}
        pending={query.isFetching}
      />
    );
  } else {
    empty = (
      <div className="py-2">
        <Text size="sm" tone="muted">
          No AI actions yet.
        </Text>
      </div>
    );
  }

  return (
    <>
      <ActionNotice
        message={
          query.isRefetchError && !loadFailed
            ? "Could not refresh AI actions. Showing the last saved list."
            : null
        }
        onRetry={retry}
        pending={query.isFetching}
      />
      <AutomationGroup
        action={action}
        description={description}
        empty={empty}
        filters={filters}
        getSearchText={(item) =>
          [
            item.title,
            item.instruction,
            ...item.restrictions.senderAddresses,
            item.trigger.kind === "mail_received"
              ? describeActionRestrictions(item.restrictions)
              : describeTrigger(item.trigger),
          ].join(" ")
        }
        isEnabled={(item) => item.enabled}
        items={list && !loadFailed ? list.actions : []}
        noun="AI actions"
        title="My AI actions"
      >
        {(item) =>
          list ? (
            <MailActionRow
              action={item}
              key={item.id}
              list={list}
              mailboxId={mailboxId}
              onEdit={() => {
                setEditor({ action: item, kind: "edit" });
              }}
              onReview={() => {
                setReviewing(true);
              }}
            />
          ) : null
        }
      </AutomationGroup>
      {editor && list ? (
        <ActionEditorDialog
          key={editor.kind === "edit" ? editor.action.id : "add"}
          latest={
            editor.kind === "edit"
              ? list.actions.find(({ id }) => id === editor.action.id)
              : undefined
          }
          list={list}
          mailboxId={mailboxId}
          onClose={() => {
            setEditor(null);
          }}
          onSaved={() => {
            titlePollUntil.current = Date.now() + TITLE_POLL_WINDOW_MS;
          }}
          target={editor}
        />
      ) : null}
      {reviewing ? (
        <ReviewedActionDialog
          mailboxId={mailboxId}
          onClose={() => {
            setReviewing(false);
            void queryClient.invalidateQueries({
              queryKey: listOptions.queryKey,
            });
          }}
        />
      ) : null}
    </>
  );
};
