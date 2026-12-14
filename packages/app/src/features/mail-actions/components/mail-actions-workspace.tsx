"use client";

import { LoadingState } from "@quieter/app/components/loading-page";
import { ActionComposer } from "@quieter/app/features/mail-actions/components/action-composer";
import { MailActionRow } from "@quieter/app/features/mail-actions/components/mail-action-row";
import type { MailActionList } from "@quieter/app/features/mail-actions/components/mail-action-row";
import { ALL_MAIL_RESTRICTIONS } from "@quieter/app/features/mail-actions/domain/action-restrictions";
import { MailSubviewHeader } from "@quieter/app/features/mailbox/components/mail-subview-header";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import { isManagedSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import { Text } from "@quieter/ui/text";
import { WorkspaceHeader } from "@quieter/ui/workspace-section";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { actionAccessLost, ActionNotice } from "./action-notice";

const TITLE_POLL_MS = 2000;
const TITLE_POLL_WINDOW_MS = 60_000;
const RUN_POLL_MS = 5000;

export const MailActionsWorkspace = ({
  mailboxId,
  onOpenSidebar,
}: {
  mailboxId: string;
  onOpenSidebar: () => void;
}) => {
  const queryClient = useQueryClient();
  // Titles arrive shortly after a save; poll only for a bounded window.
  const titlePollUntil = useRef<number | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  // A retry of the same failed Add reuses its id so the server can dedupe a
  // save whose response was lost.
  const pendingCreate = useRef<{ key: string; requestId: string } | null>(null);
  const listOptions = orpc.mailAgent.list.queryOptions({
    input: { mailboxId },
  });
  const query = useQuery({
    ...listOptions,
    ...(isManagedSandboxMailboxId(mailboxId) && {
      queryFn: () => ({
        actions: [],
        automationEnabled: false,
        canManage: true,
      }),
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
  const extendTitlePolling = () => {
    titlePollUntil.current = Date.now() + TITLE_POLL_WINDOW_MS;
  };
  const create = useMutation({
    ...orpc.mailAgent.create.mutationOptions(),
    onError: (error) => {
      toastError(error, { boundary: "mail-action-create" });
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: listOptions.queryKey });
    },
    onSuccess: ({ id }) => {
      extendTitlePolling();
      setCreatedId(id);
    },
  });
  const data: MailActionList | undefined = query.data;
  const canManage = data?.canManage ?? false;
  const automationEnabled = data?.automationEnabled !== false;
  const created = data?.actions.find((action) => action.id === createdId);
  const actions = created
    ? [created, ...(data?.actions ?? []).filter((action) => action !== created)]
    : (data?.actions ?? []);

  const retry = () => {
    void query.refetch();
  };
  let content;
  if (query.isPending) {
    content = <LoadingState label="Loading actions" />;
  } else if (query.isLoadingError || actionAccessLost(query.error)) {
    content = (
      <ActionNotice
        message="Could not load actions."
        onRetry={retry}
        pending={query.isFetching}
      />
    );
  } else {
    content = (
      <div className="space-y-2">
        <ActionNotice
          message={
            query.isRefetchError
              ? "Could not refresh actions. Showing the last saved list."
              : null
          }
          onRetry={retry}
          pending={query.isFetching}
        />
        {!automationEnabled && (
          <Text as="p" className="mx-3.5 my-2" size="sm" tone="muted">
            Automation is disabled. You can try the editor, but you can’t add or
            run actions here.
          </Text>
        )}
        {canManage ? (
          <ActionComposer
            canDictate={automationEnabled}
            canSaveInstruction={automationEnabled}
            initialRestrictions={ALL_MAIL_RESTRICTIONS}
            mailboxId={mailboxId}
            mode="add"
            onSubmit={async ({ instruction, restrictions }) => {
              const key = JSON.stringify([
                mailboxId,
                instruction,
                restrictions,
              ]);
              if (pendingCreate.current?.key !== key) {
                pendingCreate.current = { key, requestId: crypto.randomUUID() };
              }
              try {
                await create.mutateAsync({
                  instruction,
                  mailboxId,
                  requestId: pendingCreate.current.requestId,
                  restrictions,
                });
                pendingCreate.current = null;
                return true;
              } catch {
                return false;
              }
            }}
            pending={create.isPending}
          />
        ) : (
          <div className="px-3.5 py-2">
            <Text as="p" size="sm" tone="muted">
              You can see the actions in this inbox. Changing them needs
              permission to manage it.
            </Text>
          </div>
        )}
        {actions.length === 0 ? (
          <div className="space-y-1 px-3.5 py-2">
            <Text as="p" size="sm">
              Actions handle new mail as it arrives.
            </Text>
            <Text as="p" size="sm" tone="muted">
              Summaries appear at the top of the email. Reply drafts go to
              Drafts for you to review.
            </Text>
          </div>
        ) : (
          <ul aria-label="Actions" className="space-y-1 py-1">
            {actions.map((action) => (
              <MailActionRow
                action={action}
                automationEnabled={automationEnabled}
                canManage={canManage}
                key={action.id}
                mailboxId={mailboxId}
                onEdited={extendTitlePolling}
              />
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <>
      <WorkspaceHeader>
        <MailSubviewHeader onOpenSidebar={onOpenSidebar} title="Actions" />
      </WorkspaceHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">{content}</div>
    </>
  );
};
