"use client";

import { AddMailboxSettingsView } from "@quieter/app/features/settings/components/add-mailbox-settings-view";
import { MailboxDetailSettingsView } from "@quieter/app/features/settings/components/mailbox-detail-settings-view";
import { MailboxesListSettingsView } from "@quieter/app/features/settings/components/mailboxes-list-settings-view";
import { SettingsPageLoading } from "@quieter/app/features/settings/components/settings-page-loading";

import { LockedTeamSettings } from "./organization-settings/team-environment";
import { useMailboxRoute } from "./use-mailbox-route";
import { useSettingsTeam } from "./use-settings-team";

export const MailboxesSettingsPanel = () => {
  const { mailboxId, mailboxView, navigateToMailbox } = useMailboxRoute();
  const { team, isTeamPending, lockedEnvironment } = useSettingsTeam();
  if (isTeamPending) {
    return <SettingsPageLoading label="Loading mailboxes" />;
  }
  if (team && lockedEnvironment) {
    return <LockedTeamSettings team={team} status={lockedEnvironment} />;
  }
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
