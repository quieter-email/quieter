import { mailFeatures } from "@quieter/app/env";
import { semanticIndexStatusQueryOptions } from "@quieter/app/features/semantic-search/use-semantic-search";
import { managedMailboxSettingsQueryOptions } from "@quieter/app/features/settings/components/managed-mailbox-settings-query";
import { agentInboxesQueryOptions } from "@quieter/app/features/settings/components/organization-settings/agent-inboxes";
import { organizationDivisionsQueryOptions } from "@quieter/app/features/settings/components/organization-settings/divisions-query";
import {
  canUpdateSettingsTeam,
  fullOrganizationQueryOptions,
  userInvitationsQueryOptions,
} from "@quieter/app/features/settings/components/organization-settings/domain";
import {
  gmailMailActivityQueryOptions,
  mailDeliveryMetricsQueryOptions,
  mailTrackingSettingsQueryOptions,
} from "@quieter/app/features/settings/components/organization-settings/mail-delivery";
import { organizationMailUsageQueryOptions } from "@quieter/app/features/settings/components/organization-settings/organization-mail-usage-query";
import {
  getTeamBilling,
  userBillingQueryOptions,
} from "@quieter/app/features/settings/domain/billing";
import { canAccessMailboxSettingsSection } from "@quieter/app/features/settings/domain/settings-destination";
import { calendarAccountsQueryOptions } from "@quieter/app/lib/calendar-query";
import { connectorsQueryOptions } from "@quieter/app/lib/connectors-query";
import { mailboxesQueryOptions } from "@quieter/app/lib/mailboxes-query";
import { orpc } from "@quieter/app/lib/orpc";
import { isSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import type { RouterInputs, RouterOutputs } from "@quieter/orpc";
import type { QueryClient } from "@tanstack/react-query";

import { olderMailQueryOptions } from "./use-older-mail";

export type MailboxSettingsPrefetchTarget = Pick<
  RouterOutputs["mail"]["listMailboxes"]["groups"][number]["mailboxes"][number],
  "connectionStatus" | "grantRole" | "id" | "organizationId" | "provider"
>;

export const AI_SETTINGS_STALE_TIME = 60_000;

export const personalMemoriesQueryOptions = ({
  category,
  query,
}: Pick<RouterInputs["ai"]["memories"], "category" | "query">) =>
  orpc.ai.memories.infiniteOptions({
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    initialPageParam: undefined,
    input: (cursor: string | undefined) => ({
      category,
      cursor,
      limit: 20,
      query,
    }),
  });

/**
 * Kept for the whole session, so a page opens with data however long ago it was
 * fetched. Pages still refresh stale data when they open.
 */
const RETAINED = { gcTime: Number.POSITIVE_INFINITY, staleTime: 60_000 };

/** Everything the personal pages and the settings sidebar show. */
export const prefetchPersonalSettings = async (
  queryClient: QueryClient,
  userId: string
) => {
  const requests: Promise<unknown>[] = [
    queryClient.query({ ...mailboxesQueryOptions(), ...RETAINED }),
    queryClient.query({ ...userBillingQueryOptions(), ...RETAINED }),
    queryClient.query({ ...userInvitationsQueryOptions(userId), ...RETAINED }),
  ];
  if (mailFeatures.assistant) {
    requests.push(
      queryClient.query({ ...connectorsQueryOptions(), ...RETAINED }),
      queryClient.query({ ...orpc.ai.settings.queryOptions(), ...RETAINED }),
      queryClient.infiniteQuery({
        ...personalMemoriesQueryOptions({ query: "" }),
        ...RETAINED,
      })
    );
  }
  if (mailFeatures.objectStorage) {
    requests.push(
      queryClient.query({
        ...orpc.profilePictures.list.queryOptions(),
        ...RETAINED,
      })
    );
  }
  await Promise.allSettled(requests);
};

/** The team the settings sidebar needs to list its pages. */
export const prefetchTeamSettings = async (
  queryClient: QueryClient,
  organizationId: string
) => {
  await Promise.allSettled([
    queryClient.query({
      ...fullOrganizationQueryOptions(organizationId),
      ...RETAINED,
    }),
    queryClient.query({
      ...organizationDivisionsQueryOptions(organizationId),
      ...RETAINED,
    }),
  ]);
};

/** The heavier team pages. Fetched once settings opens, before one is chosen. */
export const prefetchTeamSettingsPages = async (
  queryClient: QueryClient,
  {
    mailboxes,
    organizationId,
    userId,
  }: {
    mailboxes: MailboxSettingsPrefetchTarget[];
    organizationId: string;
    userId: string;
  }
) => {
  if (!mailFeatures.managed) {
    return;
  }
  const [team, billing] = await Promise.all([
    queryClient.query({
      ...fullOrganizationQueryOptions(organizationId),
      ...RETAINED,
    }),
    queryClient.query({ ...userBillingQueryOptions(), ...RETAINED }),
  ]);
  const requests: Promise<unknown>[] = [
    queryClient.query({
      ...orpc.organization.getMailboxPreferences.queryOptions({
        input: { organizationId },
      }),
      ...RETAINED,
    }),
  ];
  if (
    mailFeatures.billing &&
    getTeamBilling(billing, organizationId)?.hasAccess === true
  ) {
    requests.push(
      queryClient.query({
        ...organizationMailUsageQueryOptions(organizationId),
        ...RETAINED,
      })
    );
  }
  const role = team?.members.find((member) => member.userId === userId)?.role;
  if (canUpdateSettingsTeam(role)) {
    if (mailFeatures.assistant) {
      requests.push(
        queryClient.query({
          ...agentInboxesQueryOptions(organizationId),
          ...RETAINED,
        })
      );
    }
    requests.push(
      queryClient.query({
        ...mailTrackingSettingsQueryOptions(organizationId),
        ...RETAINED,
      }),
      queryClient.query({
        ...mailDeliveryMetricsQueryOptions(organizationId, "7d", {
          kind: "team",
        }),
        ...RETAINED,
      }),
      queryClient.query({
        ...orpc.mail.listManagedMailboxAdministration.queryOptions({
          input: { organizationId },
        }),
        ...RETAINED,
      })
    );
  } else {
    // Members start on their first connected Gmail account.
    const gmail = mailboxes.find(
      ({ connectionStatus, provider }) =>
        provider === "gmail" && connectionStatus === "connected"
    );
    if (gmail !== undefined) {
      requests.push(
        queryClient.query({
          ...gmailMailActivityQueryOptions(organizationId, gmail.id, "7d"),
          ...RETAINED,
        })
      );
    }
  }
  await Promise.allSettled(requests);
};

export const prefetchOrganizationSettingsDetail = async (
  queryClient: QueryClient,
  organizationId: string
) => {
  await Promise.allSettled([
    queryClient.query(fullOrganizationQueryOptions(organizationId)),
  ]);
};

export const prefetchMailboxSettingsDetail = async (
  queryClient: QueryClient,
  mailbox: MailboxSettingsPrefetchTarget,
  userId: string
) => {
  if (mailbox.provider === "api" || isSandboxMailboxId(mailbox.id)) {
    return;
  }
  const input = { mailboxId: mailbox.id };
  const isGmail = mailbox.provider === "gmail";
  const isManager =
    mailbox.provider === "managed" && mailbox.grantRole === "manager";
  const requests: Promise<unknown>[] = [
    queryClient.query({ ...userBillingQueryOptions(), ...RETAINED }),
  ];
  if (mailFeatures.objectStorage) {
    requests.push(
      queryClient.query({
        ...orpc.profilePictures.mailbox.queryOptions({ input }),
        ...RETAINED,
      })
    );
  }
  if (mailFeatures.assistant && mailbox.connectionStatus === "connected") {
    requests.push(
      queryClient.query({
        ...semanticIndexStatusQueryOptions("mail", mailbox.id),
        ...RETAINED,
      })
    );
    if (isGmail || isManager) {
      requests.push(
        queryClient.query({ ...olderMailQueryOptions(mailbox.id), ...RETAINED })
      );
    }
  }
  if (mailFeatures.webhooks && (isGmail || isManager)) {
    requests.push(
      queryClient.query({
        ...orpc.mail.listMailWebhooks.queryOptions({ input }),
        ...RETAINED,
      })
    );
  }
  if (isGmail) {
    requests.push(
      queryClient.query({
        ...calendarAccountsQueryOptions(userId),
        ...RETAINED,
      }),
      queryClient.query({
        ...orpc.mail.getGmailMailboxPreferences.queryOptions({ input }),
        ...RETAINED,
      }),
      queryClient.query({
        ...orpc.mail.getMailCaptureStatus.queryOptions({
          input: { includeRetainedMessages: false, mailboxId: mailbox.id },
        }),
        ...RETAINED,
      })
    );
  }
  if (canAccessMailboxSettingsSection(mailbox, "email-apps")) {
    requests.push(
      queryClient.query({
        ...orpc.mail.getManagedImapSettings.queryOptions({ input }),
        ...RETAINED,
      })
    );
  }
  if (mailbox.provider === "managed") {
    requests.push(
      queryClient.query({
        ...managedMailboxSettingsQueryOptions(mailbox.id),
        ...RETAINED,
      })
    );
  }
  if (isManager) {
    requests.push(prefetchTeamSettings(queryClient, mailbox.organizationId));
  }
  await Promise.allSettled(requests);
};
