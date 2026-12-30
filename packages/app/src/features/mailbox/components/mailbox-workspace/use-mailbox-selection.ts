"use client";

import type { MailboxSwitcherOrder } from "@quieter/app/features/navigation/components/mailbox-switcher";
import { lockedTeamEnvironment } from "@quieter/app/features/settings/components/organization-settings/team-environment";
import { toastError } from "@quieter/app/lib/error-toast";
import { getDemoMailboxes } from "@quieter/app/lib/gmail/demo-mail";
import { getRowCount } from "@quieter/app/lib/mail/inbox-query/counted-rows";
import { unreadInboxQueryOptions } from "@quieter/app/lib/mail/unread-inbox-query";
import {
  getMailboxesQueryKey,
  getMailboxSelectionQueryKey,
  mailboxesQueryOptions,
  optimisticallyUpdateMailbox,
} from "@quieter/app/lib/mailboxes-query";
import { getManagedDemoMailboxes } from "@quieter/app/lib/managed-mail/demo-managed-mail";
import { orpc } from "@quieter/app/lib/orpc";
import type { RouterInputs, RouterOutputs } from "@quieter/orpc";
import type { QueryClient } from "@tanstack/react-query";
import { useMutation, useQueries, useQuery } from "@tanstack/react-query";

type MailboxesQueryData = RouterOutputs["mail"]["listMailboxes"];

const emptyPreviewMailboxes = {
  defaultMailboxId: null,
  groups: [],
} as const;

type SandboxMailboxesData =
  | ReturnType<typeof getDemoMailboxes>
  | ReturnType<typeof getManagedDemoMailboxes>
  | typeof emptyPreviewMailboxes;

const getSandboxMailboxes = (
  isEmptyPreviewPersona: boolean,
  isManagedDemoMode: boolean
): SandboxMailboxesData => {
  if (isEmptyPreviewPersona) {
    return emptyPreviewMailboxes;
  }
  if (isManagedDemoMode) {
    return getManagedDemoMailboxes();
  }
  return getDemoMailboxes();
};

const isSandboxMailboxMode = (
  isDemoMode: boolean,
  isManagedDemoMode: boolean,
  isEmptyPreviewPersona: boolean
) => isDemoMode || isManagedDemoMode || isEmptyPreviewPersona;

type MailboxGroup =
  | MailboxesQueryData["groups"][number]
  | SandboxMailboxesData["groups"][number];

const getUnreadCountMailboxIds = (groups: readonly MailboxGroup[]) => [
  ...new Set(
    groups.flatMap((group) =>
      group.mailboxes.flatMap((mailbox) =>
        mailbox.provider === "api" ||
        mailbox.connectionStatus !== "connected" ||
        ("archived" in mailbox && mailbox.archived)
          ? []
          : [mailbox.id]
      )
    )
  ),
];

const toMailboxGroup = (
  group: MailboxGroup,
  unreadCounts: ReadonlyMap<string, number>
) => ({
  id: group.id,
  kind: group.kind,
  lockedEnvironment:
    "environment" in group
      ? lockedTeamEnvironment(group.environment)
      : undefined,
  mailboxes: group.mailboxes.map((mailbox) => ({
    archived: "archived" in mailbox && mailbox.archived,
    capabilities: mailbox.capabilities,
    connectionStatus: mailbox.connectionStatus,
    displayName: mailbox.displayName,
    divisionName: "divisionName" in mailbox ? mailbox.divisionName : null,
    emailAddress: mailbox.emailAddress,
    grantRole: mailbox.grantRole,
    groupName: mailbox.groupName,
    id: mailbox.id,
    importantMailEnabled:
      mailbox.provider !== "api" &&
      (!("importantMailEnabled" in mailbox) || mailbox.importantMailEnabled),
    pictureId: "pictureId" in mailbox ? mailbox.pictureId : undefined,
    provider: mailbox.provider,
    senderDomain: "senderDomain" in mailbox ? mailbox.senderDomain : null,
    unreadNonSpamCount: unreadCounts.get(mailbox.id) ?? 0,
  })),
  name: group.name,
});

const reorderMailboxQueryData = (
  data: MailboxesQueryData,
  order: MailboxSwitcherOrder
): MailboxesQueryData => {
  const groupsById = new Map(data.groups.map((group) => [group.id, group]));
  const orderedGroupIds = order.groupIds.filter((groupId) =>
    groupsById.has(groupId)
  );
  const orderedGroupIdsSet = new Set(orderedGroupIds);
  for (const group of data.groups) {
    if (!orderedGroupIdsSet.has(group.id)) {
      orderedGroupIds.push(group.id);
    }
  }

  return {
    ...data,
    groups: orderedGroupIds.flatMap((groupId) => {
      const group = groupsById.get(groupId);
      if (!group) {
        return [];
      }

      const mailboxesById = new Map(
        group.mailboxes.map((mailbox) => [mailbox.id, mailbox])
      );
      const orderedMailboxIds = (
        order.mailboxIdsByGroupId[group.id] ?? []
      ).filter((mailboxId) => mailboxesById.has(mailboxId));
      const orderedMailboxIdsSet = new Set(orderedMailboxIds);
      for (const mailbox of group.mailboxes) {
        if (!orderedMailboxIdsSet.has(mailbox.id)) {
          orderedMailboxIds.push(mailbox.id);
        }
      }

      return [
        {
          ...group,
          mailboxes: orderedMailboxIds.flatMap((mailboxId) => {
            const mailbox = mailboxesById.get(mailboxId);
            return mailbox ? [mailbox] : [];
          }),
        },
      ];
    }),
  };
};

