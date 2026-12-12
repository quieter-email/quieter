# Workspace patterns

## App shell and navigation

Canvas holds navigation. Main workspaces use Panel. Desktop workspace geometry comes from `WorkspaceSection`. Below the desktop breakpoint, panels become edge to edge, with no outer border, radius, shadow, or gutter. Do not keep a desktop shell squeezed into a narrow viewport.

Use `WorkspaceHeader` for the floating desktop title and actions. Align leading and trailing controls with the content below. Keep its narrow-screen treatment in the shared component. A title, action group and count can share a baseline without a separate fill. Use `WorkspaceHeaderActionSlot` to remove both a hidden control and its reserved space.

Keep navigation on Canvas. Use shared compact sidebar buttons, group by spacing and keep count columns stable. Give the mailbox switcher and collapse control distinct hit areas. Keep Settings and Customize sidebar at the bottom of mail navigation. On a collapsed rail, reveal labels on hover without pushing the list. Keep the preview open while focus or the pointer is inside a related popup. Preserve drag resizing, keyboard resize, Escape and the user's saved width.

Adjacent panels align along their actual outer edges. Layout wrappers and docked chat use the shared `workspaceGutterClassName` and `--workspace-gutter`. Do not add another gap after a panel's existing margin. A trailing sidebar must not gain a double gutter.

Workspace content uses `min-h-0` and `min-w-0` where flex or grid children must shrink. Give scrolling to the content that should scroll. A header, body, and footer should not each accidentally create a separate viewport. Preserve safe-area and narrow-screen behavior.

`WorkspaceDock` owns the fixed-width sidebar transition and the adjacent content resize. Narrow screens overlay the dock. Product code owns open state and making covered content inert. Do not separately animate two widths and hope they remain aligned.

## Mail lists

Use the same system for mailbox lists, all inboxes, search results, and the one-panel route. Two panels is the default device preference. Narrow screens use one panel. Route state preserves message selection and the established back behavior.

Keep header actions on the same panel as the rows. Opening Search or Filters should expose the editable field or dropdown immediately. Preserve applied filters, search scope, keyboard dismissal and visible result highlights. Keep the animated return-to-top action available in long lists.

Use `MailListRowDetails`, `mailListRowFrameVariants` and `mailListRowParts` across stacked and adaptive layouts. Reserve a column for the sender, readable subject, labels, attachments and time where they fit. In stacked rows, preserve the two-line rhythm and make additional metadata deliberate. A selected row can lift slightly. Unselected rows need no border or separate fill.

Use the primary unread marker, a small muted star for importance and a distinct selection state. Omit gold gradients and glows. Keep the first-line marker aligned with the avatar in longer search results. The `row-action` buttons replace the timestamp on hover or keyboard focus. Keep a touch alternative.

Use real sender logos where authorized and available. `SenderAvatar` falls back to initials. Keep the avatar size stable, use the sender's full name in accessible labels and retain external image preferences.

## Virtualization is a behavior contract

A row geometry change affects measurements. Keep actual rendered row heights live. After a hidden list returns at another width, restore its scroll anchor and focus. Width transitions from a dock can change wrapping and row height.

Measure individual rows as needed. Defer a full list measurement until the width animation settles. Do not erase virtualization or use a fixed height assumption to hide clipping. Verify switching one/two panels, opening chat, and returning from a selected message when that layout changed.

Absolute positioning inside a virtualizer is legitimate. It does not justify absolute positioning of ordinary row text. Keep sender, subject, metadata, labels, and actions in the shared flow layout.

## Reading pane and empty selection

Align subject, sender, body, attachment and reply along a common content edge. Put history and attachments in normal flow. Use a single strong subject and quiet metadata. Keep reader controls accessible in focus mode and preserve the original mailbox, search and selection when returning. Respect attachment access and the on-demand preview path. Keep file zoom, paging and the originating conversation available.

External email content has its own formatting. Preserve links, images, tables, quoted content, contrast and the ability to inspect the original rendering.

When no message is selected, provide a minimal useful home for that pane. Recent opened mail and recent verification codes are appropriate dynamic examples. Keep the presentation lighter than a complete mail row. Do not duplicate Compose, Search, or Unread actions already one click away.

Show only context the current user is authorized to see. Mailbox ownership, expiry, and private content rules still apply to recents and codes. Handle the absence of recent data cleanly. Do not fill space with invented recommendations or repeat navigation just to avoid emptiness.

Thread navigation uses the current shared `ThreadRail` where established. It supports compact marks, nearby readable context, interaction, and selection state. Do not turn every message into a permanent expanded label. Preserve pointer proximity, drag, keyboard navigation, current-target feedback, scroll alignment, focus, and reduced motion. Inspect the current implementation before changing its spacing.

## Compose and inline reply

A new message occupies a full workspace panel. Use a comfortable writing width, connected recipient and subject rows and an aligned action toolbar. Inline replies use the distinct, lightly raised shared editor inside the reading pane. Keep the send group, attachment controls and formatting controls visible as the available width changes.

Use `ComposerFrame`, `ComposerFieldGroup`, `ComposerFieldRow`, `ComposerEditorFrame` and `ComposeEditorToolbar chrome="message"` for mail. The message toolbar uses plain shared controls. Reserve `Toolbar chrome="inset"` for callers that actually use a nested footer. `ComposerActionBar` serves the compact reply actions.

