import type {
  MailboxSettingsSection,
  SettingsControlId,
  SettingsDestination,
} from "@quieter/app/features/settings/domain/settings-destination";
import { SETTINGS_TITLES } from "@quieter/app/features/settings/domain/settings-navigation";

type SearchTerms = { title: string; keywords: string };

/** A setting that can be changed directly in the search results. */
export type SettingsControlEntry = SearchTerms & {
  control: SettingsControlId;
  scope: "personal";
  tab: "ai" | "appearance" | "overview";
  webOnly?: boolean;
};

/** A page, or part of one, that opens from the search results. */
export type SettingsPageEntry = SearchTerms &
  SettingsDestination & {
    control?: never;
    description: string;
    id: string;
  } & (
    | { scope: "personal"; developmentOnly?: boolean }
    | { scope: "team"; teamName?: string }
    | {
        scope: "mailbox";
        section: MailboxSettingsSection;
        teamName?: string;
      }
  );

export type SettingsSearchEntry = SettingsControlEntry | SettingsPageEntry;

/** Listed in the order the settings appear on their pages. */
export const SETTINGS_SEARCH_ENTRIES: readonly SettingsSearchEntry[] = [
  {
    description: "Profile and account security",
    id: "account",
    keywords:
      "name email profile picture avatar photo upload password passkey sign out delete account",
    scope: "personal",
    tab: "account",
    title: "Account",
  },
  {
    description: "Plan, credits, shared usage and payments",
    id: "billing",
    keywords:
      "billing plan invoice receipt seats credits top up automatic subscription payment",
    scope: "personal",
    tab: "billing",
    title: "Billing",
  },
  {
    description: "Connected services for chat",
    id: "connectors",
    keywords:
      "integrations connectors linear notion todoist clickup outlook calendar onedrive oauth services",
    scope: "personal",
    tab: "connectors",
    title: "Connected apps",
  },
  {
    description: "Local demo mailboxes",
    developmentOnly: true,
    id: "development",
    keywords: "demo mode local debug sandbox",
    scope: "personal",
    tab: "development",
    title: "Development",
  },
  {
    control: "workspace",
    keywords: "default startup mail console home workspace",
    scope: "personal",
    tab: "overview",
    title: "Open on startup",
  },
  {
    control: "workspace-shortcut",
    keywords: "mail console switch sidebar pin",
    scope: "personal",
    tab: "overview",
    title: "Workspace shortcut",
  },
  {
    control: "default-view",
    keywords:
      "default view startup opening start inbox important unread calendar compose",
    scope: "personal",
    tab: "overview",
    title: "Default view",
  },
  {
    control: "default-mailbox",
    keywords: "default mailbox inbox all inboxes startup opening start",
    scope: "personal",
    tab: "overview",
    title: "Default mailbox",
  },
  {
    control: "time-format",
    keywords: "date time format 12 24 hour clock am pm regional calendar",
    scope: "personal",
    tab: "overview",
    title: "Time format",
  },
  {
    control: "start-of-week",
    keywords: "date time calendar first start week monday sunday day regional",
    scope: "personal",
    tab: "overview",
    title: "Start of week",
  },
  {
    control: "undo-send",
    keywords: "undo send unsend recall delay hold cancel mistake sending",
    scope: "personal",
    tab: "overview",
    title: "Undo Send",
  },
  {
    control: "allow-external-images",
    keywords: "reading remote external images messages",
    scope: "personal",
    tab: "overview",
    title: "Allow external images",
  },
  {
    control: "cookie-and-analytics-preferences",
    keywords: "privacy consent tracking cookies analytics",
    scope: "personal",
    tab: "overview",
    title: "Cookie and analytics preferences",
    webOnly: true,
  },
  {
    control: "theme",
    keywords:
      "dark mode light theme system device colors obsidian paper atmosphere porcelain blue hour aurora ember lilac haze silver sand caustic eclipse",
    scope: "personal",
    tab: "appearance",
    title: "Theme",
  },
  {
    control: "mail-layout",
    keywords: "mail layout one two panels full split view reading inbox list",
    scope: "personal",
    tab: "appearance",
    title: "Mail layout",
  },
  {
    control: "include-sent-in-inbox",
    keywords: "sent outgoing mail inbox all inboxes messages replies",
    scope: "personal",
    tab: "appearance",
    title: "Include Sent in Inbox",
  },
  {
    control: "mobile-done-action",
    keywords: "mobile phone swipe touch gesture button archive mark done inbox",
    scope: "personal",
    tab: "appearance",
    title: "Mobile Done action",
  },
  {
    control: "label-style",
    keywords: "label labels pill chip tag outline filled style color look",
    scope: "personal",
    tab: "appearance",
    title: "Label style",
  },
  {
    control: "show-shortcut-hints",
    keywords:
      "keyboard keybind hotkeys hints buttons sidebar show hide display",
    scope: "personal",
    tab: "appearance",
    title: "Show shortcut hints",
  },
  {
    control: "character-shortcuts",
    keywords:
      "single key letter number punctuation hotkeys keyboard enable disable",
    scope: "personal",
    tab: "appearance",
    title: "Character shortcuts",
  },
  {
    control: "keyboard-shortcuts",
    keywords: "hotkeys keyboard bindings",
    scope: "personal",
    tab: "appearance",
    title: "Keyboard shortcuts",
  },
  {
    control: "safety-retention",
    keywords: "privacy data model training opt out zero retention zdr",
    scope: "personal",
    tab: "ai",
    title: "Allow safety retention",
  },
  {
    control: "automatic-learning",
    keywords:
      "automatic learning recent received sent mail writing style onboarding retry",
    scope: "personal",
    tab: "ai",
    title: "Learn automatically",
  },
  {
    description: "Search, edit and delete saved memories",
    id: "view-memory",
    keywords: "view add knowledge context personalization tone style people",
    scope: "personal",
    tab: "ai",
    title: "Memories",
  },
  {
    description: "Remove everything saved so far",
    id: "memory",
    keywords: "forget memory knowledge reset personalization",
    scope: "personal",
    tab: "ai",
    title: "Delete all memories",
  },
  {
    description: "Team name and address",
    id: "general",
    keywords: "general slug picture avatar logo photo upload leave delete",
    organizationView: "overview",
    scope: "team",
    tab: "organization",
    title: "Team details",
  },
  {
    description: "People in the team and their roles",
    id: "members",
    keywords: "members & invitations invite teammate people invitation role",
    organizationView: "members",
    scope: "team",
    tab: "organization",
    title: "Members and invitations",
  },
  {
    description: "Mailbox access for groups of people",
    id: "divisions",
    keywords: "division groups permissions mailbox members",
    organizationView: "divisions",
    scope: "team",
    tab: "organization",
    title: "Divisions",
  },
  {
    description: "Mail routing and setup in Console",
    id: "domains",
    keywords: "dns domain routing verification",
    organizationView: "domains",
    scope: "team",
    tab: "organization",
    title: "Domains",
  },
  {
    description: "Tracking and metrics",
    id: "delivery",
    keywords: "tracking metrics delivery analytics mailbox activity",
    organizationView: "delivery",
    scope: "team",
    tab: "organization",
    title: "Mailbox activity",
  },
  {
    description: "Bounces and complaints in Console",
    id: "blocked",
    keywords: "bounces complaints spam suppressions",
    organizationView: "suppressions",
    scope: "team",
    tab: "organization",
    title: "Blocked recipients",
  },
  {
    description: "Team safety limits",
    id: "usage",
    keywords: "sending usage limits added credits",
    organizationView: "billing",
    scope: "team",
    section: "usage",
    tab: "organization",
    title: "Usage & limits",
  },
  {
    description: "Keys for sending with the API in Console",
    id: "keys",
    keywords: "api keys tokens",
    organizationView: "api-keys",
    scope: "team",
    tab: "organization",
    title: "API keys",
  },
  {
    description: "Addresses and keys for agents",
    id: "agent-inboxes",
    keywords: "agents ai inboxes addresses keys automation",
    organizationView: "agent-inboxes",
    scope: "team",
    tab: "organization",
    title: "Agent inboxes",
  },
  {
    description: "Connections and access",
    id: "mailboxes",
    keywords: "gmail mailbox inbox picture avatar photo upload add connect",
    scope: "team",
    tab: "mailboxes",
    title: "Mailboxes",
  },
  {
    description: "Preferences for mailboxes that use the team default",
    id: "mailbox-defaults",
    keywords:
      "default preferences important mail auto label verification codes api messages team mailboxes gmail",
    organizationView: "mailbox-defaults",
    scope: "team",
    tab: "organization",
    title: "Mailbox defaults",
  },
  {
    description: "Related search, automatic labels and older mail",
    id: "intelligence",
    keywords:
      "automatic labels auto labeling automation important mail priority mailboxes related email search older mail history usage cost",
    scope: "mailbox",
    section: "intelligence",
    tab: "mailboxes",
    title: "Mailbox intelligence",
  },
  {
    description: "Connect other mail apps",
    id: "email-apps",
    keywords:
      "imap app password external mail client connect phone desktop server port mailboxes",
    scope: "mailbox",
    section: "email-apps",
    tab: "mailboxes",
    title: "Email apps",
  },
];

