export const CATALOG_GROUPS = [
  { id: "foundations", title: "Foundations" },
  { id: "actions", title: "Actions and feedback" },
  { id: "inputs", title: "Inputs" },
  { id: "navigation", title: "Menus and navigation" },
  { id: "mail", title: "Mail" },
  { id: "layouts", title: "Layouts" },
  { id: "data", title: "Data and time" },
] as const;

export type CatalogGroupId = (typeof CATALOG_GROUPS)[number]["id"];

export type CatalogSection = {
  description?: string;
  group: CatalogGroupId;
  id: string;
  keywords: readonly string[];
  title: string;
};

// Listed in the internal route's reading order. The public catalog regroups
// them by `CATALOG_GROUPS` without changing the order inside each group.
export const CATALOG_SECTIONS = [
  {
    description:
      "The command palette lists grouped actions with leading icons, compact keycaps and reasons for unavailable actions. Editor suggestions use the popup chrome of the same component.",
    group: "navigation",
    id: "command-menu",
    keywords: ["command palette", "keyboard", "shortcuts", "actions"],
    title: "Command menu",
  },
  {
    description:
      "A quiet map for long threads. Move toward the marks to feel the pull, then get closer to preview a message.",
    group: "navigation",
    id: "thread-navigator",
    keywords: ["thread rail", "minimap", "conversation", "scroll"],
    title: "Thread navigator",
  },
  {
    description:
      "Canvas, Panel, Section and Detail establish the same hierarchy across every view. Semantic action and state roles remain independent.",
    group: "foundations",
    id: "surfaces",
    keywords: [
      "colors",
      "tokens",
      "canvas",
      "panel",
      "section",
      "detail",
      "selection",
    ],
    title: "Surfaces",
  },
  {
    group: "foundations",
    id: "surface-composition",
    keywords: ["surface", "workspace header", "nesting", "inset", "panel"],
    title: "Surface composition",
  },
  {
    description:
      "The workspace and its full-width side panel move together without scaling the content.",
    group: "layouts",
    id: "workspace-dock",
    keywords: ["side panel", "dock", "split view", "workspace"],
    title: "Workspace dock",
  },
  {
    description:
      "Sample shared account usage. Hover or focus a category for each team's contribution, or a team for its breakdown.",
    group: "data",
    id: "usage-summary",
    keywords: ["usage", "billing", "bar chart", "breakdown", "teams"],
    title: "Usage summary",
  },
  {
    group: "data",
    id: "composition-chart",
    keywords: ["chart", "share", "donut", "subscriptions"],
    title: "Composition chart",
  },
  {
    group: "foundations",
    id: "borders",
    keywords: ["border", "divider", "separator", "outline"],
    title: "Borders",
  },
  {
    description:
      "Product icons share one stroke weight. Small controls use 14px icons, standard controls use 16px, and prominent actions use 20px.",
    group: "foundations",
    id: "icons",
    keywords: ["icon", "stroke", "sizes"],
    title: "Icons",
  },
  {
    description:
      "Every size in the product comes from this scale. No arbitrary sizes: if a design lands between two steps, take the smaller one.",
    group: "foundations",
    id: "typography",
    keywords: [
      "type scale",
      "fonts",
      "text",
      "headings",
      "truncation",
      "chat message",
    ],
    title: "Typography",
  },
  {
    group: "mail",
    id: "sender-avatars",
    keywords: ["avatar", "sender", "profile picture", "initials"],
    title: "Sender avatars",
  },
  {
    description:
      "Stacked rows keep two lines, or three with a compact footer. Adaptive rows place the sender, subject, and metadata on one line when their list container is wide enough.",
    group: "mail",
    id: "mail-list-rows",
    keywords: ["inbox", "list", "row", "attachments", "hover actions"],
    title: "Mail list rows",
  },
  {
    group: "actions",
    id: "success-feedback",
    keywords: ["success pulse", "confirmation", "animation"],
    title: "Success feedback",
  },
  {
    group: "actions",
    id: "toasts",
    keywords: ["toast", "notification", "undo", "snackbar"],
    title: "Toasts",
  },
  {
    group: "actions",
    id: "buttons",
    keywords: [
      "button",
      "variants",
      "icon button",
      "tooltip",
      "footer actions",
      "action footer",
      "copy",
      "disabled",
      "dialog",
      "drawer",
      "alert dialog",
    ],
    title: "Buttons",
  },
  {
    group: "navigation",
    id: "motion-and-disclosures",
    keywords: [
      "dropdown menu",
      "submenu",
      "context menu",
      "accordion",
      "collapsible",
      "entrance",
      "animation",
      "transcript",
    ],
    title: "Motion and disclosures",
  },
  {
    group: "inputs",
    id: "form-controls",
    keywords: [
      "autocomplete",
      "date picker",
      "time picker",
      "calendar",
      "skeleton",
      "input",
      "input group",
      "inline edit",
      "color picker",
      "search",
      "select",
      "searchable select",
      "time zone",
      "textarea",
      "dictation",
      "prompt composer",
      "chat",
      "token field",
      "mentions",
      "field",
      "label",
      "switch",
      "checkbox",
    ],
    title: "Form controls",
  },
  {
    group: "inputs",
    id: "selection-and-keyboard-controls",
    keywords: [
      "link",
      "tabs",
      "vertical tabs",
      "reminders",
      "card stack",
      "popover",
      "model picker",
      "toggle",
      "toggle group",
      "toolbar",
      "kbd",
      "keycaps",
      "keyboard shortcut",
      "slider",
      "usage metric",
      "hover actions",
    ],
    title: "Selection and keyboard controls",
  },
  {
    description:
      "Categorical colors describe labels and roles. Semantic tones describe status.",
    group: "actions",
    id: "pills",
    keywords: ["pill", "badge", "tag", "chip", "status", "label"],
    title: "Pills",
  },
  {
    description:
      "Settings wrappers add domain behavior and anchors. Shared layouts own the spacing, type, borders, and row treatments.",
    group: "layouts",
    id: "settings-layouts",
    keywords: [
      "settings",
      "preferences",
      "rows",
      "card",
      "setup choices",
      "navigation row",
    ],
    title: "Settings layouts",
  },
  {
    description:
      "A shared schedule with overlapping events, all-day rows, keyboard navigation, drag and resize. This example uses sample events.",
    group: "data",
    id: "schedule",
    keywords: ["calendar", "agenda", "week", "month", "day", "events"],
    title: "Schedule",
  },
  {
    group: "layouts",
    id: "mobile-header",
    keywords: ["mobile", "header", "back", "sidebar"],
    title: "Mobile header",
  },
  {
    description:
      "One mark, one statement, one optional next action. Holds still under reduced motion.",
    group: "actions",
    id: "empty-state",
    keywords: ["empty", "placeholder", "zero state"],
    title: "Empty state",
  },
] as const satisfies readonly CatalogSection[];

