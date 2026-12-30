import { mailboxesQueryOptions } from "@quieter/app/lib/mailboxes-query";
import { useOrderedOrganizations } from "@quieter/app/lib/use-ordered-organizations";
import { useQuery } from "@tanstack/react-query";
import { useSearch } from "@tanstack/react-router";

import { lockedTeamEnvironment } from "./organization-settings/team-environment";
import { useMailboxRoute } from "./use-mailbox-route";

export const useSettingsTeam = () => {
  const { organizationId, mailboxId } = useMailboxRoute();
  // Without a chosen team, settings follow the page behind the dialog.
  const workspace = useSearch({
    select: (search) => ({
      mailboxId: search.mailboxId,
      organizationId: search.organizationId,
    }),
    strict: false,
    structuralSharing: true,
  });
  const organizationsState = useOrderedOrganizations();
  const { data, isPending: areMailboxesPending } = useQuery(
    mailboxesQueryOptions()
  );
  const organizations = organizationsState.data ?? [];
  const mailboxes = data?.groups.flatMap((group) => group.mailboxes) ?? [];
  const mailbox = mailboxes.find((item) => item.id === mailboxId);
  const contextMailboxId = workspace.mailboxId ?? data?.defaultMailboxId;
  const contextMailbox = mailboxes.find((item) => item.id === contextMailboxId);
  const selectedId =
    mailbox?.organizationId ||
    organizationId ||
    workspace.organizationId ||
    contextMailbox?.organizationId ||
    organizations[0]?.id ||
    "";
  return {
    isTeamPending:
      (organizationsState.isPending && organizations.length === 0) ||
      areMailboxesPending,
    lockedEnvironment: lockedTeamEnvironment(
      data?.groups.find((group) => group.organizationId === selectedId)
        ?.environment
    ),
    organizations,
    organizationsState,
    team: organizations.find((organization) => organization.id === selectedId),
    teamId: selectedId,
  };
};
