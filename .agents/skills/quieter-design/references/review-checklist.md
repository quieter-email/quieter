# Review checklist

Use the relevant sections for a focused change. Use all sections and an explicit view/state ledger when the user asks for a full-system audit. This checklist does not require a full application audit for every prop edit.

## Hierarchy, type and elevation

- Does each painted area have a clear Canvas, Panel, Section, Detail, floating, or state role?
- Does the page read in order from headings, aligned columns and spacing alone?
- Does the desktop header sit on the panel, with controls aligned to a useful edge?
- Are ordinary rows and compact navigation regular weight, with a small set of text sizes and enough space for wrapping?
- Are adjacent settings groups, reader panes and toolbars distinct without a fill or rule around every section?
- Are idle list rows transparent unless there is a real reason for a fill?
- Are Detail summaries grouped rather than split into a box per number?
- Are primary, secondary, foreground, muted, and state roles preserved?
- Does success read green and destructive read red?
- Are category foregrounds readable in light and dark?
- Are remaining borders meaningful rather than decorative?
- Do large panels have a faint edge and subtle dark outer shadow? Are inner shadows and colored glows absent?

## Insets, corners, and alignment

- Is the layer inset separate from internal content padding?
- Do equivalent sibling Sections share edge alignment, inset, and radius?
- Do panels and sections use their responsive role radii? Are extra layer insets confined to real nested surfaces?
- Do inset controls use their tray's `--tray-control-radius` so they share the active theme's small radius?
- Do control-sized children retain their appropriate smaller shape?
- Are top-left, top-right, bottom-left, and bottom-right painted consistently?
- Do gradients, selection, focus, and hover follow the same owner shape?
- Is the desktop structural border included when comparing panel/header contours?
- Is there only one owner for panel gutter, row padding, and sidebar spacing?
- Are action-to-edge clearances balanced at top, bottom, left, and right?
- Do headers, body, table columns, and footers align in width and baseline?
- Are large gaps intentional, rather than automatic margins or duplicated padding?
- Are labels centered without absolute positioning or per-label nudges?

## Components and states

- Is the existing component used through its actual public API?
- Are appearance props respected without conflicting visual classes?
- Are native controls or direct underlying-library imports limited to justified exceptions?
- Do icon-only controls have shared tooltips and concise accessible labels?
- Do controls and same-view links use the default cursor, with the pointer reserved for clear different-page links rather than search-param changes or new-tab capability?
- Does each keyboard target show one complete 2px outline with sufficient contrast, even at a clip boundary or in forced colors?
- Does clicking and typing in a field leave only its caret? Do Tab, Shift+Tab and arrow keys restore keyboard focus styling?
- Do Escape, menu dismissal and dialog closure return focus to the expected control?
- Do same-view layout changes animate together, reverse cleanly and respect reduced motion without stretching text?
- Are hover, pressed, selected, disabled, pending, read-only, invalid, and success states coherent where applicable?
- Do pending buttons retain width and pending switches retain their thumb?
- Do optimistic changes handle failure and avoid racing mutations?
- Do completing footer actions fill the row, share width, and follow the established order?
- Are irreversible actions destructive while neutral disconnect/cancel actions remain neutral?
- Do long labels and values wrap or truncate according to their role without clipping actions?
- Do circular elements retain `rounded-full` on every painted layer?

## Product-specific checks

- The unread marker, muted importance star, visible labels, hover actions and selection remain distinct.
- Collapsing, resizing, hovering and pinning the sidebar preserve anchors, menus, focus and a clear way to expand it.
- Opening Search or Filters exposes its controls immediately. Filter results retain their scope and highlights.
- One-panel, two-panel, search, and all-inbox list paths preserve the same presentation contract.
- Virtualized lists retain measurement, focus, and scroll anchors after width changes.
- Empty reading panes show useful dynamic context without duplicating nearby navigation.
- New message has a full panel. Inline reply is visibly distinct. Both preserve editor alignment, recipients, shortcuts and all toolbar actions.
- Today, reply queue, focus reader and file previews preserve context, return paths and accurate counts.
- Snippets use list-style grouping rather than inconsistent row cards.
- Calendar date headers, all-day cells, hour grid and events align. The grid remains readable while scrolling.
- Calendar arrows remain stationary across changing date labels.
- Calendar event details and editor groups share content edges. The date, time zone and event actions remain usable.
- Chat dock/floating layouts preserve input, transcript height, scrolling, and token-editor growth.
- Shortcut menu uses the shared row and keyboard-key treatment.
- Settings groups, DNS/table headers, connectors, labels, keys, and teams follow their intended form/list distinction.
- Billing uses the current product renderer, a prominent spaced usage bar, and consistent summary/rate geometry.
- Delivery metrics use grouped Detail summaries with no unexplained blank bands.
- Auth and onboarding show customer UI with real control behavior and relevant link/error states.
- Audience/template/campaign review preserves content, permission, status, and send boundaries.
- Unsubscribe confirmation, already-complete, invalid, and POST behavior remain correct.
- Landing retains marketing spacing, darker waitlist-field exception, restrained pricing, text footer wordmark, and safe local demos.

## Implementation and scope

- Did the fix reach the earliest shared owner of the defect?
- Were equivalent callers, recipes, examples, themes, and Paper nodes considered within scope?
- Were intentionally distinct roles preserved instead of normalized by matching hex values?
- Are data, provider, authorization, and cache contracts unchanged unless the task includes them?
- Does a new variant have a real reusable purpose, real caller, and showcase example?
- Is each local exception narrow and explained by an interaction constraint?
- Are generated palette files produced from their source rather than hand-edited?
- Were the actual final artifact and relevant states inspected?
- Are screenshots private-data-free and valid when linked in a PR?
- Are claims limited to the views, states, themes, and behavior actually checked?
- Are task-owned servers stopped while other tasks' services remain untouched?

Record unresolved issues as a concrete view, element, state, and mismatch. Avoid vague verdicts such as "needs polish" or "everything perfect" without evidence.
