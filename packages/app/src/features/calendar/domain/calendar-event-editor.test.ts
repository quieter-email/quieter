import { describe, expect, it } from "vite-plus/test";

import {
  createCalendarEventEditorStore,
  receiveCalendarEvent,
} from "./calendar-event-editor";
import { parseCalendarEventForm } from "./calendar-event-form";
import { createCalendarPreviewEvents } from "./calendar-preview";

const timeZone = "Europe/Berlin";
const [event] = createCalendarPreviewEvents({ date: "2026-10-26", timeZone });
const editor = { event, kind: "edit", scope: "occurrence" } as const;

describe("calendar event editor session", () => {
  it("preserves a dirty draft and its version when the event refreshes", () => {
    const store = createCalendarEventEditorStore(editor, timeZone);
    store.setState((current) => ({
      ...current,
      values: { ...current.values, title: "My unsaved title" },
    }));
    receiveCalendarEvent({
      editor: {
        ...editor,
        event: { ...event, title: "Someone else's title", version: "new" },
      },
      store,
      timeZone,
    });
    const state = store.get();
    expect(parseCalendarEventForm(state.values, state.baseEvent).title).toMatch(
      /my unsaved title/iu
    );
    expect(state.baseEvent?.version).toBe(event.version);
    expect(state.sourceEvent?.title).toMatch(/someone else's title/iu);
  });
});
