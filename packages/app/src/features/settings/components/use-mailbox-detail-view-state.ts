import { managedMailboxSettingsQueryOptions } from "@quieter/app/features/settings/components/managed-mailbox-settings-query";
import { organizationDivisionsQueryOptions } from "@quieter/app/features/settings/components/organization-settings/divisions-query";
import {
  fullOrganizationQueryOptions,
  hasOrganizationRole,
} from "@quieter/app/features/settings/components/organization-settings/domain";
import { useMailboxDetailMutations } from "@quieter/app/features/settings/components/use-mailbox-detail-mutations";
import {
  hasOrganizationAiAccess,
  userBillingQueryOptions,
} from "@quieter/app/features/settings/domain/billing";
import { authClient } from "@quieter/app/lib/auth";
import { mailboxesQueryOptions } from "@quieter/app/lib/mailboxes-query";
import { orpc } from "@quieter/app/lib/orpc";
import { useOrderedOrganizations } from "@quieter/app/lib/use-ordered-organizations";
import { useQuery } from "@tanstack/react-query";

const findMailboxGroup = (
  groups: { mailboxes: { id: string }[]; name: string }[],
  mailboxId: string
) =>
  groups.find((group) =>
    group.mailboxes.some((mailbox) => mailbox.id === mailboxId)
  );

const useManagedMailboxManagerData = (
  organizationId: string,
  mailboxId: string,
  enabled: boolean,
  viewerUserId: string | undefined
) => {
  const { data: detailManagedOrganization, isPending: isOrganizationPending } =
    useQuery({
      ...fullOrganizationQueryOptions(organizationId),
      enabled,
    });
  const { data: detailManagedDivisionsData, isPending: areDivisionsPending } =
    useQuery({
      ...organizationDivisionsQueryOptions(organizationId),
      enabled,
    });
  const managedMailboxQuery = useQuery({
    ...managedMailboxSettingsQueryOptions(mailboxId),
    enabled,
  });
  const viewerMember = detailManagedOrganization?.members.find(
    (member) => member.userId === viewerUserId
  );
  const canMakeMailboxPrivate =
    viewerMember !== undefined &&
    (hasOrganizationRole(viewerMember.role, "owner") ||
      hasOrganizationRole(viewerMember.role, "admin"));

  return {
    canMakeMailboxPrivate,
    detailManagedDivisions: detailManagedDivisionsData?.divisions ?? [],
    detailManagedMembers: detailManagedOrganization?.members ?? [],
    isManagedDataPending:
      enabled &&
      (isOrganizationPending ||
        areDivisionsPending ||
        managedMailboxQuery.isPending),
    managedMailboxQuery,
  };
};

export const useMailboxDetailViewState = (mailboxId: string) => {
  const organizations = useOrderedOrganizations().data ?? [];
  const session = authClient.useSession().data;
  const placementItems = organizations.map((organization) => ({
    label: organization.name,
    value: organization.id,
  }));
  const { data: mailboxesData, isPending: areMailboxesPending } = useQuery(
    mailboxesQueryOptions()
  );
  const { data: billing, isSuccess: isBillingSuccess } = useQuery(
    userBillingQueryOptions()
  );
  const groups = mailboxesData?.groups ?? [];
  const mailboxes = groups.flatMap((group) => group.mailboxes);
  const selectedMailbox =
    mailboxes.find((mailbox) => mailbox.id === mailboxId) ?? null;
  const hasActions =
    selectedMailbox?.provider === "gmail" ||
    selectedMailbox?.provider === "managed";
  const actionsQuery = useQuery({
    ...orpc.mailAgent.get.queryOptions({ input: { mailboxId } }),
    enabled: hasActions,
  });
  const isManagedManager =
    selectedMailbox?.provider === "managed" &&
    selectedMailbox.grantRole === "manager";
  const managedOrganizationId =
    selectedMailbox?.provider === "managed"
      ? selectedMailbox.organizationId
      : "";
  const {
    canMakeMailboxPrivate,
    detailManagedDivisions,
    detailManagedMembers,
    isManagedDataPending,
    managedMailboxQuery,
  } = useManagedMailboxManagerData(
    managedOrganizationId,
    selectedMailbox?.id ?? "",
    isManagedManager,
    session?.user.id
  );
  const mutations = useMailboxDetailMutations(selectedMailbox?.id);
  const detailGroup =
    selectedMailbox === null
      ? undefined
      : findMailboxGroup(groups, selectedMailbox.id);

  return {
    actionsQuery,
    canMakeMailboxPrivate,
    detailGroup,
    detailManagedDivisions,
    detailManagedMembers,
    hasAutomationAccess:
      isBillingSuccess &&
      selectedMailbox !== null &&
      hasOrganizationAiAccess(billing, selectedMailbox.organizationId),
    isDetailPending:
      areMailboxesPending ||
      isManagedDataPending ||
      (hasActions && actionsQuery.isPending && !actionsQuery.isFetched),
    managedMailboxQuery,
    mutations,
    organizations,
    placementItems,
    selectedMailbox,
  };
};
