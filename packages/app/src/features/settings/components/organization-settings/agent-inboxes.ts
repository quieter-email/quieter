import { rpc } from "@quieter/app/lib/orpc";
import { AGENT_INBOX_DOMAIN } from "@quieter/mail/agent-inboxes";
import type { RouterOutputs } from "@quieter/orpc";
import { queryOptions } from "@tanstack/react-query";

export type AgentInboxesOverview = RouterOutputs["agentInboxes"]["overview"];
export type AgentCredential = AgentInboxesOverview["credentials"][number];
export type AgentInbox = AgentInboxesOverview["inboxes"][number];

export type AgentCredentialStatus = "active" | "expired" | "revoked";
export type AgentInboxStatus = "active" | "expired" | "retired";

export const getAgentInboxesQueryKey = (organizationId: string) =>
  ["agent-inboxes", organizationId] as const;

export const agentInboxesQueryOptions = (
  organizationId: string,
  credentialId = "",
  keyPage = 0,
  inboxPage = 0
) =>
  queryOptions({
    queryFn: async () =>
      await rpc.agentInboxes.overview({
        credentialId,
        inboxPage,
        keyPage,
        organizationId,
      }),
    queryKey: [
      ...getAgentInboxesQueryKey(organizationId),
      credentialId,
      keyPage,
      inboxPage,
    ],
    refetchInterval: ({ state: { data } }) => {
      let delay = 60_000;
      if (data) {
        const now = Date.now();
        for (const row of [...data.credentials, ...data.inboxes]) {
          if (row.expiresAt !== null) {
            const remaining = Date.parse(row.expiresAt) - now;
            if (remaining > 0) {
              delay = Math.min(delay, remaining);
            }
          }
        }
      }
      return delay;
    },
    staleTime: 15_000,
  });

const hasPassed = (value: string | null, now: number) =>
  value !== null && Date.parse(value) <= now;

export const getAgentCredentialStatus = (
  credential: Pick<AgentCredential, "revokedAt" | "expiresAt">,
  now: number
): AgentCredentialStatus => {
  if (credential.revokedAt !== null) {
    return "revoked";
  }
  return hasPassed(credential.expiresAt, now) ? "expired" : "active";
};

export const getAgentInboxStatus = (
  inbox: AgentInbox,
  now: number
): AgentInboxStatus => {
  if (inbox.retiredAt !== null) {
    return "retired";
  }
  return hasPassed(inbox.expiresAt, now) ? "expired" : "active";
};

export const getAgentCredentialDomains = (
  credential: AgentCredential,
  overview: Pick<AgentInboxesOverview, "domains" | "platformEnabled">
) => [
  ...(credential.allowPlatform && overview.platformEnabled
    ? [AGENT_INBOX_DOMAIN]
    : []),
  ...overview.domains
    .filter((domain) => credential.domainIds.includes(domain.id))
    .map((domain) => domain.domain),
];

const dateFormatter = new Intl.DateTimeFormat("en", {
  day: "numeric",
  month: "short",
});
const datedYearFormatter = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
});
const relativeFormatter = new Intl.RelativeTimeFormat("en", {
  numeric: "auto",
});

export const formatAgentDate = (value: string | Date, now: number) => {
  const date = typeof value === "string" ? new Date(value) : value;
  return date.getFullYear() === new Date(now).getFullYear()
    ? dateFormatter.format(date)
    : datedYearFormatter.format(date);
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const formatAgentTimeUntil = (value: string, now: number) => {
  const remaining = Date.parse(value) - now;
  if (remaining < MINUTE) {
    return "in less than a minute";
  }
  if (remaining < HOUR) {
    return relativeFormatter.format(Math.floor(remaining / MINUTE), "minute");
  }
  if (remaining < DAY) {
    return relativeFormatter.format(
      Math.max(1, Math.round(remaining / HOUR)),
      "hour"
    );
  }
  return relativeFormatter.format(Math.round(remaining / DAY), "day");
};

export const isAgentExpirySoon = (value: string, now: number) =>
  Date.parse(value) - now < DAY;

export const AGENT_INBOX_LIFETIMES = [
  { duration: "24h", label: "1 day", milliseconds: DAY },
  { duration: "7d", label: "7 days", milliseconds: 7 * DAY },
  { duration: "30d", label: "30 days", milliseconds: 30 * DAY },
] as const;