With character shortcuts enabled, C enters recipients for a new message and R places the caret in the reply body. Keep a single visible outline around the active editor. Clicking and typing should keep the caret without a ring. Never take focus back after a later click or Tab. Keep typed or pasted text above collapsed history, preserve the draft on failure and show forwarded content.

Fix the flex sizing, parent width, margin, and clipping owner. Do not hide the evidence with a negative right margin, overflow clipping on the icon, or per-button position tweaks. Test both inline and full compose because they share appearance but have different available space.

Preserve actual editing, attachments, recipients, quoted text, keyboard shortcuts, draft recovery, and send behavior. A styling pass must not replace the working editor with static text. Button progress is valid for actual Send; switch loading guidance does not ban useful action progress.

## Snippets

Snippets use the same header/list logic as mail. Align header actions with the list columns. Idle snippets normally sit directly on the Panel, with a rounded hover or selected background. Do not put the entire snippet collection in an unrelated thick-inset Section and then card every item.

Use clear title and preview columns at wide widths and an intentional narrow arrangement. Editing uses actual fields and the shared editor. Selecting, inserting, or editing a snippet must remain a discoverable existing interaction without extra visual chrome.

## Calendar workspace and navigation

Keep the desktop calendar header and schedule on one panel. The shared `Schedule` renderer owns the grid, sticky header, event geometry and day, week, month and agenda treatments.

Keep the month label in a reserved, stable width or grid column so previous and next stay at fixed x coordinates. Consecutive clicks must not chase the arrows as month names change. Check a long month, a short month, year changes, and the localized date range. Do not solve this with a hardcoded English month label or clipping meaningful date text.

Keep date navigation, Today, view, time zone, search, refresh, and sidebar actions in a coherent responsive header. Allow deliberate wrapping or a compact adaptation at narrow widths. Do not squash labels into unusable fragments simply to retain a single line.

Calendar is provider-neutral. Preserve connection, reconnect, visibility, color, read-only, and unavailable states for every supported calendar account. Do not rebuild the sidebar as a Google-only view because an older mock predates other account types.

## Calendar schedule layers

Keep the weekday and all-day rows connected to the timed grid. Align the time gutter and every column across sticky headers and the scrolling body. Subtle date and time dividers, the current-time marker and restrained event washes carry the structure. Keep text readable on arbitrary calendar colors. Use the event color for a marker or tint, with semantic foreground for the label.

In agenda view, scan by day and time. Keep idle rows quiet. Across views, preserve selection, drag, resize, keyboard focus, scroll synchronization and hour scale.

Absolute event placement is appropriate because time determines position. Prevent clipped event labels and preserve minimum interaction size. Do not change hour heights as a shortcut for general app density. Current schedule time geometry is an implementation constraint, not a new global spacing token.

## Calendar sidebars and event editor

Use the available workspace width after the sidebars open. Keep event details beside the schedule when its columns fit. Switch to the event dialog before the inspector would push days off screen.

Align the event-detail header and editor groups to the same content edges. Use spacing for ordinary fields and distinct surfaces for actual groups. Keep consistent title, all-day, date/time, time zone, recurrence, guests, location, description, calendar, color, reminders, availability, and visibility layout.

Use the shared date/time, selection, checkbox, and number controls. Align icons to the content row, not arbitrary absolute coordinates. Long descriptions wrap. Long time zones or calendar names have an intentional truncation or expansion path.

Give the event sidebar one shared panel gutter. Keep internal row padding with the shared layout. Inspect the top, sides, and bottom together, including the final action footer.

## Today and replies

Keep Today's date, timeline, reply list and schedule on a common grid. Use muted tabular counts, aligned actions and a compact empty state. A timeline cluster shows its count and opens every represented message. Preserve the user's time format and time zone.

In the reply queue, align the message and editor. Give earlier context a readable anchor beside the reply when width permits. Preserve the queue position, earlier messages and visible return path to Today. Confirm the recipient and keep unsent drafts recoverable.

## AI chat

Chat reuses the surface ladder and workspace header rather than a separate visual system. A docked transcript fills the available height. A floating conversation may retain its established height cap and measured positioning. Do not copy the floating cap into the full workspace.

The prompt uses `PromptComposerFrame` and the structured editor where established. Token fields must retain intrinsic height so multi-line content is not clipped. Context chips, attachments, tool feedback, errors, and send/stop actions use existing shared controls and states.

Open/close, dock/float, transcript scrolling, and content resizing must cooperate. Preserve keyboard focus and draft input across changes. Keep model/provider or infrastructure names out of ordinary product copy unless the user needs to configure or interoperate with them.

Account mentions, context insertion, tool activity, and safety confirmations use their established domain integrations. A tool approval is a real decision with clear consequences and shared footer actions. Do not flatten pending, error, preview, approval-required, and completed activity into the same decorative status row.

Animate changes that clarify state or position. Do not add constant motion to messages, overuse success effects, or change the conversation's data flow as part of color polish.

## Shortcut menu

Use the same Section group logic and balanced row padding as settings. Keep descriptions, group labels, and shortcut notation aligned. Use shared `Kbd` instead of a local keycap recipe. Include the top and bottom edge clearance when checking spacing.

The menu remains usable with keyboard navigation and at narrow widths. Help text wraps where needed. Do not apply the 8px layer inset as the row's text padding, and do not make every shortcut into a tall independent card.
