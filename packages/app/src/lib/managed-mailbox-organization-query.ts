import { getManagedDemoLabelCounts } from "@quieter/app/lib/managed-mail/demo-managed-mail";
import { rpc } from "@quieter/app/lib/orpc";
import { queryPersister } from "@quieter/app/lib/query-persister";
import {
  isManagedSandboxMailboxId,
  isSandboxMailboxId,
} from "@quieter/app/lib/sandbox-mailbox";
import type { RouterOutputs } from "@quieter/orpc";
import { queryOptions } from "@tanstack/react-query";

type ManagedRules = RouterOutputs["mail"]["listManagedRules"];
type ManagedLabelCounts = RouterOutputs["mail"]["listManagedLabelCounts"];

export const getManagedRulesQueryKey = (mailboxId: string) =>
  ["managed-mail-rules", mailboxId] as const;

export const managedRulesQueryOptions = (mailboxId: string, enabled = true) =>
  queryOptions<ManagedRules>({
    enabled: enabled && !!mailboxId,
    queryFn: async ({ signal }) => {
      if (isSandboxMailboxId(mailboxId)) {
        const { demoRules } = await import("./managed-mail/demo-rules");
        return await demoRules.list(mailboxId);
      }

      return await rpc.mail.listManagedRules({ mailboxId }, { signal });
    },
    queryKey: getManagedRulesQueryKey(mailboxId),
  });

export const getManagedLabelCountsQueryKey = (mailboxId: string) =>
  ["managed-label-counts", mailboxId] as const;

export const managedLabelCountsQueryOptions = (
  mailboxId: string,
  enabled = true
) =>
  queryOptions<ManagedLabelCounts>({
    enabled: enabled && !!mailboxId,
    persister: queryPersister.persisterFn,
    queryFn: async ({ signal }) => {
      if (isManagedSandboxMailboxId(mailboxId)) {
        return getManagedDemoLabelCounts();
      }

      return await rpc.mail.listManagedLabelCounts({ mailboxId }, { signal });
    },
    queryKey: getManagedLabelCountsQueryKey(mailboxId),
  });
