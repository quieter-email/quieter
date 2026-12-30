# Design system

The product uses `@quieter/ui` for reusable appearance and app components for domain behavior. [quieter ui](https://ui.quieter.email) is the public showcase. Its home page is a curated grid of live components, listed in `ui-showcase.tsx`. `/components` is the full catalog and runs the same sample-data examples as `/design-system` in the app. Add new shared components to the catalog. Add a tile to the home page only when the component looks good on its own.

To run the public catalog locally, use `vp run @quieter/ui-catalog#dev` and open the URL Vite prints. It requires no development secrets or connected mailbox. To build the static site locally, run `vp run @quieter/env#build`, `vp run @quieter/observability#build`, and `vp run @quieter/ui-catalog#build`.

For design decisions, product patterns, implementation examples, and Paper review, use the [Quieter design skill](../.agents/skills/quieter-design/SKILL.md). This guide owns the maintained specifications. The skill gives examples and review steps.

## Design direction

Use the desktop mail workspace as the reference for product screens. Keep each page's working layout, data and shortcuts. Start with a clear reading order and a common left edge for the title, content and actions. Put secondary actions at a stable trailing edge. Test with the longest useful label, an empty state and a narrow panel.

| Design decision | Default | When to add structure |
| --- | --- | --- |
| Navigation | Place compact links directly on Canvas. Keep the sidebar free of a full-height rule. | Mark the current destination with selection fill. Reserve extra clearance around the mailbox switcher and collapse control. |
| Workspace | Put heading and actions directly on Panel. Align them with the content below. | Give the large panel a faint edge and a soft dark outer shadow. Keep a divider where it clarifies a boundary, such as a calendar time grid. |
| Lists and forms | Group with alignment, regular row spacing and concise headings. Leave idle rows transparent. | Use a shared group for related settings, a distinct editable field, or a selected row. Keep selected state readable independently of focus. |
| Actions | Use quiet icon buttons for frequent header actions and text for recognizable destinations. | Use a filled button for the main action. A menu or popover can float above its trigger's surface, aligned to that trigger. |
| Movement | Animate a change in place. Keep the user's position in the list or editor. | A new destination can appear directly. A drag follows the pointer immediately. |

Check the result in grayscale. A reader should still be able to find the active item, understand section boundaries and tell which controls belong together.

## Where to look

| Concern | Source |
| --- | --- |
| Colors, typography, radii, shadows | `packages/ui/src/styles.css`, `packages/app/src/product-theme.css` |
| Keyboard focus | `packages/ui/src/components/ui/focus-indicators.tsx` and the focus rules in `styles.css` |
| Workspace shell and sidebar | `packages/ui/src/components/ui/workspace-section.tsx`, `workspace-sidebar.tsx` and `workspace-dock.tsx` |
| Named brand palettes | `packages/ui/src/lib/brand-themes.ts`, emitted to `brand-palettes.generated.css` |
| Tailwind class merging | `packages/ui/src/lib/cn.ts` |
| Component implementations | `packages/ui/src/components/ui/` |
| Public component imports | `packages/ui/package.json` exports |
| Working compositions | `packages/app/src/features/design-system/components/catalog-sections.tsx` |
| Settings anchors and domain wrappers | `packages/app/src/features/settings/components/settings-layout.tsx` |
| Motion orchestration | `packages/app/src/features/motion/` |

Before changing a UI, read the relevant component and its closest existing caller. A component's actual props are the contract. Do not assume APIs from upstream shadcn examples match this codebase.

## Choosing a component

| Need | Use |
| --- | --- |
| Action or button-shaped link | `Button`, `LinkButton` |
| Selectable setup card | `Button variant="card"` |
| Static content group | `Surface` with Section or Detail appearance |
| Open desktop header and responsive narrow header | `WorkspaceHeader` |
| Shortcut key | `Kbd` |
| Compact toggle or segmented option | `Button variant="option"` with `aria-pressed` |
| Icon action | Icon-sized `Button`, concise `aria-label`, `IconButtonTooltip` |
| Product icon | `Icon` from `@quieter/ui/icon`, with `size`, `tone`, and `animation` props |
| Product heading or text treatment | `Text`, with semantic `as`, `size`, `tone`, `weight`, and `truncate` props |
| Mail-list presentation | `MailListRowDetails` and `mailListRowFrameVariants`, with `stacked` or `adaptive` layout |
| Sender logo or fallback | `SenderAvatar`, with `xs` for mail rows and `sm` for message headers |
| Field | `Field`, `FieldLabel`, `Input`, `Textarea`, validation components |
| Compound mailbox address | `InputGroup`, `Input chrome="attached"`, `InputAddon`, attached `SelectTrigger` |
| Choice or boolean | `Select`, `Checkbox`, `Switch`, `RadioGroup`, `Toggle` |
| Category or status badge | `Pill`, with domain-to-tone mapping in the app |
| Modal, destructive confirmation, full-page editor | `Dialog`, `AlertDialog`, `FullPageDialog` |
| Narrow-screen overview sheet | `Drawer` (bottom only; keep `Dialog` on wider screens and `AlertDialog` for confirmations) |
| Overlay finishing actions | Shared overlay footer or `ActionFooter` |
| Workspace panel and navigation | `WorkspaceSection`, `WorkspaceSidebar`, `WorkspaceSidebarButton` |
| Sliding workspace sidebar | `WorkspaceDock` |
| Settings | `SettingsDialog` for the frame, shared `settings-layout` components for the pages; app wrappers add anchors |
| Composer | `composer-chrome` components, including `ComposerActionBar` for reply actions |
| Tokenized editor | `TokenField` |
| Menu, tooltip, popover | Shared menu, tooltip, popover components |
| Tooltip across neighboring chart marks or rows | `SharedTooltip` with one `SharedTooltipTrigger` per mark, so the open popup moves instead of reopening |

Settings feature code imports its local `settings-layout` adapter when it needs anchored rows or sections. The adapter re-exports shared components and adds search-anchor behavior; it does not define another visual system.

The reference renders the product's `ManagedUsageSummary` with sample data. Its filled groups, rates and usage bar share the actual billing renderer, including when the preview account itself has unlimited access. Prompt token fields use `PromptComposerFrame`, as they do in mailbox actions, so their intrinsic height remains visible.

Mail layout is a device preference in `features/settings/domain/mail-layout-setting.ts`. Split view is the desktop default. The one-panel layout and narrow screens reuse the same mailbox and All inboxes list and detail paths. Preserve the selected message in the route and keep Back, scroll restoration and keyboard focus working across widths.

Use `MailListRowDetails` and `mailListRowParts` for responsive rows. Keep readable label names, attachment metadata, counts and timestamps in their own slots. Use the primary unread marker and a small muted star for importance. Keep the star out of the row background. The `row-action` buttons replace the timestamp on hover or keyboard focus without moving the text. Provide the established touch alternative. The virtualizer measures actual rows and keeps its anchor when the available width changes.

## Appearance and layout

Use props to select component appearance. Existing examples include `Button size="sm"`, `Button variant="destructive"`, `Button chrome="toolbar"`, `Input size="lg"`, `Input chrome="ghost"`, `Pill tone="success"`, and `Text tone="muted"`. Toolbar chrome selects the shared header-control shape independently of its fill. Use it for related header buttons, input groups and triggers. Keep popup items at their ordinary shape.

`className` remains useful for placement, responsive width, truncation, and external spacing. It should not counteract the chosen component API. `Input size="sm" className="h-8"` is contradictory. Use the default input size instead. Do not fix a mismatched button with padding, font, border, and color overrides.

For an unstyled HTML host with a specialized role, use an existing exported recipe when available. Dialog close elements use shared button variants while retaining the Close primitive. A custom editor's native control can remain native when replacing it changes the editing behavior.

Use `Button size="auto"` for multiline actions such as copying a revealed key or choosing a content-sized row. Put code typography on its `code` child and placement on the button. Do not rebuild a native button or override a fixed-height size to make it wrap.

When a design differs:

1. Try the standard component and established composition.
2. Remove a difference that has no clear interaction or hierarchy benefit.
3. Add a shared variant when a distinct reusable treatment is missing. Give it a real caller and a gallery example.
4. Keep a local exception only for a specific constraint the shared API cannot represent. Explain that constraint next to the code. Revisit it when it repeats.

Do not create a variant just to encode a feature name, another hex value, or one caller's preferred padding. Do not add lint rules to force adoption. Instructions, shared APIs, examples, and review guide this system; existing repository checks remain in place.

## Tokens

### Type

Use shared `Text` props for repeated product headings and text treatments. Specialized semantic HTML can use the same custom type scale directly. Wrapping every text node in `Text` is unnecessary.

| Utility           | Size | Use                                    |
| ----------------- | ---- | -------------------------------------- |
| `text-display-lg` | 56px | Large display text                     |
| `text-display-md` | 44px | Display text                           |
| `text-title-lg`   | 32px | Large display headings                 |
| `text-title-md`   | 24px | Large introductory headings            |
| `text-metric`     | 28px | Exceptional display metrics            |
| `text-title-sm`   | 20px | Page titles, subjects and usage totals |
| `text-body-lg`    | 16px | Prominent body text and large controls |
| `text-body`       | 14px | Body copy                              |
| `text-body-sm`    | 13px | Dense product UI and default controls  |
| `text-caption`    | 12px | Metadata                               |
| `text-micro`      | 11px | Small labels and pills                 |

Use the token's line height and tracking. `Text size="sm"` gives 13px, `body` gives 14px and `title` gives 20px. Choose the correct heading level independently of the size. Register new type steps in `lib/cn.ts` so text colors cannot evict font sizes during merging.

- Use 13px regular text for rows and controls, 12px for supporting detail and 11px for compact sidebar labels, counts and badges. Use tabular numerals for comparable times and counts.
- Reserve 14px for body copy and stronger group headings. Use medium weight sparingly. A 20px title can anchor a page or message. Let whitespace and tone carry the rest of the hierarchy.
- Keep ordinary rows at their existing pitch when compacting a control. Give descriptions and errors space to wrap. Truncate short titles only where users can recover the full value.
- Use self-hosted Geist for the interface and Geist Mono for code. Web, desktop, the public site and the component catalog import `@quieter/ui/fonts-swap.css` so text switches to Geist once it loads. Check the rendered face before judging width or density.

### Colors

| Role | Tokens |
| --- | --- |
| Surface ladder | `canvas`, `panel`, `section`, `detail` |
| Main canvas and text | `bg`, `fg` |
| Legacy surface roles | `bg-raised` (Panel), `bg-surface` (Section) |
| Cards | `card`, `card-fg` |
| Floating menus, selectors, and popovers | `popover`, `popover-fg`, `popover-highlight` |
| Modal dialogs, alerts, and drawers | `panel`, `fg`, with `section` headers and `detail` controls |
| Fields and interaction ladder | `input`, `control`, `control-hover`, `control-active` |
| Selected navigation, rows, tabs, and options | `selection`, `fg` |
| Main action | `primary`, `primary-hover`, `primary-active`, `primary-fg` |
| Secondary action | `secondary`, `secondary-hover`, `secondary-active`, `secondary-fg` |
| Muted content and general accents | `muted`, `muted-fg`, `accent`, `accent-fg` |
| State | `success`, `warning`, `destructive`, with their foreground pairs; destructive actions also use `destructive-hover` and `destructive-active` |
| Edges and focus | `border`, `border-strong`, `ring`, `--focus-ring` |
| Categorical colors | `q-gray`, `q-blue`, `q-cyan`, `q-green`, `q-yellow`, `q-orange`, `q-red`, `q-pink`, `q-purple` |

Use state colors for state, and categorical colors for labels or categories. A role such as mailbox manager maps to a generic Pill tone in the app. It does not need a second identical style called `access-manager` in the shared package.

Canvas holds navigation. Panel holds the workspace. Section and Detail are available for deliberate groups, nested summaries and controls. A section heading can sit directly on Panel. Use spacing and alignment first. Apply `selection` to active destinations and rows, with separate hover, pressed and keyboard states. Preserve named theme colors and the active theme's primary action. Keep destructive actions red.

Floating menus, selectors and tooltips use `popupSurfaceClassName` with the popover fill, faint edge and elevation. Their lists share `menu-chrome.ts`. Use `popupSideOffset` for anchored popups unless the shared component owns a distinct flyout or preview offset. Modal dialogs, alerts and drawers use `overlaySurfaceClassName`. Preserve the backdrop, focus containment and built-in responsive chrome.

Toasts are inverted pills at the bottom center, filled with `fg` and labeled in `bg`. They fit their message. Several tuck behind the newest one and fan out on hover or focus. Collapsed pills take the front pill's size, so a longer message never sticks out behind a shorter one. Position and pill size share one curve (500ms in, 350ms out), new toasts slide up solid from the edge, and reduced motion only fades. Only errors show a status mark, a dot in `inverse-destructive`, and only loading shows a spinner. Timed toasts have no close button. An error that stays open until dismissed does.

Semantic aliases such as `card` and `bg-surface` can share values while serving different roles. Preserve those roles. Unused speculative aliases can be removed after checking all consumers, including CSS, theme code, generated assets, and the landing page. There is no requirement to use every token or keep every possible component variant.

Themes own their colors. Avoid per-caller dark-mode color patches and feature-local copies of the palette. Graphics, external brand artwork, user-selected label colors, and rendered email content have separate color requirements.

App themes are defined in `APP_THEMES` in `lib/brand-themes.ts`, separately from the logo artwork collection. The palette defines surfaces, primary action colors, optional gradients, corner radii, workspace gutters, and settings row padding. Dark, Light, Eclipse, Lilac haze, and Porcelain keep the default geometry. Run `vp run generate:brand-palette-css` after changing themes, and commit the resulting CSS. `vp run generate:assets` also regenerates that CSS before rendering artwork. Do not edit `brand-palettes.generated.css` directly.

### Space and shape

Floating lists use the same surface, row geometry, dividers, and focus treatment in dropdowns, context menus, selects, and command menus. The dark popup fill is `#202022`. Hover and keyboard highlight use `popover-highlight`, which mixes the popup fill with its foreground so it stays visible across themes. Use the behavior-specific shared menu or select component first. When a feature owns positioning or keyboard interaction, compose `PopupMenuSurface`, `PopupMenuButton`, and `PopupMenuSearch` for the same appearance.

Spacing uses the existing Tailwind scale with a 4px base, including half steps. There is no separate named spacing scale to invent. Repeated settings and workspace spacing belongs in those shared layouts. Unique viewport constraints and measured positions may use layout values without becoming global tokens.

### Product surfaces

Web, desktop and the component catalog import `@quieter/app/product-theme.css` after the shared styles. It owns product geometry and the default light desktop treatment. A white panel sits on a soft gray canvas, with a lightly tinted selection and readable muted text. The public site keeps its own defaults. The values below describe the default product theme. Named themes can adjust radius, gutters and row padding.

| Role | Desktop at 64rem and wider | Narrow screens |
| --- | --- | --- |
| `WorkspaceSection` | 8px gutter, 1px low-contrast edge, `rounded-panel` and `shadow-workspace` | Edge to edge without an outer gutter, border, rounding or shadow |
| `WorkspaceHeader` | Transparent, 56px minimum height, 16px horizontal and 8px vertical padding | Inset Section, 8px margin, 14px padding and 60px minimum height |
| `rounded-panel` / `rounded-section` | 13px / 10px | 20px / 17px where the shell uses a radius |
| Settings form row | 16px vertical and 24px horizontal padding in a roomy container | 16px horizontal padding when the row's container narrows |

`WorkspaceSection` owns the panel gutter. Wrappers that position adjacent panels use `workspaceGutterClassName` and `--workspace-gutter`. Keep one gap between the last panel and the dock. Separate a group's outer inset from the padding around its content. A nested summary can use an 8px outer gap and 16px text padding. Most headers need only their content padding. Match controls to nearby columns and keep hidden actions from reserving a gap.

Use `WorkspaceSidebar` and its shared button recipes. Keep a little space above navigation and between the mailbox selector and collapse control. Align heading text, leading icons and count columns. Anchor Settings and Customize sidebar at the bottom of mail navigation. Preserve the icon rail, temporary hover preview and saved expanded width where supported.

Use the role's radius. The default `xs`, `sm`, `md`, `lg` and `xl` steps are 6, 8, 10, 12 and 14px. The panel and section roles have their own geometry. Related controls inside a `tray-controls` owner share `--tray-control-radius`, usually `rounded-sm`. This still works on a transparent header. Keep full rounding for shapes such as switch thumbs, dots and intentional pills. Use the existing shared shape for avatars, menus and list selection.

Reserve `shadow-workspace` for the large workspace surface, `shadow-surface` for a small lift and `shadow-elevation` for established elevated content. Let selected rows, raised controls and popups use the shadow their shared component supplies. Use subtle dark outer shadows in both themes. Avoid inset shadows, colored glows and stacked outlines. Calendar grids, field validation, popovers and a few form boundaries retain useful edges. Skip rules between ordinary sidebar items, message rows and reader headers.

### Product patterns

- **Settings** opens as `SettingsDialog` over mail or Console, driven by the `settings` search param. Link to it with `openSettings`. The frame depends only on the window size. It must never resize or move between pages, while loading or during search. `SettingsPageHeader` puts the page title and action in the fixed header. It opens at once with no entry animation and leaves with a short scale and fade. Import its pages statically and add new page data to `settings-prefetch.ts`, so no page opens on a loading state. `SettingsRowsLoading` is only the fallback for a cold link. Keep the page order the same while data arrives. Narrow screens show the list of pages first, then one page at a time. Pages use the anchored `settings-layout` adapter. Use a 16px page title in the dialog, 14px group headings, regular 13px labels and 12px supporting text. Preserve 20px line spacing for descriptions where supplied. Keep one group for related preferences, let help wrap and align controls along the trailing edge. Compact lists can use the shared 6px vertical spacing.
- **Calendar** keeps the month label and date controls stable across ranges. Align weekday headings, all-day cells, hour columns and the time gutter. Let grid lines communicate time. Keep event details beside the schedule only when the current view fits, otherwise open the event dialog. Retain event colors, readable event titles, selection feedback and usable drag and resize targets.
- **Mail and related tools** use the same open desktop header. Search opens into an editable field with a dropdown. Use a full panel for a new message and a distinct, lightly raised inline reply. Align the subject, message body and reply. Keep empty states concise and anchor them to the same grid as populated content.
- **Dialogs and drawers** use their own shared chrome. Keep the existing overlay padding, action order and full-width finishing actions. Preserve the mobile safe area and the established navigation pattern.

### Keyboard focus

Mount `FocusIndicators` once at the product root. It tracks input modality across portals. Native `:focus-visible` can match clicked text inputs. After clicking into a field, typing, moving the caret and adding a paragraph should leave the ring off. When Tab, Shift+Tab, arrow navigation or a shortcut moves focus to another control, show a single, complete 2px outline. The shared blue `--focus-ring` adapts to the theme. A filled primary toolbar button uses its contrasting foreground.

Use `focusRing="inset"` on buttons against a clip boundary. Inside shared components, `focus-inset` keeps the outline inside the box. `focus-field` draws it around an attached input or editable area. A focused neighboring button owns its own outline. `focus-row` follows the visible row highlight. Avoid a second ring on the wrapper. Keep validation, selection and focus distinct. Preserve visible labels in accessible names and use the shared tooltip for icon-only actions.

### Motion

Use the shared CSS motion tokens for feedback and entry (150ms) and layout changes (250ms). For coordinated Motion components, use the app presets in `features/motion/app-motion.ts`. Full-page setup steps use the slow staggered `getAppRevealMotion` the first time each step is seen in a page load. Back, Forward and remounts are instant. Track seen steps in memory, never in storage, so a reload reveals the current step again. Keep text at its natural width while revealing labels. Resize the sidebar and adjacent content together. Hover preview overlays the list without resizing it. Dragging follows the pointer, and reduced motion skips the transition. Preserve focus and scroll anchors through reversals and when a popup opens over its trigger.

`WorkspaceDock` coordinates a fixed-width right sidebar and the neighboring content. Narrow screens overlay the dock. App code supplies open state and makes covered content inert. Keep individual virtualized row measurements live and defer full-list measurement until width settles. Use `MailLayoutRegion` for changes in place and `@quieter/ui/reorder-motion` for reordering. Keep a change of destination direct.

## Review and manual verification

Inspect the changed component in `/design-system` and its real product context. For visual API changes, check light and dark, a narrow viewport, keyboard focus, disabled and error states, and long content where relevant. Shared changes should be checked against representative existing consumers. Use sample data for review. Check keyboard entry and return, mouse clicks, forced colors, long values, theme contrast and interrupted transitions when relevant. Capture at the intended viewport with Geist loaded. Prefer a 2× device scale for review and a short recording for motion. Do not write tests that freeze visual constants or copy.

The landing page uses the shared color tokens, controls and keyboard focus indicators. Capture product previews at 2× with synthetic data. Frame desktop and phone examples separately and keep the intrinsic dimensions in `product-preview.tsx` in sync with each crop. Its dedicated CSS owns marketing layout, illustrations and shader placement. Tune its light field at `shaders.quieter.email`, or locally with `vp run @quieter/shaders#dev`, then copy the result into `packages/landing/src/light-field/settings.ts`. The studio also exports wallpapers. Change that composition only when the task explicitly includes the landing page, and check its controls when shared defaults change.

## Audit on October 20, 2026

This record describes the earlier implementation. Use the specifications above for current work.

The initial inventory covered 188 app TSX files and the shared component and token sources. At the starting revision, 130 app files imported `@quieter/ui`; app JSX included 26 native buttons and six native inputs. There were no native selects or textareas, no direct Base UI/Vaul imports, and no raw palette or arbitrary literal color utilities in app TSX. These are inventory findings, not ongoing quotas.

The changes consolidate three overlay close-button recipes and repeated overlay chrome, move settings appearance into the shared package, replace three copied compound-address shells, simplify duplicate Pill tones, and replace ordinary custom setup/password controls with shared components. Named brand palette CSS now comes from the same definitions as the artwork. Unused shadow and motion tokens were removed, and the missing heading-font token was supplied. The live reference includes the resulting compositions and correct surface labels.

The audit also identified deliberate or unresolved specialized styling:

| Area | Treatment |
| --- | --- |
| Landing page | Initially excluded from this audit, later ported from approved Paper boards. Shared tokens and controls own appearance; dedicated CSS owns its marketing composition and shaders. |
| Structured search editor | Native content-sized token inputs and keyboard behavior stay local. |
| Sidebar navigation | Active surfaces, hover actions, and motion remain coordinated in local components; any later extraction must preserve those interactions. |
| Message rows and attachments | Selection overlays and mail actions retain domain-specific behavior. |
| Compose and floating assistant | Measured layout, drag controls, editor chrome, and recording feedback need context-specific review before changing. |
| Charts, color pickers, graphics, email HTML | Data-driven values and external content are valid exceptions. |

These are documented review areas, not blanket permission for new overrides. Follow the decision process above for future changes.

### Full-source follow-up

The follow-up read all 515 source and supporting files in its inventory, including client hooks/utilities, routes, CSS, shaders, shared components, brand generators, and email/SDK adapters. Six frontend metadata/configuration files were also reviewed. The [per-file coverage ledger](frontend-audit-2026-10-20.csv) records each decision, with no missing or duplicate source entries. Another 35 SVG assets were parsed structurally and recorded separately; raster artwork contains no frontend source code.

This pass changed 44 source files. It removed redundant menu component layers, reused the trigger interaction and delivery-tone recipes, replaced copied list-header/attachment/setup controls with shared controls, and introduced automatic button height for repeated multiline actions. It also aligned status badges, destructive actions, icon tooltips and four settings finishing rows with existing shared APIs. Workspace panels now share their responsive outer gutter, and docked chat uses the available height for its transcript instead of the floating chat height cap. Selected-card highlighting, editor behavior, data/cache logic and all landing sources remain intact. No lint restrictions or visual snapshot tests were added.

Checks passed for the changed source files. One existing composer warning remains for the effect that detects the keyboard modifier label. Chrome verification covered light/dark controls, multiline sample-key copying, narrow search dismissal, settings footers, onboarding playbooks and panel alignment. A browser-only mock conversation verified transcript scrolling in docked and floating chat without calling an AI provider. Screenshots use preview personas and sample data; provider-dependent send, domain-registration and key-creation actions were not executed for this styling pass.