export type CatalogSectionId = (typeof CATALOG_SECTIONS)[number]["id"];

export const CATALOG_INDEX = CATALOG_GROUPS.map((group) => ({
  ...group,
  sections: CATALOG_SECTIONS.filter((section) => section.group === group.id),
}));

export type CatalogMatch = {
  matchedKeyword?: string;
  section: (typeof CATALOG_SECTIONS)[number];
};

// Returns the grouped index, keeping only groups with matching sections. A
// section found through a keyword rather than its title reports the keyword.
export const searchCatalog = (query: string) => {
  const terms = query.trim().toLowerCase().split(/\s+/u).filter(Boolean);
  return CATALOG_INDEX.flatMap((group) => {
    const matches = group.sections.flatMap((section): CatalogMatch[] => {
      const title = section.title.toLowerCase();
      const haystack = [title, group.title.toLowerCase(), ...section.keywords];
      if (
        !terms.every((term) => haystack.some((text) => text.includes(term)))
      ) {
        return [];
      }
      const matchedKeyword = terms.every((term) => title.includes(term))
        ? undefined
        : section.keywords.find((keyword) =>
            terms.some((term) => keyword.includes(term))
          );
      return [
        matchedKeyword === undefined
          ? { section }
          : { matchedKeyword, section },
      ];
    });
    return matches.length === 0 ? [] : [{ ...group, matches }];
  });
};
