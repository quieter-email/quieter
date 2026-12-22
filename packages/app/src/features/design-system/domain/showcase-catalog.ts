export const CATALOG_GROUPS = [
  { id: "mail", title: "Mail" },
  { id: "foundations", title: "Foundations" },
  { id: "actions", title: "Actions" },
  { id: "inputs", title: "Inputs" },
  { id: "navigation", title: "Navigation" },
  { id: "overlays", title: "Overlays and feedback" },
  { id: "layouts", title: "Layouts" },
  { id: "data", title: "Data" },
] as const;

export type CatalogGroupId = (typeof CATALOG_GROUPS)[number]["id"];

export type CatalogSection = {
  group: CatalogGroupId;
  id: string;
  keywords: readonly string[];
  title: string;
};

// The single source for both the public catalog and the internal route. Each
// section holds one component family, listed in reading order within its group.
export const CATALOG_SECTIONS = [
  {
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
    group: "foundations",
    id: "icons",
    keywords: ["icon", "stroke", "sizes", "tone"],
    title: "Icons",
  },
  {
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
    group: "actions",
    id: "pills",
    keywords: ["pill", "badge", "tag", "chip", "status", "label"],
    title: "Pills",
  },
  {
    group: "actions",
    id: "keyboard-shortcuts",
    keywords: ["kbd", "keycaps", "keyboard shortcut", "hint"],
    title: "Keyboard shortcuts",
  },
  {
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
    group: "inputs",
    id: "choice-controls",
    keywords: ["switch", "checkbox", "toggle", "toggle group", "segmented"],
    title: "Choice controls",
  },
  {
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
      "microphone",
      "waveform",
      "autocomplete field",
    ],
    title: "Composer fields",
  },
  {
    group: "navigation",
    id: "tabs-and-toolbars",
    keywords: ["tabs", "toolbar", "inset toolbar", "editor toolbar"],
    title: "Tabs and toolbars",
  },
  {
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
    group: "navigation",
    id: "command-menu",
    keywords: ["command palette", "keyboard", "shortcuts", "actions"],
    title: "Command menu",
  },
  {
    group: "navigation",
    id: "thread-navigator",
    keywords: ["thread rail", "minimap", "conversation", "scroll"],
    title: "Thread navigator",
  },
  {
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
    group: "overlays",
    id: "popovers",
    keywords: ["popover", "hover actions", "anchored editor", "link list"],
    title: "Popovers",
  },
  {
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
    group: "overlays",
    id: "disclosures",
    keywords: ["accordion", "collapsible", "transcript", "details"],
    title: "Disclosures",
  },
  {
    group: "overlays",
    id: "motion",
    keywords: [
      "entrance",
      "animation",
      "reveal",
      "fade",
      "slide",
      "slider",
      "speed",
    ],
    title: "Motion",
  },
  {
    group: "mail",
    id: "mail-list-rows",
    keywords: [
      "inbox",
      "list",
      "row",
      "attachments",
      "hover actions",
      "done",
      "swipe",
      "tile",
      "stacked",
      "adaptive",
      "scheduled",
    ],
    title: "Mail list rows",
  },
  {
    group: "mail",
    id: "sender-avatars",
    keywords: ["avatar", "sender", "profile picture", "initials"],
    title: "Sender avatars",
  },
  {
    group: "mail",
    id: "reminder-stack",
    keywords: ["reminders", "card stack", "due"],
    title: "Reminder stack",
  },
  {
    group: "layouts",
    id: "workspace-dock",
    keywords: ["side panel", "dock", "split view", "workspace"],
    title: "Workspace dock",
  },
  {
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
    group: "layouts",
    id: "mobile-header",
    keywords: ["mobile", "header", "back", "sidebar"],
    title: "Mobile header",
  },
  {
    group: "layouts",
    id: "empty-state",
    keywords: ["empty", "placeholder", "zero state"],
    title: "Empty state",
  },
  {
    group: "data",
    id: "usage-summary",
    keywords: ["usage", "billing", "bar chart", "breakdown", "teams"],
    title: "Usage summary",
  },
  {
    group: "data",
    id: "activity-chart",
    keywords: ["activity", "delivery", "mail", "bars", "tooltip"],
    title: "Activity chart",
  },
  {
    group: "data",
    id: "composition-chart",
    keywords: ["chart", "share", "donut", "subscriptions"],
    title: "Composition chart",
  },
  {
    group: "data",
    id: "schedule",
    keywords: ["calendar", "agenda", "week", "month", "day", "events"],
    title: "Schedule",
  },
] as const satisfies readonly CatalogSection[];

export type CatalogSectionId = (typeof CATALOG_SECTIONS)[number]["id"];

// Earlier section anchors, so shared links still land on the same content.
const CATALOG_ANCHOR_ALIASES: Readonly<Record<string, CatalogSectionId>> = {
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

const catalogAnchors = new Set<string>([
  ...CATALOG_GROUPS.map((group) => group.id),
  ...CATALOG_SECTIONS.map((section) => section.id),
]);

/** Resolves current and earlier anchors to the id rendered in the catalog. */
export const resolveCatalogAnchor = (hash: string) => {
  const id = CATALOG_ANCHOR_ALIASES[hash] ?? hash;
  return catalogAnchors.has(id) ? id : undefined;
};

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
