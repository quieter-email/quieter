# Foundations

Use the design-system guide for the maintained [color roles and values](../../../../docs/design-system.md#colors), [type scale](../../../../docs/design-system.md#type), and [space and shape specifications](../../../../docs/design-system.md#space-and-shape). The [shared tokens](../../../../packages/ui/src/styles.css), [product defaults](../../../../packages/app/src/product-theme.css) and [named themes](../../../../packages/ui/src/lib/brand-themes.ts) own their implementation. This reference explains how to apply those specifications.

## Establish hierarchy

Read the page once without relying on color. The title, active selection, main action and related rows should be apparent from alignment, spacing, labels and icons. Align a floating action to a meaningful edge, such as a content column, image or trigger. Check the first and last controls as carefully as the middle rows.

- Canvas holds the navigation. Panel holds the workspace. The desktop header sits directly on Panel.
- Use Section to group related fields or a distinct editor. Use Detail where a control or summary needs a separate surface. A heading and a gap often group a list sufficiently.
- Keep idle rows flat. Use selection fill for the active destination, a primary marker for unread mail and a muted star for importance. Keep keyboard focus distinct from these states.
- Let the product theme supply light and dark colors. Test the actual combinations against the surface behind them, including selected rows, muted metadata, shortcuts and disabled controls.

## Keep the full semantic palette

Consolidating neutral shades must not collapse the semantic palette. Primary actions still need to stand out within a quiet layout. Destructive should read red, and success should read green rather than muddy yellow-green or teal. Apply those choices through the shared roles, not per-feature color adjustments.

Keep category background and foreground roles distinct where available. `q-*-fg` supports readable category text in light themes. Shared Pills own their tint recipes. Do not use a category fill as text merely because it was readable in dark mode.

Equal values can serve different roles. Palette simplification removes unnecessary visual steps, not primary, secondary, foreground, or state meaning. Follow the guide's alias rules when changing tokens.

External logos, email HTML, data visualizations, user-chosen colors, and shaders have legitimate separate color needs. Keep the exception at that boundary. Do not use it to introduce feature-local copies of the neutral palette.

## Edges and elevation

A large desktop panel gets a faint edge and a soft dark outer shadow. Use the shared component's own elevation for selected controls, floating actions and popups. Keep the sidebar and ordinary list rows flat. Remove redundant rules between a reader header and its content. Preserve useful calendar grid lines, table boundaries, explicit outline variants and invalid-field edges.

Use the guide's [surface and shadow roles](../../../../docs/design-system.md#product-surfaces). Avoid inset shadows, colored glows and bright highlights. Never use a gradient to flag important mail. A theme's own background art stays with its theme.

## Corners and spacing

The panel, section, button, row and popup each have a role. A small control can be rounder than a large panel. Use the role token and check the shape of its painted hover, selection and focus layers. Reserve full rounding for intentional shapes such as switch thumbs, dots and compact indicators. Keep theme overrides intact.

The shared header, toolbar and bordered tab rail can set `--tray-control-radius` through `tray-controls`. This variable coordinates the controls even on a transparent header. Never infer a control radius by subtracting a margin from a parent radius.

Distinguish a layer gap from content padding. An inset summary can have 8px of space around it and 16px around its text. A plain header needs only content padding. Keep one owner for each gap. Check the width available after accounting for a trailing action, icon or scrollbar.

Large empty gaps need a reason. Check `justify-between`, automatic margins, `flex-1`, minimum heights, invisible children, retained loading shells, duplicated gutters, and wrapper padding before changing the spacing scale. Preserve intentional writing room, calendar time scale, and marketing section height.

## Type and alignment

Use Geist at its natural width. Start with 13px regular controls and rows, 12px supporting text and 11px compact metadata. Reserve 14px for body text or a group heading and 20px for a prominent title where established. Keep the number of sizes in one view small. Retain the guide's line heights and tracking. Marketing has its own display scale.

The `Text` size prop names are not identical to utility names. Read the actual API when moving a treatment between semantic HTML and the shared component.

Controls center text and icons through their own flex layout, size, and line height. Pills use content padding rather than a fixed height that crops the label. Use `Button size="auto"` for a genuinely multiline action. Fix the owning component when several labels sit off-center. Do not nudge each label with `top`, transforms, or asymmetric padding.

Allow descriptions, instructions, errors, and message text to wrap. Truncate compact workspace titles and row titles where appropriate. Use `min-w-0` on shrinking content, `shrink-0` on fixed actions, and a real available-width boundary. Preserve information through tooltips or a detail view when truncation hides something needed.
