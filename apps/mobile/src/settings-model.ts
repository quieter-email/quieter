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
      "mail calendar sending date time format undo send default mailbox start of week",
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
    label: "Members",
    terms: "roles owner admin invite invitations",
  },
  {
    icon: "Inbox",
    id: "mailboxes",
    label: "Mailboxes",
    terms: "email inbox defaults",
  },
  {
    icon: "Tags",
    id: "divisions",
    label: "Divisions",
    terms: "group permissions grants",
  },
  { icon: "Globe", id: "domains", label: "Domains", terms: "addresses dns" },
  {
    icon: "MailCheck",
    id: "delivery",
    label: "Delivery",
    terms: "email sending tracking",
  },
  {
    icon: "ShieldBan",
    id: "suppressions",
    label: "Blocked recipients",
    terms: "delivery suppressions email",
  },
  {
    icon: "Gauge",
    id: "billing",
    label: "Usage and limits",
    terms: "billing usage pricing",
  },
  {
    icon: "KeyRound",
    id: "api-keys",
    label: "API keys",
    terms: "developer credentials",
  },
] as const satisfies readonly {
  id: string;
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
      id: "overview" | "domains" | "divisions" | "billing" | "mailboxes";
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
