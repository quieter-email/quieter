import { ORPCError } from "@orpc/server";
import { assertLocalMailApiFixtureDatabase } from "@quieter/database/client";
import type { MailSendSnapshot } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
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
    "bcc" | "cc" | "kind" | "replyTo" | "sender" | "to"
  >
) => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV !== "local") {
    return false;
  }
  if (
    serverEnv.QUIETER_LOCAL_MAIL_TRANSPORT !== "fixture" ||
    snapshot.kind !== "api"
  ) {
    throw new ORPCError("FORBIDDEN", {
      message:
        "External mail delivery requires a deployed environment. Use local mail fixtures for development.",
    });
  }
  assertLocalMailApiFixtureDatabase();
  const addresses = [
    snapshot.sender,
    ...snapshot.to,
    ...snapshot.cc,
    ...snapshot.bcc,
    ...snapshot.replyTo,
  ];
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
