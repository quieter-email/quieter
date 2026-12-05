import { isMessageInMailbox } from "@quieter/app/lib/mail";
import type { MessageListItem } from "@quieter/app/lib/mail";
import { describe, expect, it } from "vite-plus/test";

import { createDemoActions, reconcileDemoSnoozes } from "./actions";
import type { DemoSnoozeSchedule, DemoSnoozeStore } from "./actions";

const setup = () => {
  let state: {
    messages: MessageListItem[];
    snoozes: Partial<Record<string, DemoSnoozeSchedule>>;
  } = {
    messages: [
      {
        attachments: [
          {
            attachmentId: "attachment",
            fileName: "notes.pdf",
            mimeType: "application/pdf",
            size: 20,
          },
        ],
        bodyText: "Full message",
        id: "hidden",
        labelIds: ["INBOX"],
        threadId: "thread",
      },
      { id: "archived", labelIds: [], threadId: "thread" },
      { id: "sent", labelIds: ["SENT"], threadId: "thread" },
    ],
    snoozes: {},
  };
  const store: DemoSnoozeStore = {
    mailboxId: "demo-test",
    updateMessages: (update) => {
      state = reconcileDemoSnoozes({
        ...state,
        messages: update(state.messages),
      });
    },
    updateSnoozes: (update) => {
      state = update(state);
    },
  };
  return {
    actions: createDemoActions(store, async () => {
      await Promise.resolve();
    }),
    read: () => state,
    store,
  };
};

const schedule = {
  kind: "snooze",
  returnAt: new Date(Date.now() + 86_400_000).toISOString(),
  timeZone: "America/New_York",
} as const;

describe("demo Snooze source behavior", () => {
  it("reschedules and returns only the saved Inbox messages while preserving loaded content", async () => {
    const { actions, read } = setup();
    await actions.applyThreadSnooze("thread", schedule);
    expect(
      read().messages.every(
        (message) => message.labelIds?.includes("INBOX") !== true
      )
    ).toBeTruthy();
    expect(isMessageInMailbox(read().messages[0], "later")).toBeTruthy();
    await actions.applyThreadSnooze("thread", {
      ...schedule,
      kind: "reschedule",
      returnAt: new Date(Date.now() + 172_800_000).toISOString(),
    });
    await actions.applyThreadSnooze("thread", { kind: "return-now" });
    expect(
      read()
        .messages.filter(
          (message) => message.labelIds?.includes("INBOX") === true
        )
        .map((message) => message.id)
    ).toStrictEqual(["hidden"]);
    expect(read().messages[0]).toMatchObject({
      attachments: [{ fileName: "notes.pdf" }],
      bodyText: "Full message",
      snooze: { status: "returned" },
    });
    await expect(
      actions.applyThreadSnooze("thread", { kind: "return-now" })
    ).rejects.toThrow(/changed/u);
  });
});