export type SettingsSearchGroup = {
  entries: SettingsSearchEntry[];
  id: string;
  title: string;
};

const settingsEntryGroup = (entry: SettingsSearchEntry) => {
  if (entry.scope !== "personal") {
    return { id: `team-${entry.organizationId}`, title: entry.teamName ?? "" };
  }
  return entry.control !== undefined || entry.tab === "ai"
    ? { id: entry.tab, title: SETTINGS_TITLES[entry.tab] }
    : { id: "account", title: "Your account" };
};

/** Groups follow their best match, so the closest result stays on top. */
export const groupSettingsEntries = (
  entries: readonly SettingsSearchEntry[]
): SettingsSearchGroup[] => {
  const groups = new Map<string, SettingsSearchGroup>();
  for (const entry of entries) {
    const { id, title } = settingsEntryGroup(entry);
    const group = groups.get(id);
    if (group) {
      group.entries.push(entry);
    } else {
      groups.set(id, { entries: [entry], id, title });
    }
  }
  return [...groups.values()];
};

const editDistance = (left: string, right: string) => {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= right.length; column += 1) {
      current[column] = Math.min(
        (current[column - 1] ?? 0) + 1,
        (previous[column] ?? 0) + 1,
        (previous[column - 1] ?? 0) +
          (left[row - 1] === right[column - 1] ? 0 : 1)
      );
    }
    previous = current;
  }
  return previous[right.length] ?? left.length;
};

