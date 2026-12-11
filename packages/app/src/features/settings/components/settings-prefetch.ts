import { managedMailboxSettingsQueryOptions } from "@quieter/app/features/settings/components/managed-mailbox-settings-query";
import { organizationDivisionsQueryOptions } from "@quieter/app/features/settings/components/organization-settings/divisions-query";
import { fullOrganizationQueryOptions } from "@quieter/app/features/settings/components/organization-settings/domain";
import { userBillingQueryOptions } from "@quieter/app/features/settings/domain/billing";
import { canAccessMailboxSettingsSection } from "@quieter/app/features/settings/domain/settings-destination";
import type { SettingsTab } from "@quieter/app/features/settings/domain/settings-tab";
import { connectorsQueryOptions } from "@quieter/app/lib/connectors-query";
import { mailboxesQueryOptions } from "@quieter/app/lib/mailboxes-query";
import { orpc } from "@quieter/app/lib/orpc";
import type { RouterInputs, RouterOutputs } from "@quieter/orpc";
import type { QueryClient } from "@tanstack/react-query";

export type MailboxSettingsPrefetchTarget = Pick<
  RouterOutputs["mail"]["listMailboxes"]["groups"][number]["mailboxes"][number],
  "grantRole" | "id" | "organizationId" | "provider"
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

export const prefetchSettingsOverview = async (queryClient: QueryClient) => {
  await Promise.allSettled([
    queryClient.query(mailboxesQueryOptions()),
    queryClient.query(connectorsQueryOptions()),
    queryClient.query(userBillingQueryOptions()),
    queryClient.query(
      orpc.ai.settings.queryOptions({ staleTime: AI_SETTINGS_STALE_TIME })
    ),
  ]);
};

export const prefetchSettingsTab = async (
  queryClient: QueryClient,
  tab: SettingsTab
) => {
  switch (tab) {
    case "ai": {
      await Promise.allSettled([
        queryClient.query(
          orpc.ai.settings.queryOptions({ staleTime: AI_SETTINGS_STALE_TIME })
        ),
      ]);
      return;
    }
    case "mailboxes": {
      await Promise.allSettled([
        queryClient.query(mailboxesQueryOptions()),
        queryClient.query(userBillingQueryOptions()),
      ]);
      return;
    }
    case "connectors": {
      await Promise.allSettled([queryClient.query(connectorsQueryOptions())]);
      return;
    }
    case "billing":
    case "organization": {
      await Promise.allSettled([queryClient.query(userBillingQueryOptions())]);
      break;
    }
    case "account":
    case "appearance":
    case "development":
    case "overview":
    case "privacy":
    case "reading":
    case "shortcuts": {
      break;
    }
    default: {
      break;
    }
  }
};

export const prefetchOrganizationSettingsDetail = async (
  queryClient: QueryClient,
  organizationId: string
) => {
  await Promise.allSettled([
    queryClient.query(fullOrganizationQueryOptions(organizationId)),
  ]);
};

export const prefetchOrganizationDivisions = async (
  queryClient: QueryClient,
  organizationId: string
) => {
  await Promise.allSettled([
    queryClient.query(organizationDivisionsQueryOptions(organizationId)),
  ]);
};

export const prefetchMailboxSettingsDetail = async (
  queryClient: QueryClient,
  mailbox: MailboxSettingsPrefetchTarget
) => {
  if (mailbox.provider !== "managed") {
    return;
  }

  const emailApps = canAccessMailboxSettingsSection(mailbox, "email-apps")
    ? queryClient.query(
        orpc.mail.getManagedImapSettings.queryOptions({
          input: { mailboxId: mailbox.id },
        })
      )
    : undefined;
  if (mailbox.grantRole !== "manager") {
    await Promise.allSettled([emailApps]);
    return;
  }

  await Promise.allSettled([
    emailApps,
    queryClient.query(fullOrganizationQueryOptions(mailbox.organizationId)),
    queryClient.query(
      organizationDivisionsQueryOptions(mailbox.organizationId)
    ),
    queryClient.query(managedMailboxSettingsQueryOptions(mailbox.id)),
  ]);
};
