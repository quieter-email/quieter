# Settings and other product patterns

## Settings are one system

Account, preferences, teams, members, labels, snippets, connectors, keys, domains, billing, usage, and delivery must share the same grouping logic. A settings page should not look older because its data is different.

Use the app's `settings-layout` adapter for anchored sections and searchable rows. Settings opens in `SettingsDialog`, a frame whose size depends only on the window. The sidebar sits on Canvas with compact navigation, selection fill and a clear search field. The page sits in an inset Panel with a fixed title, its action and the close button. Never let a page, loading state or search change the frame or move the title. The dialog and every page in it open instantly: no entry animation, no lazy imports, and data fetched ahead in `settings-prefetch.ts`. Only closing animates, with a short scale and fade.

Use `SettingsPageHeader` for the page title (16px in the settings dialog, 20px on full pages) and `SettingsSectionLayout` for 14px group headings. Use the regular 13px row title and 12px supporting text from shared settings components. Let headings and help wrap in narrow containers. Keep actions stable at the trailing edge.

Use `SettingsCard` for a related form group, with transparent rows inside it. Avoid a separate card or line around each preference. Keep the labels manager's grouped rows, and give mailbox-like lists such as snippets an open panel with a selected state.

## Settings row spacing

The row layout owns its padding through the guide's [settings spacing contract](../../../../docs/design-system.md#product-surfaces). Compare the active theme and container width before treating a difference as a defect.

Use the shared 16px vertical padding and 24px horizontal inset, shrinking to 16px horizontally in narrow containers. Use `SettingsInsetRows density="compact"` for short list rows with 6px vertical spacing. Preserve comfortable clearance around text and actions. An action contributes height, so equal raw x/y padding is not always equal visual spacing. Compare the action's outer box to every card edge. Do not leave it cramped against the right edge while the same row has generous vertical clearance.

Use one padding owner. Do not put a padded `SettingsCard` wrapper around a row that already owns its inset. Do not turn small shade gaps into row content padding. A multi-row group should have predictable first/last clearance and consistent gaps between its actual row contents.

Labels and supporting text stay together. Controls align within the row when space permits and stack deliberately when it does not. Long values, domains, email addresses, and translated labels must not push actions out of the card. Descriptions and errors wrap. Repeated controls align along a shared column where the form benefits from comparison.

Current main removed older plain-row and standalone-navigation variants from shared settings APIs. Do not recreate those deleted recipes because an old branch or snippet still shows them. Read the current `settings-layout.tsx` before implementing.

## Settings actions and data

Primary Save stays tied to the active theme. Pending and dirty state must reflect the actual form. Do not disable a whole settings view while one independent optimistic preference updates. Do not show success before an operation that cannot be optimistic has completed.

Disconnect is ordinarily a neutral supporting action. Delete, remove, reset, and other irreversible actions use destructive appearance. Explain actual consequences in a confirmation when required. Keep row actions distinct from the completing footer rule.

Show the ordinary user's data and permissions. Billing should not default to an internal unlimited plan. Teams, keys, authentication, connected accounts, and onboarding should depict the components and states customers see. Use representative sample data without real secrets, private mail, or development-only banners.

Include permission-limited, empty, pending, error, and success states when relevant. An unavailable permission is not the same as an empty account. A styling pass must preserve search anchors, navigation, and focus behavior.

## Tables and DNS

Align column labels to the values beneath them, including the last status or action column. Reserve a quiet heading treatment for tables that need it. Keep the table in a single group. Avoid stacking a workspace header, table header and boxed rows on separate fills.

Rows generally do not need decorative borders. Maintain readable column rhythm, row padding, status Pill placement, long value behavior, and copy actions. DNS host names, TXT values, TTL, priority, and verified state have different width needs. Keep the table usable at narrow widths through its established scroll or responsive treatment.