export const matchSettingsEntries = (
  query: string,
  {
    includeDevelopment,
    entries = SETTINGS_SEARCH_ENTRIES,
  }: { includeDevelopment: boolean; entries?: readonly SettingsSearchEntry[] }
) => {
  const normalized = query.trim().toLowerCase().slice(0, 160);
  if (!normalized) {
    return [];
  }
  const tokens = normalized.split(/\s+/u);
  const matches = entries
    .flatMap((entry) => {
      if (
        !includeDevelopment &&
        "developmentOnly" in entry &&
        entry.developmentOnly === true
      ) {
        return [];
      }
      const title = entry.title.toLowerCase();
      if (title === normalized) {
        return [{ entry, score: -2 }];
      }
      if (title.startsWith(normalized)) {
        return [{ entry, score: -1 }];
      }
      const description = entry.control === undefined ? entry.description : "";
      const words =
        `${title} ${entry.keywords} ${description} ${settingsEntryGroup(entry).title}`
          .toLowerCase()
          .split(/\s+/u);
      let score = 0;
      for (const token of tokens) {
        const distance = Math.min(
          ...words.map((word) =>
            word.includes(token) ? 0 : editDistance(token, word)
          )
        );
        if (distance > Math.min(2, Math.floor(token.length / 3))) {
          return [];
        }
        score += distance;
      }
      return [{ entry, score }];
    })
    .toSorted((left, right) => left.score - right.score);
  // Close spellings only help when nothing matches the query as typed.
  const hasExactMatch = matches.some(({ score }) => score <= 0);
  return matches.flatMap(({ entry, score }) =>
    hasExactMatch && score > 0 ? [] : [entry]
  );
};
