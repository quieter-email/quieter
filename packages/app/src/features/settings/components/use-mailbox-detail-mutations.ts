import { getSettingsReturnTo } from "@quieter/app/features/settings/components/mailboxes-settings-shared";
import { getManagedMailboxSettingsQueryKey as getManagedDetailsQueryKey } from "@quieter/app/features/settings/components/managed-mailbox-settings-query";
import { getOrganizationMailDomainsQueryKey } from "@quieter/app/features/settings/components/organization-settings/mail-domains";
import { authClient } from "@quieter/app/lib/auth";
import { calendarAccountsQueryOptions } from "@quieter/app/lib/calendar-query";
import { toastError } from "@quieter/app/lib/error-toast";
import { openGoogleAccountLink } from "@quieter/app/lib/google-account-link";
import { mailCache } from "@quieter/app/lib/mail-cache";
import { invalidateMailboxMessageQueries } from "@quieter/app/lib/mail/inbox-query/query-cache";
import {
  getGmailUnreadCountsQueryKey,
  getMailboxesQueryKey,
} from "@quieter/app/lib/mailboxes-query";
import { orpc } from "@quieter/app/lib/orpc";
import { getOrganizationApiMailboxId } from "@quieter/mail/messages";
import type { RouterOutputs } from "@quieter/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

type MailboxesQueryData = RouterOutputs["mail"]["listMailboxes"];
type ManagedDetailsQueryData =
  RouterOutputs["mail"]["getManagedMailboxDetails"];
/**
 * The fields these toggles write. Declared explicitly because the mailbox list
 * item and the managed detail record are separate shapes that happen to share
 * these keys.
 */
type MailboxFlagPatch = {
  autoLabelEnabled?: boolean;
  divisionId?: string | null;
  includeApiSentMessages?: boolean;
  name?: string;
};

/**
 * Toggling an intelligence feature is reversible, so the switch moves at once
 * and rolls back if the write fails. Callers must not also disable the control
 * while the mutation is in flight, or the optimistic move is invisible.
 */
const patchMailboxFlag = (
  data: MailboxesQueryData | undefined,
  mailboxId: string,
  patch: MailboxFlagPatch
) =>
  data === undefined
    ? data
    : {
        ...data,
        groups: data.groups.map((group) => ({
          ...group,
          mailboxes: group.mailboxes.map((mailbox) =>
            mailbox.id === mailboxId ? { ...mailbox, ...patch } : mailbox
          ),
        })),
      };

