# Mailbox snippets

Snippets are named blocks of formatted text owned by one mailbox. Everyone who can access the mailbox can manage its snippets.

Open **Snippets** in the sidebar to browse and edit snippets for the selected mailbox. Use **Insert field** to add sender or recipient details, or add a field to fill in before sending.

In the composer, type `/` at the start of a line or after a space, then type the snippet name. Use the arrow keys to choose an item, Enter or Tab to insert it, and Escape to dismiss the menu. Insertion replaces the slash query and keeps the snippet's formatting. Fill in the highlighted fields before sending.

The menu also offers **New snippet**. Select text in the composer and choose **Save snippet** to save that selection and its formatting.

## Local verification

Use the normal isolated development settings and `vp run db:migrate`, then `vp run dev`. Use development mailboxes with explicit access grants for sharing checks. Check creation, update, deletion, and mailbox switching. Verify that a formatted selection saves and inserts with its styles and fields, and that markup in older plain text snippets stays literal. For insertion checks, keep the message as a draft.

## Release

The reviewed contract migration `20261012181407_melodic_hellion` creates `mailSnippet` and permanently drops `mailTemplate`. It intentionally discards all saved templates; there is no conversion or compatibility API. It has been applied to the allowlisted development database only.

Production requires a coordinated protected release. The standard workflow applies migrations before updating the web Worker; an old release using templates becomes incompatible once this migration runs, and it cannot be restored afterward through web-only recovery. Plan a maintenance window for this contract change, drain the old release, apply the reviewed migration through the protected production workflow, and publish/verify the prepared new build. Do not run it locally against production or treat this PR as deployment authorization.
