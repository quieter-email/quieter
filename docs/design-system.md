# Design system

The product uses `@quieter/ui` for reusable appearance and app components for domain behavior. [Quieter UI](https://ui.quieter.email) is the public component catalog. It runs the same sample-data examples as `/design-system` in the app.

To run the public catalog locally, use `vp run @quieter/ui-catalog#dev` and open the URL Vite prints. It requires no development secrets or connected mailbox. To build the static site locally, run `vp run @quieter/env#build`, `vp run @quieter/observability#build`, and `vp run @quieter/ui-catalog#build`.

For design decisions, product patterns, implementation examples, and Paper review, use the [Quieter design skill](../.agents/skills/quieter-design/SKILL.md). This guide owns the maintained specifications; the skill explains their application and design rationale.

## Where to look

| Concern | Source |
| --- | --- |
| Colors, typography, radii, shadows | `packages/ui/src/styles.css` |
| Named brand palettes | `packages/ui/src/lib/brand-themes.ts`, emitted to `brand-palettes.generated.css` |
| Tailwind class merging | `packages/ui/src/lib/cn.ts` |
| Component implementations | `packages/ui/src/components/ui/` |
| Public component imports | `packages/ui/package.json` exports |
| Working compositions | `packages/app/src/features/design-system/components/design-system-showcase.tsx` |
| Settings anchors and domain wrappers | `packages/app/src/features/settings/components/settings-layout.tsx` |
| Motion orchestration | `packages/app/src/features/motion/` |

Before changing a UI, read the relevant component and its closest existing caller. A component's actual props are the contract. Do not assume APIs from upstream shadcn examples match this codebase.

## Choosing a component

| Need | Use |
| --- | --- |
| Action or button-shaped link | `Button`, `LinkButton` |
| Selectable setup card | `Button variant="card"` |
| Static content group | `Surface` with Section or Detail appearance |
| Inset workspace header | `WorkspaceHeader` |
| Shortcut key | `Kbd` |
| Compact toggle chip or segmented option | `Button variant="chip"` or `variant="option"` with `aria-pressed` |
| Icon action | Icon-sized `Button`, concise `aria-label`, `IconButtonTooltip` |
| Product icon | `Icon` from `@quieter/ui/icon`, with `size`, `tone`, and `animation` props |
| Product heading or text treatment | `Text`, with semantic `as`, `size`, `tone`, `weight`, and `truncate` props |
| Mail-list presentation | `MailListRowDetails` and `mailListRowFrameVariants`, with `stacked` or `adaptive` layout |
| Sender logo or fallback | `SenderAvatar`, with `xs` for mail rows and `sm` for message headers |
| Field | `Field`, `FieldLabel`, `Input`, `Textarea`, validation components |
| Compound mailbox address | `InputGroup`, `Input chrome="attached"`, `InputAddon`, attached `SelectTrigger` |
| Choice or boolean | `Select`, `Checkbox`, `Switch`, `RadioGroup`, `Toggle` |
| Category or status badge | `Pill`, with domain-to-tone mapping in the app |
| Modal, destructive confirmation, mobile panel | `Dialog`, `AlertDialog`, `Drawer` |
| Overlay finishing actions | Shared overlay footer or `ActionFooter` |
| Workspace panel | `WorkspaceSection`, `WorkspaceSidebar` |
| Sliding workspace sidebar | `WorkspaceDock` |
| Settings | Shared `settings-layout` components; app wrappers add anchors |
| Composer | `composer-chrome` components, including `ComposerActionBar` for reply actions |
| Tokenized editor | `TokenField` |
| Menu, tooltip, popover | Shared menu, tooltip, popover components |

Settings feature code imports its local `settings-layout` adapter when it needs anchored rows or sections. The adapter re-exports shared components and adds search-anchor behavior; it does not define another visual system.

The reference renders the product's `ManagedUsageSummary` with sample data. Its filled groups, rates and usage bar share the actual billing renderer, including when the preview account itself has unlimited access. Prompt token fields use `PromptComposerFrame`, as they do in mailbox actions, so their intrinsic height remains visible.

Mail layout is a device preference owned by `features/settings/domain/mail-layout-setting.ts`. Two panels is the default. One panel reuses the existing mailbox and All inboxes list/detail paths, with selection kept in the route. Narrow screens always show one panel. Shared `MailListRowDetails` owns the row's responsive arrangement, type, truncation, and hover actions. Wide rows keep the sender and address together, align subjects in one column, and place attachment filenames and thread counts before labels and the date. Stacked rows keep count pills. Rounded state surfaces distinguish message rows without separators. `mailListRowParts` owns the interactive row recipes. App code supplies formatted content and metadata slots. Row actions use the `row-action` button variant in the `actions` slot. They replace the timestamp while the row is hovered or holds keyboard focus, so revealing them never shifts the row. The virtualizer measures rendered row height and restores scroll and focus after a hidden list reappears at another width.

## Appearance and layout

Use props to select component appearance. Existing examples include `Button size="sm"`, `Button variant="destructive"`, `Button chrome="toolbar"`, `Input size="lg"`, `Input chrome="ghost"`, `Pill tone="success"`, and `Text tone="muted"`. Toolbar chrome selects the 10px header-control shape independently of its fill. Use it on header buttons, input groups, select triggers and menu triggers; keep controls inside the resulting popups at their ordinary shape.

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
| `text-title-lg`   | 32px | Large page headings                    |
| `text-title-md`   | 24px | Page headings                          |
| `text-metric`     | 28px | Usage totals and prominent metrics     |
| `text-title-sm`   | 20px | Compact page headings                  |
| `text-body-lg`    | 16px | Prominent body text and large controls |
| `text-body`       | 14px | Body copy                              |
| `text-body-sm`    | 13px | Dense product UI and default controls  |
| `text-caption`    | 12px | Metadata                               |
| `text-micro`      | 11px | Small labels and pills                 |

The type tokens include line heights and heading tracking. Prefer those defaults before adding leading or tracking. `font-sans` uses self-hosted Geist and `font-mono` uses self-hosted Geist Mono in web and desktop.

Compact product UI defaults to 13px regular text and 12px metadata. Item titles, sidebar details, compact section headings, and row labels use the surrounding control text size, including when their semantic element is a heading. For example, a reminder title uses `Text size="sm" weight="normal"`, not `size="lg" weight="medium"`. Establish hierarchy with placement, spacing, and tone. Reserve larger or heavier text for an established page-heading treatment or an explicit design requirement; do not enlarge ordinary titles to make them feel important. Existing reading text and marketing display type keep their own roles.

Truncate workspace and row titles to one line when space is limited. Help and instructions wrap normally, with 20px line height for settings descriptions. New scale steps must also be registered in `lib/cn.ts` so text colors do not evict font sizes during merging.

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
| Edges and focus | `border`, `border-strong`, `ring` |
| Categorical colors | `q-gray`, `q-blue`, `q-cyan`, `q-green`, `q-yellow`, `q-orange`, `q-red`, `q-pink`, `q-purple` |

Use state colors for state, and categorical colors for labels or categories. A role such as mailbox manager maps to a generic Pill tone in the app. It does not need a second identical style called `access-manager` in the shared package.

The default dark surface ladder is Canvas `#0A0A0B`, Panel `#131315`, Section `#1B1B1E`, and Detail `#26262A`. Canvas holds the sidebar. Panel holds the workspace. Section groups content and header controls. Detail holds fields, secondary actions, and nested summaries. Selection uses its own semantic role: it preserves Detail in dark themes and strengthens the fill against Canvas in light themes. Hover and pressed states remain separate. Floating menus, selectors, searchable selects, time pickers, token suggestions, popovers, tooltips, and toasts use their own `popover` fill through the shared `popupSurfaceClassName`, which adds a subtle foreground border and shadow. Their lists share the item, group-label, and empty-state recipes in `menu-chrome.ts`, and anchored popups share `popupSideOffset`. Submenu flyouts and the thread rail preview keep their own offsets. Dividers inside a popup use a foreground tint because `border` matches the dark popover fill. Modal dialogs, alerts, and drawers use the standard Panel shade through `overlaySurfaceClassName`, Section for inset headers, and Detail for nested controls. Their border is transparent; a dimmed backdrop with a light 4px blur separates them from the page. Primary actions retain their theme's primary color. Other filled surfaces usually need no visible border. Outline variants, invalid fields, keyboard focus, and calendar grid lines retain meaningful edges.

Semantic aliases such as `card` and `bg-surface` can share values while serving different roles. Preserve those roles. Unused speculative aliases can be removed after checking all consumers, including CSS, theme code, generated assets, and the landing page. There is no requirement to use every token or keep every possible component variant.

Themes own their colors. Avoid per-caller dark-mode color patches and feature-local copies of the palette. Graphics, external brand artwork, user-selected label colors, and rendered email content have separate color requirements.

App themes are defined in `APP_THEMES` in `lib/brand-themes.ts`, separately from the logo artwork collection. The palette defines surfaces, primary action colors, optional gradients, corner radii, workspace gutters, and settings row padding. Dark, Light, Eclipse, Lilac haze, and Porcelain keep the default geometry. Run `vp run generate:brand-palette-css` after changing themes, and commit the resulting CSS. `vp run generate:assets` also regenerates that CSS before rendering artwork. Do not edit `brand-palettes.generated.css` directly.

### Space and shape

Floating lists use the same surface, row geometry, dividers, and focus treatment in dropdowns, context menus, selects, and command menus. The dark popup fill is `#202022`. Hover and keyboard highlight use `popover-highlight`, which mixes the popup fill with its foreground so it stays visible across themes. Use the behavior-specific shared menu or select component first. When a feature owns positioning or keyboard interaction, compose `PopupMenuSurface`, `PopupMenuButton`, and `PopupMenuSearch` for the same appearance.

Spacing uses the existing Tailwind scale with a 4px base, including half steps. There is no separate named spacing scale to invent. Repeated settings and workspace spacing belongs in those shared layouts. Unique viewport constraints and measured positions may use layout values without becoming global tokens.

The mail, settings, and calendar sidebars share one inset: 16px horizontal and 24px vertical shell padding plus 4px group padding, so rows sit 20px from the edge. `SidebarNavItem` owns the row size, gap, and padding, including label and Settings rows. Group headings use the rows' 12px content padding, so headings, nav icons and the mailbox name share one column. The calendar month grid keeps its wider breakout.

Workspace panels are edge to edge below the desktop breakpoint, with no outer gutter, border, rounding, or shadow. Desktop panels keep an 8px gutter and a transparent 1px structural border. Their corner radius is `rounded-panel`, 20px in the default app theme. `WorkspaceHeader` owns the Section tray, with an 8px margin (`m-2`) and `rounded-section`, 17px. The tray keeps the Section radius; it is not derived from the panel radius minus the margin. All workspace headers use 14px content padding and a 60px minimum height, so single-row trays match whatever control size they hold. Panel content below a tray starts on its 16px content edge; the reading pane's message, body and inline reply use it at every width. Stacked shade layers meet 8px apart: the first layer in a column keeps its 8px margin on every side, and later layers drop their top margin (`mt-0`) and keep their side and bottom margins. The prompt composer sits inside the same 8px inset (`p-2`) at the bottom of its panel. A transparent icon button at the start or end of a tray, card row, composer or sidebar heading pulls its hit area outward by its own inset, so the icon sits on the content edge like the text beside it; filled and outlined controls keep their box on the edge. The prompt composer uses the same 14px inset as a tray (1px border plus 13px padding) inside its 8px wrapper, so its text, leading controls and send button land on the tray's 22px edge from the panel. Themes can adjust desktop gutters and settings row padding through shared tokens. `WorkspaceSection` owns the gutter for both full-page panels and grid cells. A layout wrapper that positions adjacent panels, including docked chat, imports `workspaceGutterClassName` from the same module and uses `--workspace-gutter`. Do not add another gutter between a trailing sidebar and the preceding panel's existing margin.

Ordinary settings rows use 16px vertical padding and 24px horizontal padding, reduced to 16px horizontally at narrow widths. The wider horizontal inset balances the action button's vertical clearance. Nested summaries use 16px content padding through `Surface`. Separate stacked shade layers with an 8px inset or gap. Use `Surface padding="compact"` (8px) on the containing Section and `chrome="inset"` on its nested Detail surface. The inset surface uses `rounded-section` minus 2px, 15px in the default app theme. Keep that layer inset separate from the padding around text and controls. Other rows in the same card, such as the delivery chart and its counts, use the summaries' 24px text edge (8px layer inset plus 16px summary padding).

`SettingsCard` and Section surfaces share `rounded-section`; ordinary Detail surfaces and controls use `rounded-md`, 10px. Menus and mail rows use `rounded-xl`, 14px, and a row's selection layer uses `rounded-lg`. Sender avatars, tab rails, and toggle-group rails use `rounded-lg`, 12px. Elements nested in a panel or Section take the radius of their own role. Inset layers follow the same rule: header trays use `rounded-section`, and inset Detail surfaces and inset toolbars use `rounded-section` minus 2px. A tray or tab rail supplies `--tray-control-radius` for its inset controls. Subtract the padding and any border from the outer radius, with a minimum of zero. For trays with more horizontal than vertical padding, use the smaller inset. Workspace headers use `rounded-sm` as a minimum to keep the controls visibly rounded. In the default app theme, workspace header controls use 8px, inset composer toolbar controls use 7px, and tabs in a bordered rail use 7px. Controls outside these containers use their usual radius. Switches and circular elements retain round corners. Keyboard focus uses a discreet 1px indicator, and pending switches keep their thumb while disabled.

Dialog, alert, drawer, and full-page modal shells use `rounded-panel`, 20px in the default app theme. Plain dialog headers, bodies and footers use 16px padding. Inset drawer and full-page headers use an 8px tray margin, `rounded-section`, and 14px padding (a 22px content edge, distinct from the 16px body and footer padding). Composer headers and body content share a 16px horizontal inset. `Toolbar chrome="inset"` owns the composer footer's Detail fill, 8px margin, 48px minimum height, 14px horizontal padding and `rounded-section` minus 2px. Rounded paint, including state gradients and focus indicators on compound controls, follows the component that owns its outline.

`WorkspaceDock` coordinates a fixed-width sidebar sliding from the right with the adjacent content's width transition. On narrow screens the sidebar covers the content. App code supplies the sidebar, open state and background inertness; the shared component owns geometry and motion, including reduced motion. Virtualized content keeps individual row measurements live and defers full-list measurement until the width transition settles, preserving its scroll anchor through reversals.

Use `@quieter/ui/reorder-motion` for items that shift during a reorder or settle after a move. Keep the dragged item attached to the pointer, measure drop targets independently of the animation, and skip the transition when reduced motion is enabled.

The default app radius ladder is `xs` 6px, `sm` 8px, `md` 10px, `lg` 12px, and `xl` 14px. The ladder follows the active theme's base radius and uses standard circular border radii; there is no superellipse corner shaping. The web and desktop apps use the approved Paper geometry. The default app theme has an 8px base radius, a 20px Panel radius, and a 17px Section radius. Trays and tab rails supply the radius for their inset controls. Use `rounded-full` for intentionally round elements such as avatars, switches, and circular markers.

Use `shadow-surface` for the existing workspace treatment and `shadow-elevation` where that elevated treatment is established. Ordinary component shadows are selected inside their implementation.

## Review and manual verification

Inspect the changed component in `/design-system` and its real product context. For visual API changes, check light and dark, a narrow viewport, keyboard focus, disabled and error states, and long content where relevant. Shared changes should be checked against representative existing consumers. Use screenshots with sample data for review. Do not write tests that freeze visual constants or copy.

The landing page uses the shared color tokens, controls and surface ladder. Its dedicated CSS owns marketing layout, illustrations and atmospheric shader placement. Change that composition only when the task explicitly includes the landing page, and check its controls when shared defaults change.

## Audit on October 20, 2026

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