export const useMailboxDetailMutations = (
  selectedMailboxId: string | undefined
) => {
  const navigate = useNavigate({ from: "/settings" });
  const queryClient = useQueryClient();
  const userId = authClient.useSession().data?.user.id;
  const [startingGmailMailboxId, setStartingGmailMailboxId] = useState<
    string | null
  >(null);

  /**
   * Patches both the mailbox list and the managed detail record, because the
   * Gmail and managed views read the same flags from different queries.
   */
  const optimisticMailboxPatch = <TInput extends { mailboxId: string }>(
    toPatch: (input: TInput) => MailboxFlagPatch,
    failureMessage: string
  ) => ({
    onError: (
      error: unknown,
      input: TInput,
      context:
        | {
            previousDetails: ManagedDetailsQueryData | undefined;
            previousList: MailboxesQueryData | undefined;
          }
        | undefined
    ) => {
      queryClient.setQueryData(getMailboxesQueryKey(), context?.previousList);
      queryClient.setQueryData(
        getManagedDetailsQueryKey(input.mailboxId),
        context?.previousDetails
      );
      toastError(error, {
        boundary: "mailbox-settings",
        fallback: failureMessage,
      });
    },
    onMutate: async (input: TInput) => {
      const detailsKey = getManagedDetailsQueryKey(input.mailboxId);
      await Promise.all([
        queryClient.cancelQueries({ queryKey: getMailboxesQueryKey() }),
        queryClient.cancelQueries({ queryKey: detailsKey }),
      ]);
      const previousList = queryClient.getQueryData<MailboxesQueryData>(
        getMailboxesQueryKey()
      );
      const previousDetails =
        queryClient.getQueryData<ManagedDetailsQueryData>(detailsKey);
      const patch = toPatch(input);

      queryClient.setQueryData<MailboxesQueryData>(
        getMailboxesQueryKey(),
        (current) => patchMailboxFlag(current, input.mailboxId, patch)
      );
      queryClient.setQueryData<ManagedDetailsQueryData>(detailsKey, (current) =>
        current === undefined
          ? current
          : { ...current, mailbox: { ...current.mailbox, ...patch } }
      );

      return { previousDetails, previousList };
    },
  });

  const invalidateMailboxes = async () => {
    await queryClient.invalidateQueries({ queryKey: getMailboxesQueryKey() });
  };
  const invalidateSelectedManagedMailbox = async () => {
    if ((selectedMailboxId ?? "") === "") {
      return;
    }
    await queryClient.invalidateQueries({
      queryKey: ["mail", "managed-mailbox-details", selectedMailboxId],
    });
  };

  const afterMailboxRemoval = async (mailboxId: string) => {
    const mailboxQueries = {
      predicate: ({ queryKey }: { queryKey: readonly unknown[] }) =>
        queryKey.includes(mailboxId) ||
        queryKey.some(
          (part) =>
            typeof part === "object" &&
            part !== null &&
            "input" in part &&
            typeof part.input === "object" &&
            part.input !== null &&
            "mailboxId" in part.input &&
            part.input.mailboxId === mailboxId
        ),
    };
    await Promise.all([
      queryClient.cancelQueries(mailboxQueries),
      queryClient.cancelQueries({ queryKey: getMailboxesQueryKey() }),
    ]);
    queryClient.removeQueries(mailboxQueries);
    queryClient.setQueryData<MailboxesQueryData>(
      getMailboxesQueryKey(),
      (current) =>
        current === undefined
          ? current
          : {
              ...current,
              defaultMailboxId:
                current.defaultMailboxId === mailboxId
                  ? null
                  : current.defaultMailboxId,
              groups: current.groups.map((group) => ({
                ...group,
                mailboxes: group.mailboxes.filter(
                  (mailbox) => mailbox.id !== mailboxId
                ),
              })),
            }
    );
    await Promise.all([
      mailCache.removeMailbox(mailboxId),
      ...(userId
        ? [
            queryClient.invalidateQueries({
              queryKey: calendarAccountsQueryOptions(userId).queryKey,
              refetchType: "all",
            }),
          ]
        : []),
      invalidateMailboxes(),
      queryClient.invalidateQueries({
        queryKey: getGmailUnreadCountsQueryKey(),
      }),
      navigate({
        replace: true,
        search: (previous) => ({ ...previous, mailboxId: "", section: "" }),
        to: ".",
      }),
    ]);
  };
  const deleteManagedMailboxMutation = useMutation({
    ...orpc.mail.deleteManagedMailbox.mutationOptions(),
    mutationKey: ["mail", "delete-managed-mailbox", selectedMailboxId],
    onSuccess: async (result, input) => {
      await Promise.all([
        afterMailboxRemoval(input.mailboxId),
        queryClient.invalidateQueries({
          queryKey: getOrganizationMailDomainsQueryKey(result.organizationId),
        }),
        queryClient.invalidateQueries({
          queryKey: orpc.mail.listManagedMailboxAdministration.queryOptions({
            input: { organizationId: result.organizationId },
          }).queryKey,
        }),
      ]);
    },
  });
  const disconnectMailboxMutation = useMutation({
    ...orpc.mail.disconnectMailbox.mutationOptions(),
    mutationKey: ["mail", "disconnect-mailbox", selectedMailboxId],
    onSuccess: async (_result, input) => {
      await afterMailboxRemoval(input.mailboxId);
    },
  });
  const moveGmailMailboxMutation = useMutation({
    ...orpc.mail.moveGmailMailbox.mutationOptions(),
    mutationKey: ["mail", "move-gmail-mailbox"],
    onSuccess: invalidateMailboxes,
  });
  const updateManagedMailboxMutation = useMutation({
    ...orpc.mail.updateManagedMailbox.mutationOptions(),
    ...optimisticMailboxPatch(
      ({ mailboxId: _mailboxId, ...patch }) => patch,
      "Could not update mailbox."
    ),
    mutationKey: ["mail", "update-managed-mailbox"],
    onSettled: async () => {
      await Promise.all([
        invalidateMailboxes(),
        invalidateSelectedManagedMailbox(),
      ]);
    },
  });
  const setManagedMailboxGrantMutation = useMutation({
    ...orpc.mail.setManagedMailboxGrant.mutationOptions(),
    mutationKey: ["mail", "set-managed-mailbox-grant"],
    onSuccess: invalidateSelectedManagedMailbox,
  });
  const removeManagedMailboxGrantMutation = useMutation({
    ...orpc.mail.removeManagedMailboxGrant.mutationOptions(),
    mutationKey: ["mail", "remove-managed-mailbox-grant"],
    onSuccess: invalidateSelectedManagedMailbox,
  });
  const setManagedMailboxDivisionGrantMutation = useMutation({
    ...orpc.mail.setManagedMailboxDivisionGrant.mutationOptions(),
    mutationKey: ["mail", "set-managed-mailbox-division-grant"],
    onSuccess: invalidateSelectedManagedMailbox,
  });
  const removeManagedMailboxDivisionGrantMutation = useMutation({
    ...orpc.mail.removeManagedMailboxDivisionGrant.mutationOptions(),
    mutationKey: ["mail", "remove-managed-mailbox-division-grant"],
    onSuccess: invalidateSelectedManagedMailbox,
  });
  const setManagedMailboxAccessModeMutation = useMutation({
    ...orpc.mail.setManagedMailboxAccessMode.mutationOptions(),
    mutationKey: ["mail", "set-managed-mailbox-access-mode", selectedMailboxId],
    onError: (error) => {
      toastError(error, {
        boundary: "mailbox-settings",
        fallback: "Could not change mailbox access.",
      });
    },
    onSettled: async (_data, _error, input) => {
      await Promise.all([
        invalidateMailboxes(),
        queryClient.invalidateQueries({
          queryKey: getManagedDetailsQueryKey(input.mailboxId),
        }),
      ]);
    },
  });
  const setGmailAutoLabelingMutation = useMutation({
    ...orpc.mail.setGmailAutoLabeling.mutationOptions(),
    ...optimisticMailboxPatch(
      (input: { enabled: boolean; mailboxId: string }) => ({
        autoLabelEnabled: input.enabled,
      }),
      "Could not update auto-labeling."
    ),
    mutationKey: ["mail", "set-gmail-auto-labeling"],
    onSettled: async () => {
      await Promise.all([
        invalidateMailboxes(),
        invalidateSelectedManagedMailbox(),
      ]);
    },
  });
  const setManagedMailboxPreferenceMutation = useMutation(
    orpc.mail.setManagedMailboxPreference.mutationOptions({
      mutationKey: [
        "mail",
        "set-managed-mailbox-preference",
        selectedMailboxId,
      ],
      onError: (error) => {
        toastError(error, {
          boundary: "mailbox-settings",
          fallback: "Could not update mailbox.",
        });
      },
      onSettled: async (_data, _error, input) => {
        const detailsKey = getManagedDetailsQueryKey(input.mailboxId);
        const details =
          queryClient.getQueryData<ManagedDetailsQueryData>(detailsKey);
        await Promise.all([
          invalidateMailboxes(),
          queryClient.invalidateQueries({ queryKey: detailsKey }),
          input.key === "includeApiSentMessages" &&
            invalidateMailboxMessageQueries(queryClient, input.mailboxId),
          input.key === "includeApiSentMessages" &&
            details !== undefined &&
            invalidateMailboxMessageQueries(
              queryClient,
              getOrganizationApiMailboxId(details.mailbox.organizationId)
            ),
        ]);
      },
    })
  );
  const startGmailConnection = async (input?: {
    mailboxId?: string;
    organizationId?: string;
    organizations: { id: string }[];
  }) => {
    setStartingGmailMailboxId(input?.mailboxId ?? "new");
    try {
      await openGoogleAccountLink({
        mailboxId: input?.mailboxId,
        organizationId:
          input?.organizationId ?? input?.organizations[0]?.id ?? "",
        queryClient,
        returnTo: getSettingsReturnTo(input?.mailboxId),
      });
    } catch (error) {
      toastError(error, {
        boundary: "gmail-connect",
        fallback: "Could not start Gmail connection.",
      });
    } finally {
      setStartingGmailMailboxId(null);
    }
  };

  return {
    deleteManagedMailboxMutation,
    disconnectMailboxMutation,
    isStartingGmail: startingGmailMailboxId === selectedMailboxId,
    moveGmailMailboxMutation,
    removeManagedMailboxDivisionGrantMutation,
    removeManagedMailboxGrantMutation,
    setGmailAutoLabelingMutation,
    setManagedMailboxAccessModeMutation,
    setManagedMailboxDivisionGrantMutation,
    setManagedMailboxGrantMutation,
    setManagedMailboxPreferenceMutation,
    startGmailConnection,
    updateManagedMailboxMutation,
  };
};
