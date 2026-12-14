import { ORPCError } from "@orpc/server";
import { assertLocalMailApiFixtureDatabase } from "@quieter/database/client";
import type { MailSendSnapshot } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { AGENT_INBOX_DOMAIN } from "@quieter/mail/agent-inboxes";
import { getSendEnvelopeAddress } from "@quieter/mail/send";

export const assertLocalMailDomain = () => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV === "local") {
    throw new ORPCError("FORBIDDEN", {
      message:
        "Domain registration requires a deployed environment. Use local mail fixtures for development.",
    });
  }
};

export const resolveLocalMailTransport = (
  snapshot: Pick<
    MailSendSnapshot,
    "agentCredentialId" | "bcc" | "cc" | "kind" | "replyTo" | "sender" | "to"
  >
) => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV !== "local") {
    return false;
  }
  const sender = getSendEnvelopeAddress(snapshot.sender);
  const hosted =
    snapshot.kind === "mailbox" && sender.endsWith(`@${AGENT_INBOX_DOMAIN}`);
  if (
    serverEnv.QUIETER_LOCAL_MAIL_TRANSPORT !== "fixture" ||
    (snapshot.kind !== "api" &&
      !hosted &&
      snapshot.agentCredentialId === undefined)
  ) {
    throw new ORPCError("FORBIDDEN", {
      message:
        "External mail delivery requires a deployed environment. Use local mail fixtures for development.",
    });
  }
  assertLocalMailApiFixtureDatabase();
  const addresses = [...snapshot.to, ...snapshot.cc, ...snapshot.bcc];
  if (!hosted) {
    addresses.push(sender);
  }
  for (const address of snapshot.replyTo) {
    if (getSendEnvelopeAddress(address) !== sender) {
      addresses.push(address);
    }
  }
  if (
    addresses.some(
      (address) =>
        !getSendEnvelopeAddress(address).endsWith("@mail-api.example.test")
    )
  ) {
    throw new ORPCError("FORBIDDEN", {
      message:
        "Use only @mail-api.example.test addresses with the local transport.",
    });
  }
  return true;
};
