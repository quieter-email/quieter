import type { consoleAccess } from "@quieter/mail/workspace";
import type { RouterOutputs } from "@quieter/orpc-client";
import type { IconName } from "@quieter/ui-native";

export type SettingsUser = { email: string; name: string };
export type SettingsMailbox =
  RouterOutputs["mail"]["listMailboxes"]["groups"][number]["mailboxes"][number];
export type SettingsTeam = NonNullable<
  RouterOutputs["onboarding"]["getState"]
>["organizations"][number];
export type BillingAccount = RouterOutputs["billing"]["overview"]["account"];
export type PreferenceSheet =
  | "workspace"
  | "default-mailbox"
  | "start-of-week"
  | "time-format";

export const personalSections = [
  {
    icon: "CreditCard",
    id: "billing",
    label: "Billing",
    terms: "plan subscription spending usage payments",
  },
  {
    icon: "SlidersHorizontal",
    id: "overview",
    label: "Preferences",
    terms:
      "mail calendar sending date time format undo send default mailbox start of week workspace console startup shortcut",
  },
  {
    icon: "Palette",
    id: "appearance",
    label: "Appearance",
    terms: "theme light dark labels label style dot outline filled",
  },
  {
    icon: "Sparkles",
    id: "ai",
    label: "Memories",
    terms: "personalization assistant memory",
  },
  {
    icon: "Plug",
    id: "connectors",
    label: "Connected apps",
    terms: "integrations reconnect",
  },
] as const satisfies readonly {
  id: string;
  label: string;
  icon: IconName;
  terms: string;
}[];

export const teamSections = [
  {
    icon: "Settings",
    id: "overview",
    label: "General",
    terms: "team name address leave",
  },
  {
    icon: "Users",
    id: "members",
    label: "Members and invitations",
    terms: "roles owner admin invite invitations",
  },
  {
    icon: "Inbox",
    id: "mailboxes",
    label: "Mailboxes",
    terms:
      "email inbox defaults slack discord notifications webhook picture avatar photo apps imap",
  },
  {
    icon: "Tags",
    id: "divisions",
    label: "Divisions",
    terms: "group permissions grants",
  },
  {
    icon: "MailCheck",
    id: "delivery",
    label: "Mailbox activity",
    terms: "delivery email sending tracking",
  },
  {
    icon: "Sparkles",
    id: "agent-inboxes",
    label: "Agent inboxes",
    terms: "agent credential key access automation managed mailbox",
  },
  {
    icon: "Gauge",
    id: "billing",
    label: "Usage and limits",
    terms: "billing usage pricing",
  },
  {
    icon: "Send",
    id: "console",
    label: "Console",
    terms: "transactional email sending",
  },
] as const satisfies readonly {
  id: string;
  label: string;
  icon: IconName;
  terms: string;
}[];

export const consoleSections = [
  {
    icon: "CircleCheck",
    id: "start",
    label: "Get started",
    terms: "setup test sending",
  },
  { icon: "Send", id: "emails", label: "Emails", terms: "sent transactional" },
  { icon: "Gauge", id: "delivery", label: "Analytics", terms: "delivery" },
  {
    icon: "ShieldBan",
    id: "suppressions",
    label: "Blocked recipients",
    terms: "suppressions",
  },
  { icon: "Globe", id: "domains", label: "Domains", terms: "addresses dns" },
  {
    icon: "Inbox",
    id: "mailboxes",
    label: "Mailboxes",
    terms: "defaults send-only",
  },
  { icon: "Users", id: "members", label: "Members", terms: "invite" },
  {
    icon: "KeyRound",
    id: "api-keys",
    label: "API keys",
    terms: "developer credentials",
  },
] as const satisfies readonly {
  id: keyof typeof consoleAccess;
  label: string;
  icon: IconName;
  terms: string;
}[];

export type SettingsPage =
  | {
      kind: "personal";
      id: "account" | (typeof personalSections)[number]["id"];
    }
  | {
      kind: "team";
      id:
        | "console"
        | "overview"
        | "domains"
        | "divisions"
        | "billing"
        | "mailboxes";
      teamId: string;
    }
  | { kind: "mailbox"; mailboxId: string; teamId: string };

const currency = new Intl.NumberFormat(undefined, {
  currency: "USD",
  style: "currency",
});
export const formatCents = (cents: number) => currency.format(cents / 100);

export const formatPlan = (billing: BillingAccount) => {
  if (!billing.isAvailable) {
    return "Unavailable";
  }
  if (billing.hasUnlimitedAccess) {
    return "Unlimited";
  }
  if (billing.product === "pro") {
    return "Pro";
  }
  return billing.product === "managed" ? "Managed" : "No plan";
};
