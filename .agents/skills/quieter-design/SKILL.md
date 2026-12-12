---
name: quieter-design
description: "Design, implement, or review Quieter interfaces and shared components using its surface hierarchy, geometry, interaction rules, and Paper-to-code workflow. Use for Quieter product views, settings, mail, calendar, chat, auth, marketing, and design-system work."
---

# Quieter design

Use the approved desktop mail workspace as the product reference. Align headings, rows and actions before adding backgrounds or borders. Keep ordinary headers open, major panels lightly raised and controls compact. Preserve the working layout, navigation and density of each page.

This skill records settled product decisions and the reasons behind them. It does not authorize unrelated redesigns, production writes, sending mail, deployment, or merging. A new user instruction can change the design direction. Apply that change to its actual shared owners and report its reach.

## Start with the actual system

1. Locate the Quieter checkout and read its [repository policy](../../../AGENTS.md) and [design-system guide](../../../docs/design-system.md).
2. Read the relevant `packages/ui` implementation, its public export, its `/design-system` example, and the closest real product caller. Upstream shadcn APIs are not this project's API.
3. Read [foundations](references/foundations.md) for palette, shape, typography, and spacing decisions. Then read only the task-relevant references below.
4. Classify each gap as a shared appearance defect, a product layout defect, a missing state, or a real exception. Fix it at that owner.

The working code, current theme definitions, latest approved design, and current user request must agree. The [source map and compatibility notes](references/sources-and-decisions.md) identify the inspectable references. Never turn a known defect in the current code into a design requirement.

## Rules that shape every view

- Start with a clear reading order, stable columns and comfortable line spacing. Keep ordinary text regular. Use the guide's [type roles](../../../docs/design-system.md#type) across navigation, settings, calendar and mail.
- Place navigation on Canvas and content in Panel. Use Section and Detail for meaningful groups or interaction states. Keep unselected list rows transparent. Reserve a fill, rule or shadow for a boundary people need to see.
- Follow the [product surface rules](../../../docs/design-system.md#product-surfaces). Use the shared panel edge and subtle dark outer shadow, an open desktop header and the established mobile treatment. Choose corners by role. Keep full rounding selective.
- Use semantic primary and secondary actions, state colors, selection and category treatments. Show important mail with a muted star. Keep unread, selected and focused states independently recognizable.
- Coordinate in-place layout changes with [shared motion](../../../docs/design-system.md#motion). Preserve text shape, reduced motion, current focus, scroll anchors and direct pointer tracking during drag.
- Shared props own appearance. App layout owns placement, available width, external gaps, and domain behavior. Do not override a component's padding, fill, type, radius, shadow, or interaction styling at a call site.
- Keep real content in normal flow. Use measured positioning for calendars, virtualized rows, floating windows, and graphics where the interaction requires it. Never position ordinary text to fake centering.
- Verify a [single 2px keyboard outline](../../../docs/design-system.md#keyboard-focus), pointer interaction without a ring, focus return and accessible names. Keep optimistic toggles reversible with visible error feedback.
- Use `cursor: default` for controls and same-view navigation. Reserve `cursor: pointer` for unmistakable links to a different page. An anchor, changed search params, or support for opening a new tab does not by itself warrant a pointer.
- Apply a shared change to all relevant consumers, examples, themes, and approved Paper views within the task's scope. Report what changed and where. Do not claim a global migration after editing one screen.
- Preserve existing density, behavior, and information hierarchy during polish. Make the requested correction without restarting a visual experiment.

## Read the reference for the job

| Job | Read |
| --- | --- |
| Choose colors, typography, spacing, insets, or corners | [Foundations](references/foundations.md) |
| Choose a component, variant, control state, overlay, or footer | [Components and states](references/components-and-states.md) |
| Work on mail, composers, calendar, chat, snippets, or thread navigation | [Workspace patterns](references/workspace-patterns.md) |
| Work on settings, tables, billing, delivery, auth, onboarding, growth, or marketing | [Settings and other product patterns](references/settings-and-product-patterns.md) |
| Change shared APIs, implement a design, wire data, or manage themes | [Implementation rules](references/implementation.md) |
| Design in Paper, reproduce a view, or compare Paper with a running app | [Paper and visual verification](references/paper-and-verification.md) |
| Audit an interface or finish a broad sweep | [Review checklist](references/review-checklist.md) |
| Find authoritative specifications, source files, or branch compatibility | [Source map and compatibility](references/sources-and-decisions.md) |

Read both visual and implementation references when changing a shared component. A view-level task also needs its product pattern. For a full-system audit, use all references and keep an explicit coverage list of views and states.

## Finish at the right scale

Use the [repository verification policy](../../../AGENTS.md#finish) and the relevant [visual checks](references/paper-and-verification.md). Check the changed treatment in its real context and relevant states.

In the handoff, say what the user now sees, what shared component or token changed, which other views inherited it, what you inspected, and any real remaining mismatch. Keep unsupported claims about pixel parity, accessibility, or full coverage out of the report.
