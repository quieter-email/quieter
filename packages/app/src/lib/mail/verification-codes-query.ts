import { rpc } from "@quieter/app/lib/orpc";
import { isSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import { verificationCodesQueryOptions as sharedCodeOptions } from "@quieter/orpc-client/query";
import type { VerificationScope } from "@quieter/orpc-client/query";
import type { QueryClient } from "@tanstack/react-query";

export const verificationCodesQueryOptions = (
  queryClient: QueryClient,
  mailboxId: string,
  scope: VerificationScope,
  enabled: boolean
) =>
  sharedCodeOptions(
    rpc,
    queryClient,
    mailboxId,
    scope,
    enabled && !isSandboxMailboxId(mailboxId)
  );