A status Pill should not touch the right edge or sit on a different baseline from its row. Check first/last rows and one-row empty-state replacements. Do not fix text alignment by absolutely positioning column labels.

## Billing and usage

Billing is part of settings. Use the same Section shape, row padding, input controls, action hierarchy, and Detail summaries. Preserve plan status, access limits, owner permissions, and loading/error distinctions.

Account billing and organization usage have distinct scopes in current main. `account-billing-panel.tsx` owns account billing, while the organization's view is titled Usage & limits. Do not move account actions into team settings or infer billing scope from an older board.

Use the actual `ManagedUsageSummary` renderer with sample data in the gallery. It must show the same composition as the product. An unlimited development account is not a reason to omit the production usage UI from the component reference.

Totals, balance, overage, and related numbers can share one Detail summary inside the Section. Avoid a separate card for each number. Keep labels close to values. Use the shared 20px title treatment for totals, align comparable numbers and retain units and billing-period context.

The segmented usage bar is a main information element. Give it room above and below. Align its allocated track width with the summary and legend structure. Use system-appropriate rounded ends, not an exaggerated capsule and not a square slab. Segments meet cleanly inside one clipped track. Do not round each segment or distort values to make zero usage visible.

A small nested layer gap does not mean the chart should touch the summary or legend. Use the real billing renderer's geometry, not the generic small `ProgressTrack`, to reproduce the usage chart.

Legend colors and values map to the same categories as the bar. Text stays readable in every theme. Responsive columns preserve category/value association. Zero amounts, a nearly full balance, overflow/overage, and absent categories need coherent rendering.

Rate summaries, allow-overage settings, overage limits, alert thresholds, and Save actions use the existing controls and groups. Do not give billing cards a larger radius than all other settings. Avoid giant gaps introduced by `justify-between`, fixed-height wrappers, or extra margins between totals and activity.

Do not change billing math, prices, credits, or entitlement semantics while restyling. Product content comes from the domain contract, not the marketing screenshot.

## Delivery overview

Group related headline counts in one summary. Keep the activity heading on the surrounding surface. Keep a deliberate but modest gap between summary, heading, graph, and supporting counts.

Use real units, period, and time zone labels. Keep chart and legend colors semantically consistent. Do not label server acceptance as proof of inbox placement or tracking activity as proof a person read a message. Existing explanatory tooltips are part of the product behavior.

Keep event types and filters consistent with their data source. Empty activity is not a chart crash. Handle zeros without giant placeholder heights. Use the shared chart rather than rebuilding its controls or tones in each delivery surface.

## Authentication and onboarding

Public auth and onboarding use the same tokens, type, controls, actions, and corner logic as the product. Atmospheric artwork or shaders can frame the form, but must preserve readable text, input contrast, and a stable fallback.

Design the actual normal-user paths. Include relevant sign-in, verification, account creation, recovery, invitation, setup, error, and completed states. Do not substitute a local preview account picker, debug login, developer secrets, or backend configuration page for the customer UI.

Fields, password controls, validation, and completing actions use shared components. Preserve correct labels, keyboard flow, paste, autofill, password managers, return navigation, and expired-link behavior. A visual change must not merge identity OAuth with Gmail access or expose credentials in screenshots.

Onboarding setup options use existing selectable cards and progress where appropriate. Avoid a full set of new rounded boxes for a flow that already has a shared composition. Keep footer actions consistent and explain why a primary action is disabled when the user needs that information to proceed.

## Audiences, templates, and campaigns

