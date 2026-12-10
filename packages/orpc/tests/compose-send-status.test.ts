import { describe, expect, test } from "vite-plus/test";

import { composeSendStatusForClient } from "../src/mail/compose-send-status";

const ambiguous = {
  definitiveRejection: false,
  status: "rejected" as const,
};

describe(composeSendStatusForClient, () => {
  test("does not report rejected while a send is held or dispatching", () => {
    for (const deliveryStatus of [
      "preparing",
      "scheduled",
      "sending",
      "uncertain",
      "sent",
    ] as const) {
      expect(
        composeSendStatusForClient(ambiguous, deliveryStatus)
      ).toStrictEqual({
        status: "pending",
      });
    }
  });

  test("keeps a confirmed refusal and sends that are not in progress", () => {
    const rejected = {
      definitiveRejection: true,
      status: "rejected" as const,
    };
    expect(composeSendStatusForClient(rejected, "sending")).toStrictEqual(
      rejected
    );
    expect(composeSendStatusForClient(ambiguous, "failed")).toStrictEqual(
      ambiguous
    );
    expect(composeSendStatusForClient(ambiguous, "cancelled")).toStrictEqual(
      ambiguous
    );
    expect(composeSendStatusForClient(ambiguous, null)).toStrictEqual(
      ambiguous
    );
  });

  test("keeps a confirmed or still-pending provider receipt", () => {
    const sent = {
      id: "send-1",
      messageId: "message-1",
      status: "sent" as const,
      threadId: "thread-1",
    };
    expect(composeSendStatusForClient(sent, "sent")).toStrictEqual(sent);
    expect(
      composeSendStatusForClient({ status: "pending" }, "sending")
    ).toStrictEqual({ status: "pending" });
  });
});
