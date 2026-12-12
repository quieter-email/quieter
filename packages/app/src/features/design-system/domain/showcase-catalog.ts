export const CATALOG_GROUPS = [
  { id: "foundations", title: "Foundations" },
  { id: "actions", title: "Actions" },
  { id: "inputs", title: "Inputs" },
  { id: "navigation", title: "Navigation" },
  { id: "overlays", title: "Overlays and feedback" },
  { id: "mail", title: "Mail" },
  { id: "layouts", title: "Layouts" },
  { id: "data", title: "Data" },
] as const;

export type CatalogGroupId = (typeof CATALOG_GROUPS)[number]["id"];

export type CatalogSection = {
  description: string;
  group: CatalogGroupId;
  id: string;
  keywords: readonly string[];
  title: string;
};

// The single source for both the public catalog and the internal route. Each
// section holds one component family, listed in reading order within its group.
export const CATALOG_SECTIONS = [
  {
    description:
      "Panels separate work areas from the canvas. Use spacing for ordinary rows and reserve extra surfaces for groups that need them.",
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
      "border",
      "divider",
      "outline",
    ],
    title: "Colors and surfaces",
  },
  {
    description:
      "Desktop headers share the panel background. Select a row, then press Tab to see how keyboard focus moves independently of selection.",
    group: "foundations",
    id: "surface-composition",
    keywords: [
      "surface",
      "workspace header",
      "nesting",
      "inset",
      "keyboard focus",
      "chat bubble",
    ],
    title: "Surface composition",
  },
  {
    description:
      "Use 13px for most controls and rows, 12px for supporting text and 11px for compact navigation. Reserve 14px for section headings and 20px for page titles.",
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
    description:
      "Icons share one stroke weight. Small controls use 14px icons, standard controls 16px.",
    group: "foundations",
    id: "icons",
    keywords: ["icon", "stroke", "sizes", "tone"],
    title: "Icons",
  },
  {
    description:
      "One primary action per area. Secondary supports it, ghost stays quiet, destructive marks real loss.",
    group: "actions",
    id: "buttons",
    keywords: [
      "button",
      "variants",
      "icon button",
      "tooltip",
      "option",
      "toolbar",
      "copy",
      "disabled",
      "pending",
      "link",
    ],
    title: "Buttons",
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
      "Keycaps list shortcuts in help and menus. Hints sit inside the control they trigger.",
    group: "actions",
    id: "keyboard-shortcuts",
    keywords: ["kbd", "keycaps", "keyboard shortcut", "hint"],
    title: "Keyboard shortcuts",
  },
  {
    description:
      "Single and multiline entry, with visible labels and errors at the field.",
    group: "inputs",
    id: "text-fields",
    keywords: [
      "input",
      "input group",
      "field",
      "label",
      "textarea",
      "inline edit",
      "search",
      "invalid",
      "address",
    ],
    title: "Text fields",
  },
  {
    description:
      "Selects, searchable lists, dates, times and colors share one popup surface.",
    group: "inputs",
    id: "pickers",
    keywords: [
      "select",
      "searchable select",
      "time zone",
      "date picker",
      "time picker",
      "calendar",
      "autocomplete",
      "color picker",
      "model picker",
    ],
    title: "Pickers and selects",
  },
  {
    description:
      "Switches apply a setting at once. Checkboxes select items. Toggle groups pick one option.",
    group: "inputs",
    id: "choice-controls",
    keywords: ["switch", "checkbox", "toggle", "toggle group", "segmented"],
    title: "Choice controls",
  },
  {
    description:
      "Recipient, prompt and mention fields used while writing mail and chatting.",
    group: "inputs",
    id: "composer-fields",
    keywords: [
      "composer",
      "prompt composer",
      "chat",
      "token field",
      "mentions",
      "recipient",
      "dictation",
      "autocomplete field",
    ],
    title: "Composer fields",
  },
  {
    description:
      "Tabs switch views inside a panel. Toolbars hold actions that operate on content.",
    group: "navigation",
    id: "tabs-and-toolbars",
    keywords: ["tabs", "toolbar", "inset toolbar", "editor toolbar"],
    title: "Tabs and toolbars",
  },
  {
    description:
      "Dropdown and context menus share item geometry, dividers and highlight.",
    group: "navigation",
    id: "menus",
    keywords: [
      "dropdown menu",
      "submenu",
      "context menu",
      "scrolling menu",
      "right click",
    ],
    title: "Menus",
  },
  {
    description:
      "The command palette lists grouped actions with icons, compact keycaps and reasons for unavailable actions.",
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
      "Dialogs and confirmations end in a full-width footer: cancel first, the completing action last.",
    group: "overlays",
    id: "dialogs",
    keywords: [
      "dialog",
      "modal",
      "alert dialog",
      "drawer",
      "bottom sheet",
      "confirmation",
      "footer actions",
      "action footer",
    ],
    title: "Dialogs",
  },
  {
    description:
      "Anchored panels for short editors, hover actions and link lists.",
    group: "overlays",
    id: "popovers",
    keywords: ["popover", "hover actions", "anchored editor", "link list"],
    title: "Popovers",
  },
  {
    description:
      "Short confirmations after an action, and placeholders while content loads.",
    group: "overlays",
    id: "toasts",
    keywords: [
      "toast",
      "notification",
      "undo",
      "snackbar",
      "spinner",
      "steps",
      "skeleton",
      "loading",
    ],
    title: "Toasts and progress",
  },
  {
    description: "Expandable details that keep their surrounding layout.",
    group: "overlays",
    id: "disclosures",
    keywords: ["accordion", "collapsible", "transcript", "details"],
    title: "Disclosures",
  },
  {
    description:
      "Content enters with a short fade, pop or slide, and holds still under reduced motion.",
    group: "overlays",
    id: "motion",
    keywords: ["entrance", "animation", "reveal", "fade", "slide"],
    title: "Motion",
  },
  {
    description:
      "Stacked rows keep two lines, or three with a compact footer. Adaptive rows move onto one line when the list is wide enough.",
    group: "mail",
    id: "mail-list-rows",
    keywords: ["inbox", "list", "row", "attachments", "hover actions"],
    title: "Mail list rows",
  },
  {
    description:
      "Sender logos with a letter fallback, sized for rows, headers and references.",
    group: "mail",
    id: "sender-avatars",
    keywords: ["avatar", "sender", "profile picture", "initials"],
    title: "Sender avatars",
  },
  {
    description:
      "Due reminders stack at the edge of the sidebar. Hover or pin the stack to see every card.",
    group: "mail",
    id: "reminder-stack",
    keywords: ["reminders", "card stack", "due"],
    title: "Reminder stack",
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
      "Group related preferences on a single surface. Align their controls and use spacing to separate rows.",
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
      "Small screens replace the sidebar with a compact header and a menu or back button.",
    group: "layouts",
    id: "mobile-header",
    keywords: ["mobile", "header", "back", "sidebar"],
    title: "Mobile header",
  },
  {
    description:
      "One mark, one statement, one optional next action. Holds still under reduced motion.",
    group: "layouts",
    id: "empty-state",
    keywords: ["empty", "placeholder", "zero state"],
    title: "Empty state",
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
    description: "The share and count of each part of a whole.",
    group: "data",
    id: "composition-chart",
    keywords: ["chart", "share", "donut", "subscriptions"],
    title: "Composition chart",
  },
  {
    description:
      "Faint grid lines mark time. Color accents identify calendars. Try moving, resizing and navigating the sample events with the keyboard.",
    group: "data",
    id: "schedule",
    keywords: ["calendar", "agenda", "week", "month", "day", "events"],
    title: "Schedule",
  },
] as const satisfies readonly CatalogSection[];

export type CatalogSectionId = (typeof CATALOG_SECTIONS)[number]["id"];

// Earlier section anchors, so shared links still land on the same content.
export const CATALOG_ANCHOR_ALIASES: Readonly<
  Record<string, CatalogSectionId>
> = {
  borders: "surfaces",
  "form-controls": "text-fields",
  "motion-and-disclosures": "menus",
  "selection-and-keyboard-controls": "tabs-and-toolbars",
  "success-feedback": "toasts",
};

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
