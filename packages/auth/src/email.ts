import { serverEnv } from "@quieter/env/server";
import {
  API_COMPATIBILITY_DATE,
  API_VERSION_HEADER,
  SEND_API_PATH,
} from "@quieter/mail/public-api";
import { render } from "@react-email/render";
import type { ReactElement } from "react";

import {
  AutoTopUpFailedEmail,
  InboundMailNoticeEmail,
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

const appName = serverEnv.BETTER_AUTH_APP_NAME;
const authMailSender = serverEnv.QUIETER_AUTH_MAIL_SENDER;
const officialDomain = /(?:^|[.@])quieter\.(?:email|dev)\.?$/iu;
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

  return body ?? `Mail API returned ${response.status}.`;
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

/** The address cannot receive mail, for example because it bounced before. */
export class UndeliverableAuthMailError extends Error {
  override name = "UndeliverableAuthMailError";
}

export const sendAuthMail = async (input: AuthMailInput) => {
  if (
    serverEnv.QUIETER_SELF_HOSTED === true &&
    (serverEnv.QUIETER_MAIL_API_URL?.startsWith("https://") !== true ||
      officialDomain.test(new URL(serverEnv.QUIETER_MAIL_API_URL).hostname) ||
      officialDomain.test(authMailSender))
  ) {
    throw new Error("Email delivery is disabled on this site.");
  }
  if (
    serverEnv.QUIETER_SELF_HOSTED !== true &&
    serverEnv.QUIETER_DEPLOYMENT_ENV !== "staging" &&
    shouldLogAuthMail()
  ) {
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
    ...(serverEnv.QUIETER_SELF_HOSTED === true && {
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    }),
  });

  if (!response.ok) {
    const message = `Could not send auth email. Mail API returned ${response.status}: ${await parseSendError(
      response
    )}`;
    throw response.status === 422
      ? new UndeliverableAuthMailError(message)
      : new Error(message);
  }
  return "sent" as const;
};

export const sendVerificationEmail = async (input: {
  email: string;
  url: string;
}) => {
  await sendAuthMail({
    react: VerificationEmail({ url: input.url }),
    subject: `Verify your ${appName} email`,
    text: `Confirm this email address to finish setting up ${appName}.\n\n${input.url}`,
    to: input.email,
  });
};

export const sendMagicLinkEmail = async (input: {
  email: string;
  url: string;
}) => {
  await sendAuthMail({
    react: MagicLinkEmail({ url: input.url }),
    subject: `Sign in to ${appName}`,
    text: `Use this link to sign in to ${appName}.\n\n${input.url}`,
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
    subject: `You’ve been invited to join a team on ${appName}`,
    text: `Sign in with the email address that received this invitation to join ${input.organizationName}.\n\n${input.url}`,
    to: input.email,
  });

export type InboundMailNotice = {
  email: string;
  reason: "plan" | "storage" | "usage";
  /** When mail stops, "soon" for a balance that is running out, "never" for a warning only, or null once it has. */
  stopsAt: Date | "never" | "soon" | null;
  teamNames: string[];
};

const noticeDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
  year: "numeric",
});

const inboundMailCauses = {
  plan: "The paid plan has ended.",
  storage: "Stored mail is over the limit of the plan.",
  usage: "Received mail has used up what the plan allows this period.",
} as const;

const inboundMailFixes = {
  plan: "Choose a plan",
  storage: "Delete mail permanently from Trash and Spam, or upgrade the plan,",
  usage: "Let incoming mail use credits, or upgrade the plan,",
} as const;

const describeInboundMailStop = (
  reason: keyof typeof inboundMailCauses,
  stopsAt: Exclude<InboundMailNotice["stopsAt"], "never">,
  teams: string
) => {
  const cause = inboundMailCauses[reason];
  const fix = inboundMailFixes[reason];
  if (stopsAt === null) {
    return {
      body: `${cause} New mail for ${teams} is no longer delivered, and senders get an error. ${fix} to receive mail again. Mail you already have stays available.`,
      title: "Incoming mail has stopped",
    };
  }
  if (stopsAt === "soon") {
    return {
      body: `Received mail has used most of what the plan allows this period. When it runs out, new mail for ${teams} stops until the next period, and senders get an error. ${fix} to keep receiving mail.`,
      title: "Incoming mail may stop soon",
    };
  }
  const when = `on ${noticeDate.format(stopsAt)}`;
  return {
    body: `${cause} New mail for ${teams} will stop arriving ${when}, and senders will get an error. ${fix} to keep receiving mail.`,
    title: `Incoming mail will stop ${when}`,
  };
};

const getBillingUrl = () =>
  new URL(
    "/settings?tab=billing",
    serverEnv.BETTER_AUTH_URL ?? "http://localhost:3000"
  ).href;

export const sendInboundMailNotice = async (input: InboundMailNotice) => {
  const { reason, stopsAt, teamNames } = input;
  const teams = new Intl.ListFormat("en").format(teamNames);
  const { body, title } =
    stopsAt === "never"
      ? {
          body: `Stored mail for ${teams} is over the limit of the plan. Mail keeps arriving, but you cannot add mailboxes or save drafts with large attachments. Upgrade the plan, or delete mail permanently from Trash and Spam.`,
          title: "Your mail storage is full",
        }
      : describeInboundMailStop(reason, stopsAt, teams);
  const url = getBillingUrl();
  return await sendAuthMail({
    react: InboundMailNoticeEmail({ body, cta: "Open billing", title, url }),
    subject: title,
    text: `${body}\n\n${url}`,
    to: input.email,
  });
};

export const sendAutoTopUpFailedEmail = async (email: string) => {
  const title = "Automatic top-up is off";
  const body =
    "Your card could not be charged, so automatic top-ups are off. You have not paid anything. Add credits yourself or update your card, then turn automatic top-ups back on.";
  const url = getBillingUrl();
  return await sendAuthMail({
    react: AutoTopUpFailedEmail({ body, title, url }),
    subject: title,
    text: `${body}\n\n${url}`,
    to: email,
  });
};
