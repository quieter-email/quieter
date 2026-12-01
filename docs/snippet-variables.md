# Snippet variables

Snippets remain mailbox-scoped reusable plain text. Inserting a snippet resolves a copy for the current composer. It never updates the stored original.

| Marker | Value |
| --- | --- |
| `{{@sender.name}}` | The current sender name, using the same mailbox and permitted sender-name override as sending. |
| `{{@sender.email}}` | The current sending mailbox address. |
| `{{@recipient.name}}` | The explicit display name of a single valid To recipient. |
| `{{@recipient.email}}` | The address of a single valid To recipient. |
| `{{?field}}` | A value to fill in the draft before sending. |

Multiple To recipients, an absent display name, missing context and unknown context markers become required fields. No contact lookup, inferred first name, Cc/Bcc selection or other mailbox data supplies a value. Names are case-sensitive, start with an ASCII letter and contain up to 64 letters, digits, dots, underscores or hyphens.

Choosing a snippet from the slash menu inserts the resolved text immediately and selects its first remaining field. The draft keeps each remaining field as its canonical `{{?field}}` text, so autosave, recovery, copy and paste, undo and send checks treat it like any other text. Outside received quotes, the editor draws each field as a readable placeholder such as "Date" or "Recipient name" instead of the marker. A caret cannot rest inside a placeholder: clicking, tapping or arrowing into one selects all of it, typing replaces it with ordinary text, and Backspace or Delete next to it removes it whole. Tab and Shift+Tab move to the next or previous field while one exists in that direction, and otherwise keep their usual behavior.

Only the explicit `@` and `?` forms are reserved. Existing generic text such as `{{name}}` and malformed markers stays literal. An existing snippet containing a valid reserved marker adopts this behavior. An odd number of immediately preceding backslashes escapes a marker; an even number leaves it active. Backslashes remain in the message, including the escape, so draft round trips cannot accidentally reactivate a literal marker. Replacement text containing active markers is still caught at send time.

Draft saving and recovery permit incomplete fields. When a send or schedule is blocked, the composer selects the first placeholder and names the remaining fields in an error message. Ordinary send, Undo Send, and scheduled send all check the HTML and plain-text bodies before accepting a new message. For replies and forwards, the server verifies received quotes against the source in the sending mailbox and checks the authored content for unresolved fields. Received quotes remain in the outgoing message.

The check recognizes decoded HTML entities and markers split across inline formatting. HTML attributes, comments, and hidden markup do not supply fields. Block boundaries do not join markers. Undo and cancel can still restore messages that entered the queue before snippet validation was introduced.
