import { getMailboxesQueryKey } from "@quieter/app/lib/mailboxes-query";
import { rpc } from "@quieter/app/lib/orpc";
import { appRuntime, openExternalUrl } from "@quieter/app/runtime";
import type { QueryClient } from "@tanstack/react-query";

export const openGoogleAccountLink = async (input: {
  capability?: "calendar";
  loginHint?: string;
  mailboxId?: string;
  organizationId?: string;
  queryClient: QueryClient;
  returnTo: string;
}) => {
  const { queryClient, returnTo, ...operation } = input;
  if (appRuntime.openDesktopSetup) {
    const setup = await rpc.connectors.createDesktopSetup({
      ...operation,
      kind: "gmail",
    });
    await appRuntime.openDesktopSetup({ ...setup, returnTo });
    return;
  }
  const { authorizationUrl } = await rpc.mail.startGmailConnection({
    ...operation,
    returnTo,
  });
  await queryClient.invalidateQueries({
    exact: true,
    queryKey: getMailboxesQueryKey(),
    refetchType: "none",
  });
  await openExternalUrl(authorizationUrl);
};
