import type { MailSnoozeState } from "@quieter/mail/snooze";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

import { attachMailSnoozeStates } from "../src/snooze/queries";
import type {
  getMailSnoozeStateEntries,
  reconcileMailSnoozeSource,
} from "../src/snooze/state";

const mocks = vi.hoisted(() => ({
  getMailSnoozeStateEntries: vi.fn<typeof getMailSnoozeStateEntries>(),
  reconcileMailSnoozeSource: vi.fn<typeof reconcileMailSnoozeSource>(),
}));

vi.mock(import("../src/snooze/state"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getMailSnoozeStateEntries: mocks.getMailSnoozeStateEntries,
    reconcileMailSnoozeSource: mocks.reconcileMailSnoozeSource,
  };
});

describe("mail Snooze state reconciliation", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  test("supersedes a Snooze when an unseen incoming Inbox message arrives", async () => {
    const activeState: MailSnoozeState = {
      id: "00000000-0000-4000-8000-000000000002",
      mailboxId: "mbx-1",
      returnAt: new Date(Date.now() + 60_000).toISOString(),
      status: "active",
      threadId: "thread-2",
      timeZone: "Etc/UTC",
      version: 2,
    };
    mocks.getMailSnoozeStateEntries.mockResolvedValue(
      new Map([
        [
          "thread-2",
          {
            knownIncomingMessageIds: ["msg-known"],
            state: activeState,
          },
        ],
      ])
    );
    mocks.reconcileMailSnoozeSource.mockResolvedValue({
      ...activeState,
      status: "superseded",
      version: 3,
    });

    const attached = await attachMailSnoozeStates({
      mailboxId: "mbx-1",
      messages: [
        {
          id: "msg-reply",
          labelIds: ["INBOX"],
          threadId: "thread-2",
          threadInboxIncomingMessageIds: ["msg-known", "msg-reply"],
        },
      ],
      userId: "user-1",
    });

    expect(mocks.reconcileMailSnoozeSource).toHaveBeenCalledOnce();
    expect(attached[0]?.snooze).toMatchObject({
      status: "superseded",
      version: 3,
    });
  });
});
