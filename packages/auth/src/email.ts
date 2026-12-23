import { serverEnv } from "@quieter/env/server";
import {
  API_COMPATIBILITY_DATE,
  API_VERSION_HEADER,
  SEND_API_PATH,
} from "@quieter/mail/public-api";
import {
  areMailRecipientsAllowed,
  StagingRecipientError,
} from "@quieter/mail/staging-recipients";
import { render } from "@react-email/render";
import type { ReactElement } from "react";

import {
  MagicLinkEmail,
  OrganizationInvitationEmail,
  VerificationEmail,
} from "./emails";

type AuthMailInput = {
  react: ReactElement;
  subject: string;
  text: string;
  to: string;
};

const authMailSender = serverEnv.QUIETER_AUTH_MAIL_SENDER;
const shouldLogAuthMail = () =>
  serverEnv.QUIETER_AUTH_MAIL_MODE === "console" ||
  (serverEnv.NODE_ENV === "development" &&
    (serverEnv.QUIETER_MAIL_API_KEY === null ||
      serverEnv.QUIETER_MAIL_API_KEY === undefined ||
      serverEnv.QUIETER_MAIL_API_KEY === ""));

const getBaseUrlFromConfiguredMailUrl = (value: string) => {
  const url = new URL(value);
  const normalizedPath = url.pathname.replace(/\/+$/u, "");

  if (normalizedPath.endsWith(SEND_API_PATH)) {
    url.pathname = normalizedPath.slice(0, -SEND_API_PATH.length) || "/";
    url.search = "";
    url.hash = "";
  }

  return url.href;
};

const parseSendError = async (response: Response) => {
  const body = await response
    .json()
    .then((value: unknown) =>
      typeof value === "object" && value !== null && "error" in value
        ? String(value.error)
        : null
    )
    .catch(() => null);

  return body ?? `quieter API returned ${response.status}.`;
};

const getAuthMailBaseUrl = () => {
  const configuredUrl = serverEnv.QUIETER_MAIL_API_URL;

  if (
    configuredUrl !== null &&
    configuredUrl !== undefined &&
    configuredUrl !== ""
  ) {
    return getBaseUrlFromConfiguredMailUrl(configuredUrl);
  }

  return serverEnv.BETTER_AUTH_URL ?? "http://localhost:3000";
};

export const sendAuthMail = async (input: AuthMailInput) => {
  if (!areMailRecipientsAllowed([input.to])) {
    throw new StagingRecipientError();
  }
  if (serverEnv.QUIETER_DEPLOYMENT_ENV !== "staging" && shouldLogAuthMail()) {
    process.stdout.write(
      `${[
        `Auth email for ${input.to}: ${input.subject}`,
        input.text,
        "Set QUIETER_MAIL_API_KEY to send through the configured mail API.",
      ].join("\n\n")}\n`
    );
    return "logged" as const;
  }

  const apiKey = serverEnv.QUIETER_MAIL_API_KEY;

  if (apiKey === null || apiKey === undefined || apiKey === "") {
    throw new Error("QUIETER_MAIL_API_KEY is required to send auth email.");
  }

  const response = await fetch(new URL(SEND_API_PATH, getAuthMailBaseUrl()), {
    body: JSON.stringify({
      from: authMailSender,
      html: await render(input.react),
      subject: input.subject,
      text: input.text,
      to: input.to,
    }),
    headers: {
      [API_VERSION_HEADER]: API_COMPATIBILITY_DATE,
      accept: "application/json",
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    method: "POST",
  });

  if (!response.ok) {
    throw new Error(
      `Could not send auth email. Mail API returned ${response.status}: ${await parseSendError(
        response
      )}`
    );
  }
  return "sent" as const;
};

export const sendVerificationEmail = async (input: {
  email: string;
  url: string;
}) => {
  await sendAuthMail({
    react: VerificationEmail({ url: input.url }),
    subject: "Verify your quieter email",
    text: `Confirm this email address to finish setting up quieter.\n\n${input.url}`,
    to: input.email,
  });
};

export const sendMagicLinkEmail = async (input: {
  email: string;
  url: string;
}) => {
  await sendAuthMail({
    react: MagicLinkEmail({ url: input.url }),
    subject: "Sign in to quieter",
    text: `Use this link to sign in to quieter.\n\n${input.url}`,
    to: input.email,
  });
};

export const sendOrganizationInvitationEmail = async (input: {
  email: string;
  organizationName: string;
  url: string;
}) =>
  await sendAuthMail({
    react: OrganizationInvitationEmail(input),
    subject: "You’ve been invited to join a team on quieter",
    text: `Sign in with the email address that received this invitation to join ${input.organizationName}.\n\n${input.url}`,
    to: input.email,
  });
