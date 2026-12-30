import { mailboxesQueryOptions } from "@quieter/app/lib/mailboxes-query";
import { useOrderedOrganizations } from "@quieter/app/lib/use-ordered-organizations";
import { useQuery } from "@tanstack/react-query";

import { lockedTeamEnvironment } from "./organization-settings/team-environment";
import { useMailboxRoute } from "./use-mailbox-route";

export const useSettingsTeam = () => {
  const { organizationId, mailboxId, from = "/" } = useMailboxRoute();
  const organizationsState = useOrderedOrganizations();
  const { data, isPending: areMailboxesPending } = useQuery(
    mailboxesQueryOptions()
  );
  const organizations = organizationsState.data ?? [];
  const mailbox = data?.groups
    .flatMap((group) => group.mailboxes)
    .find((item) => item.id === mailboxId);
  const contextMailboxId =
    new URL(from, "http://localhost").searchParams.get("mailboxId") ??
    data?.defaultMailboxId;
  const contextMailbox = data?.groups
    .flatMap((group) => group.mailboxes)
    .find((item) => item.id === contextMailboxId);
  const selectedId =
    mailbox?.organizationId ||
    organizationId ||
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
