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
  if (appRuntime.openDesktopSetup) {
    const setup = await rpc.connectors.createDesktopSetup({
      kind: "gmail",
      loginHint: input.loginHint,
      mailboxId: input.mailboxId,
      organizationId: input.organizationId,
    });
    await appRuntime.openDesktopSetup({ ...setup, returnTo: input.returnTo });
    return;
  }
  const { authorizationUrl } = await rpc.mail.startGmailConnection({
    capability: input.capability,
    loginHint: input.loginHint,
    mailboxId: input.mailboxId,
    organizationId: input.organizationId,
    returnTo: input.returnTo,
  });
  await input.queryClient.invalidateQueries({
    exact: true,
    queryKey: getMailboxesQueryKey(),
    refetchType: "none",
  });
  await openExternalUrl(authorizationUrl);
};
