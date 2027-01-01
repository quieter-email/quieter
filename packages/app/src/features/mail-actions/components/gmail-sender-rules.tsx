"use client";

import { MailLayoutRegion } from "@quieter/app/features/motion/mail-layout-region";
import { Button } from "@quieter/ui/button";
import { Text } from "@quieter/ui/text";

import { useGmailSenderRules } from "../domain/gmail-sender-rules";
import { ActionNotice } from "./action-notice";
import { AutomationGroup } from "./automation-group";
import type { AutomationFilters } from "./automation-group";

export const GmailSenderRules = ({
  filters,
  mailboxId,
}: {
  filters: AutomationFilters;
  mailboxId: string;
}) => {
  const { list, mutation } = useGmailSenderRules(mailboxId);
  if (list.isError) {
    return (
      <ActionNotice
        message="Could not load blocked senders."
        onRetry={() => void list.refetch()}
        pending={list.isFetching}
      />
    );
  }
  if (list.data === undefined || list.data.rules.length === 0) {
    return null;
  }
  return (
    <AutomationGroup
      description="New mail from these senders goes to Spam or Trash before mailbox rules run."
      empty={null}
      filters={filters}
      getSearchText={({ action, sender }) => `${sender} ${action} blocked`}
      isEnabled={() => true}
      items={list.data.rules}
      noun="blocked senders"
      title="Blocked senders"
    >
      {(rule) => {
        const isBlocked = rule.action === "spam";
        return (
          <MailLayoutRegion key={rule.id}>
            <div className="flex items-center gap-2.5 py-1">
              <Text className="flex-1" size="sm" title={rule.sender} truncate>
                {rule.sender}
              </Text>
              {!isBlocked && (
                <Text size="sm" tone="muted">
                  Move to Trash
                </Text>
              )}
              <Button
                aria-label={
                  isBlocked
                    ? `Unblock ${rule.sender}`
                    : `Remove Trash rule for ${rule.sender}`
                }
                disabled={mutation.isPending}
                onClick={() => {
                  mutation.mutate(rule);
                }}
                size="sm"
                variant="ghost"
              >
                {isBlocked ? "Unblock" : "Remove"}
              </Button>
            </div>
          </MailLayoutRegion>
        );
      }}
    </AutomationGroup>
  );
};