export const useMailboxSelection = ({
  isEmptyPreviewPersona,
  isDemoMode,
  isManagedDemoMode,
  mailboxId,
  queryClient,
}: {
  isEmptyPreviewPersona: boolean;
  isDemoMode: boolean;
  isManagedDemoMode: boolean;
  mailboxId?: string;
  queryClient: QueryClient;
}) => {
  const isSandboxMode = isSandboxMailboxMode(
    isDemoMode,
    isManagedDemoMode,
    isEmptyPreviewPersona
  );
  const {
    data: queriedMailboxesData,
    isError: isMailboxesError,
    isPending: isMailboxesPending,
    refetch: refetchMailboxes,
  } = useQuery(mailboxesQueryOptions(!isSandboxMode));
  const selectionQueryKey = getMailboxSelectionQueryKey({
    isDemoMode,
    isEmptyPreviewPersona,
    isManagedDemoMode,
  });
  const initialSandboxMailboxesData = getSandboxMailboxes(
    isEmptyPreviewPersona,
    isManagedDemoMode
  );
  const { data: sandboxMailboxesData, isPending: areSandboxMailboxesPending } =
    useQuery<SandboxMailboxesData>({
      enabled: isSandboxMode,
      initialData: initialSandboxMailboxesData,
      queryFn: () =>
        getSandboxMailboxes(isEmptyPreviewPersona, isManagedDemoMode),
      queryKey: isSandboxMode
        ? selectionQueryKey
        : [...getMailboxesQueryKey(), "sandbox", "gmail"],
      refetchOnMount: "always",
      staleTime: Number.POSITIVE_INFINITY,
    });
  const mailboxesData = isSandboxMode
    ? sandboxMailboxesData
    : queriedMailboxesData;
  const unreadMailboxIds = getUnreadCountMailboxIds(
    mailboxesData?.groups ?? []
  );
  const unreadResults = useQueries({
    queries: unreadMailboxIds.map((id) => unreadInboxQueryOptions(id)),
  });
  const unreadCounts = new Map(
    unreadMailboxIds.map((id, index) => {
      const rows = unreadResults[index]?.data;
      return [id, rows === undefined ? 0 : getRowCount(rows)];
    })
  );
  const defaultMailboxId = mailboxesData?.defaultMailboxId ?? null;
  const mailboxGroups = (mailboxesData?.groups ?? []).map((group) =>
    toMailboxGroup(group, unreadCounts)
  );
  const mailboxes = mailboxGroups.flatMap((group) =>
    group.mailboxes.filter(
      (item) => item.provider !== "api" || item.id === mailboxId
    )
  );
  const selectedMailbox =
    mailboxes.find((mailbox) => mailbox.id === mailboxId) ??
    mailboxes.find((mailbox) => mailbox.id === defaultMailboxId) ??
    mailboxes.find((mailbox) => !mailbox.archived) ??
    mailboxes[0] ??
    null;
  const selectedMailboxId = selectedMailbox?.id ?? null;
  const selectedMailboxProvider = selectedMailbox?.provider ?? null;
  const selectedMailboxNeedsReconnect =
    selectedMailbox?.connectionStatus === "needs_reconnect";

  const updateMailboxSwitcherOrderOptions =
    orpc.mail.updateMailboxSwitcherOrder.mutationOptions();
  const updateMailboxSwitcherOrderMutation = useMutation<
    RouterOutputs["mail"]["updateMailboxSwitcherOrder"],
    unknown,
    RouterInputs["mail"]["updateMailboxSwitcherOrder"],
    (() => void) | null
  >({
    mutationFn: updateMailboxSwitcherOrderOptions.mutationFn,
    mutationKey: updateMailboxSwitcherOrderOptions.mutationKey,
    onError: (error, _order, rollback) => {
      if (
        queryClient.isMutating({
          mutationKey: updateMailboxSwitcherOrderOptions.mutationKey,
        }) === 1
      ) {
        rollback?.();
      }
      toastError(error, { boundary: "mailbox-order" });
    },
    onMutate: async (order) => {
      const queryKey = getMailboxesQueryKey();
      await queryClient.cancelQueries({ queryKey });

      return optimisticallyUpdateMailbox<MailboxesQueryData>(
        queryClient,
        queryKey,
        (previous) => reorderMailboxQueryData(previous, order)
      );
    },
    onSettled: async () => {
      if (
        queryClient.isMutating({
          mutationKey: updateMailboxSwitcherOrderOptions.mutationKey,
        }) !== 1
      ) {
        return;
      }
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: getMailboxesQueryKey(),
        }),
        queryClient.invalidateQueries({
          queryKey: orpc.mail.listManagedMailboxAdministration.key(),
        }),
      ]);
    },
    scope: { id: "mailbox-switcher-order" },
  });

  return {
    defaultMailboxId,
    mailboxGroups,
    mailboxes,
    mailboxesQuery: {
      hasData: isSandboxMode ? true : queriedMailboxesData !== undefined,
      isError: isSandboxMode ? false : isMailboxesError,
      isPending: isSandboxMode
        ? areSandboxMailboxesPending
        : isMailboxesPending,
      refetch: refetchMailboxes,
    },
    selectedMailboxId,
    selectedMailboxNeedsReconnect,
    selectedMailboxProvider,
    updateMailboxSwitcherOrderMutation,
  };
};
