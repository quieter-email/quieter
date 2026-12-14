"use client";

import { AddMailboxSettingsView } from "@quieter/app/features/settings/components/add-mailbox-settings-view";
import { MailboxDetailSettingsView } from "@quieter/app/features/settings/components/mailbox-detail-settings-view";
import { MailboxesListSettingsView } from "@quieter/app/features/settings/components/mailboxes-list-settings-view";

import { useMailboxRoute } from "./use-mailbox-route";

export const MailboxesSettingsPanel = () => {
  const { mailboxId, mailboxView, navigateToMailbox } = useMailboxRoute();
  if (mailboxView === "add") {
    return <AddMailboxSettingsView onNavigateToMailbox={navigateToMailbox} />;
  }
  if (mailboxId === "") {
    return (
      <MailboxesListSettingsView onNavigateToMailbox={navigateToMailbox} />
    );
  }
  return <MailboxDetailSettingsView key={mailboxId} mailboxId={mailboxId} />;
};
