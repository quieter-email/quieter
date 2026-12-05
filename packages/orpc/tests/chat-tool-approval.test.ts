import {
  foregroundSnapshotSchema,
  requiresChatToolApproval,
} from "@quieter/ai/chat-tools";
import type { ChatMessagePart } from "@quieter/database/schema";
import { describe, expect, test } from "vite-plus/test";

import { assertExactChatToolApproval } from "../src/chat/tool-approval";

const foreground = foregroundSnapshotSchema.parse({
  capabilities: ["modify_mail"],
  exchangeId: "c3fba506-9b51-4e52-88b4-364f3b6c0e58",
  expiresAt: Date.now() + 60_000,
  generation: 1,
  tabId: "tab-1",
});
const proposed = {
  input: {
    arguments: { labels: ["a", "b"], target: "item-1" },
    connectionId: "account-1",
    toolName: "delete_issue",
  },
  toolCallId: "call-1",
  type: "tool-linear_write",
};
const approved: ChatMessagePart = {
  ...proposed,
  approval: { approved: true, id: "approval-1" },
  foreground,
  state: "approval-responded",
};

describe("chat tool approval", () => {
  test.each([
    ["connector_write", { toolName: "update_issue" }, true],
    ["delete_calendar_event", {}, true],
    ["modify_mail", { action: "trash", id: "mail", target: "message" }, true],
    [
      "modify_mail",
      { action: "mark_read", id: "mail", target: "message" },
      false,
    ],
    [
      "modify_mail_batch",
      { action: "trash", ids: ["mail"], target: "message" },
      true,
    ],
    ["connector_read", {}, false],
    ["quieter_change", {}, true],
    ["send_mail", {}, true],
  ] as const)(
    "applies the approval policy for %s with %j",
    (toolName, input, required) => {
      expect(requiresChatToolApproval({ input, toolName })).toBe(required);
    }
  );

  test("rejects reordering the approved batch of mail targets", () => {
    const approvedMailPart: ChatMessagePart = {
      approval: { approved: true, id: "approval-mail" },
      foreground,
      input: {
        action: "mark_read",
        ids: ["thread-1", "thread-2"],
        target: "thread",
      },
      state: "approval-responded",
      toolCallId: "mail-call",
      type: "tool-modify_mail_batch",
    };
    expect(() => {
      assertExactChatToolApproval({
        approvedPart: approvedMailPart,
        exchangeId: foreground.exchangeId,
        foreground,
        proposedPart: {
          ...approvedMailPart,
          input: {
            action: "mark_read",
            ids: ["thread-2", "thread-1"],
            target: "thread",
          },
        },
      });
    }).toThrow(/approve/iu);
  });

  test.each([
    { approval: { approved: false, id: "approval-1" } },
    { state: "output-available" },
    { toolCallId: "another-call" },
    { type: "tool-modify_mail" },
    { foreground: { ...foreground, expiresAt: Date.now() - 1 } },
  ])("rejects an unapproved, consumed or foreign action %#", (change) => {
    expect(() => {
      assertExactChatToolApproval({
        approvedPart: { ...approved, ...change },
        exchangeId: foreground.exchangeId,
        foreground,
        proposedPart: proposed,
      });
    }).toThrow(/approve/iu);
  });

  test.each([
    { ...proposed.input, connectionId: "another-account" },
    {
      ...proposed.input,
      arguments: { labels: ["a", "b"], target: "another-item" },
    },
  ])("rejects a change to the approved account or target %#", (input) => {
    expect(() => {
      assertExactChatToolApproval({
        approvedPart: approved,
        exchangeId: foreground.exchangeId,
        foreground,
        proposedPart: { ...proposed, input },
      });
    }).toThrow(/approve/iu);
  });

  test("accepts the reviewed action independent of object key order", () => {
    const reorderedInput: unknown = JSON.parse(
      '{"toolName":"delete_issue","connectionId":"account-1","arguments":{"target":"item-1","labels":["a","b"]}}'
    );
    expect(() => {
      assertExactChatToolApproval({
        approvedPart: approved,
        exchangeId: foreground.exchangeId,
        foreground,
        proposedPart: { ...proposed, input: reorderedInput },
      });
    }).not.toThrow();
  });

  test("rejects a renewed request from a different tab", () => {
    expect(() => {
      assertExactChatToolApproval({
        approvedPart: approved,
        exchangeId: foreground.exchangeId,
        foreground: {
          ...foreground,
          expiresAt: Date.now() + 120_000,
          tabId: "another-tab",
        },
        proposedPart: proposed,
      });
    }).toThrow(/approve/iu);
  });

  test("rejects an approval from an older exchange", () => {
    expect(() => {
      assertExactChatToolApproval({
        approvedPart: approved,
        exchangeId: "another-exchange",
        foreground,
        proposedPart: proposed,
      });
    }).toThrow(/approve/iu);
  });
});