These patterns correspond to the [PR #389 compatibility snapshot](sources-and-decisions.md#compatibility-snapshots). Verify their availability in the target branch before using them. Do not add a missing feature as part of unrelated design work.

Growth workspaces reuse the workspace panel, open desktop header, ordinary form controls, semantic status Pills, list behavior and shared dialogs.

Use the established shared app-domain wrappers for broadcast content instead of duplicating them in audiences, templates, and campaigns. Lists, detail pages, contact/import dialogs, segment choices, content editing, review, queueing, and delivery states retain their domain hierarchy.

Preserve differences between draft editing and a sent/queued campaign. Review should expose the resolved recipients, message, and meaningful settings. Actual send is an authorized external operation, not something to execute just to check styling. Use safe preview data and do not let a playful demo enqueue real mail.

Audience unsubscribe defaults can be inherited by a campaign or explicitly overridden. Show inherited versus custom settings clearly through the existing shared field group. URL validation, immutable queued snapshots, and membership scope are behavioral contracts. Styling must not bypass them or create a second unsubscribe-policy model.

Template source, rendered preview, and any local-authoring integration must use the existing content contract. Do not rebuild the editor as a local textarea simply because an old board predates newer authoring controls.

## Public unsubscribe

The public campaign-unsubscribe view belongs to the same [PR #389 snapshot](sources-and-decisions.md#compatibility-snapshots). It is distinct from the mailbox unsubscribe action. Verify which path exists in the branch being changed.

The public confirmation view uses the same visual language with no app sidebar or sign-in requirement. Include confirmation, success, already-unsubscribed, invalid/expired link, and error behavior according to the current handler contract.

Opening a GET link must not itself unsubscribe a recipient. A confirm action performs the operation. Standard one-click POST is a separate native/server path and must keep its protocol behavior. Do not add mandatory login, client-only JavaScript, tracking, or a decorative step that breaks the actual mail link.

Use careful action semantics. Unsubscribe is a preference action, not account deletion. The confirmation and success text should explain the scope without exposing unrelated recipient information. A retry should be safe. Error UI should not reveal token or membership internals.

Custom unsubscribe destinations can be allowed by the sender's policy. Their UI must explain that custom handling still has to update the Quieter membership through the supported path. Never imply that a format-valid custom URL has been operationally verified.

## Landing page

Marketing uses shared tokens and controls. Its dedicated layout, illustrations, shaders, and storytelling have a different job from a dense workspace. Do not apply workspace header insets to every feature or pricing card.

During design-system maintenance, change `packages/landing` only when the user explicitly includes the landing page. Outside design-system maintenance, change `packages/landing` only when the request explicitly includes the landing page or an authorized shared change actually affects it. Preserve intentional full-height marketing sections. A product whitespace bug is not permission to collapse the landing page's section heights.

Feature groups and pricing need clear hierarchy with restrained type. Each feature section opens with its heading and a muted lead line stacked together, and its points use 20px titles with 16px descriptions on desktop; tiny one-line captions spread across a wide grid read as a spec sheet. Use reasonable content padding and distinct blocks rather than a stack of tiny-inset rows squeezed into a large table-like box. Plans should be comparable without oversized bold names or prices. Use live product facts rather than stale mock prices.

The waitlist field is a deliberate visual exception. Over atmospheric artwork, use the approved darker field treatment so it does not dominate the hero. Keep the actual form semantics, email validation, keyboard submit, progress, success, and failure behavior. Implement the exception at its existing marketing owner, not by darkening all product inputs.

The footer wordmark is large lowercase `quieter` text with reduced opacity and a subtle fade. It does not require a GPU shader. This decorative, `aria-hidden` artwork may use the existing absolute positioning behind the content. Keep real links and copyright in flow and readable over it. Prevent overlap with interactive targets and horizontal overflow.

Small demos can be quietly interactive. Shortcut keys can be clicked, snippets inserted, draft text sent in the demo, and labels changed. The interaction should be discoverable without a tutorial, use local deterministic sample state, and provide restrained feedback. Do not contact a provider, send actual mail, mutate user data, or create a second production app behind the marketing preview.

Preserve the real shader/artwork appearance where requested. Keep runtime effects bounded, responsive, reduced-motion aware where relevant, and independent from critical form rendering. A screenshot of a shader in Paper is acceptable when the effect does not need to be editable there.
