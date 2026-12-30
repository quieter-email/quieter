import type { RouterInputs, RouterOutputs } from "@quieter/orpc";

import type { OlderMailFeature } from "./older-mail";

export type MailboxPreferenceKey =
  RouterInputs["organization"]["setMailboxPreference"]["key"];

export type MailboxPreferenceState =
  RouterOutputs["mail"]["getManagedMailboxDetails"]["mailboxPreferences"];

type MailboxPreference = {
  mailboxDescription?: string;
  description: string;
  requiresAutomationAccess: boolean;
  title: string;
};

export const MAILBOX_PREFERENCES = {
  autoLabelEnabled: {
    description: "Label new Inbox mail using existing labels.",
    mailboxDescription: "Label new Inbox mail using existing shared labels.",
    requiresAutomationAccess: true,
    title: "Auto-label",
  },
  importantMailEnabled: {
    description:
      "Show Important and let AI identify important messages in mailboxes that use team defaults.",
    mailboxDescription:
      "Show Important and let AI identify important messages for everyone using this mailbox.",
    requiresAutomationAccess: false,
    title: "Important mail",
  },
  includeApiSentMessages: {
    description:
      "Show new messages sent from the mailbox address through the team API. Applies to team mailboxes only.",
    mailboxDescription:
      "Show new messages sent from this exact address through the team API.",
    requiresAutomationAccess: false,
    title: "Include API messages",
  },
  verificationCodeExtraction: {
    description:
      "Check likely code emails using team credits. Codes supplied by your mail provider still appear when this is off.",
    requiresAutomationAccess: true,
    title: "Find verification codes with AI",
  },
} as const satisfies Record<MailboxPreferenceKey, MailboxPreference>;

export const INTELLIGENCE_PREFERENCES = [
  { feature: "importance", key: "importantMailEnabled" },
  { feature: "autoLabel", key: "autoLabelEnabled" },
  { feature: undefined, key: "verificationCodeExtraction" },
] as const satisfies readonly {
  feature: OlderMailFeature | undefined;
  key: MailboxPreferenceKey;
}[];

export const TEAM_MAILBOX_PREFERENCE_ORDER = [
  "includeApiSentMessages",
  "importantMailEnabled",
  "autoLabelEnabled",
  "verificationCodeExtraction",
] as const satisfies readonly MailboxPreferenceKey[];
