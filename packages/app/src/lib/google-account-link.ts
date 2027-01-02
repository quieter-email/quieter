import { mailFeatures } from "@quieter/app/env";
import { getMailboxesQueryKey } from "@quieter/app/lib/mailboxes-query";
import { rpc } from "@quieter/app/lib/orpc";
import { appRuntime, openExternalUrl } from "@quieter/app/runtime";
import type { QueryClient } from "@tanstack/react-query";

const gmailSetupHint = mailFeatures.gmail
  ? "Connect Gmail to start reading and sending mail."
  : "Gmail connections are disabled on this site.";

export const mailboxSetupHint = mailFeatures.managed
  ? "Create a mailbox on your own domain."
  : gmailSetupHint;

export const openGoogleAccountLink = async (input: {
  capability?: "calendar";
  loginHint?: string;
  mailboxId?: string;
  organizationId?: string;
  queryClient: QueryClient;
  returnTo: string;
}) => {
  if (!mailFeatures.gmail) {
    throw new Error("Gmail connections are disabled on this site.");
  }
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
