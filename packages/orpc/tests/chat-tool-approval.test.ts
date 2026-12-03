import {
  foregroundSnapshotSchema,
  isDestructiveConnectedToolName,
  requiresChatToolApproval,
  resolveMailMutationReview,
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
    ["connector_write", { toolName: "reset_workspace" }, true],
    ["connector_write", { toolName: "update_issue" }, false],
    ["linear_write", { toolName: "delete_issue" }, true],
    ["linear_write", { toolName: "create_issue" }, false],
    ["create_calendar_event", {}, false],
    ["update_calendar_event", {}, false],
    ["respond_to_calendar_event", {}, false],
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
    [
      "modify_mail_batch",
      { action: "star", ids: ["mail"], target: "message" },
      false,
    ],
    ["connector_read", {}, false],
    ["linear_read", {}, false],
    ["quieter_change", {}, true],
    ["send_mail", {}, true],
  ] as const)(
    "applies the approval policy for %s with %j",
    (toolName, input, required) => {
      expect(requiresChatToolApproval({ input, toolName })).toBe(required);
    }
  );

  test.each([
    [
      "modify_mail",
      { action: "trash", id: "message-1", target: "message" },
      { count: 1, destructive: true, ids: ["message-1"] },
    ],
    [
      "modify_mail_batch",
      {
        action: "mark_read",
        ids: ["thread-1", "thread-2"],
        target: "thread",
      },
      {
        count: 2,
        destructive: false,
        ids: ["thread-1", "thread-2"],
      },
    ],
  ] as const)(
    "builds a schema-bound review for %s",
    (toolName, input, review) => {
      expect(resolveMailMutationReview({ input, toolName })).toMatchObject(
        review
      );
    }
  );

  test.each([
    ["modify_mail", { action: "trash", ids: ["message-1"], target: "message" }],
    [
      "modify_mail_batch",
      { action: "trash", id: "message-1", target: "message" },
    ],
    ["modify_mail", { action: "delete", id: "message-1", target: "message" }],
  ])("rejects an invalid %s review", (toolName, input) => {
    expect(resolveMailMutationReview({ input, toolName })).toBeUndefined();
  });

  test.each([
    {
      approvedInput: { action: "trash", id: "message-1", target: "message" },
      proposedInput: { action: "untrash", id: "message-1", target: "message" },
      type: "tool-modify_mail",
    },
    {
      approvedInput: {
        action: "mark_read",
        ids: ["thread-1", "thread-2"],
        target: "thread",
      },
      proposedInput: {
        action: "mark_read",
        ids: ["thread-2", "thread-1"],
        target: "thread",
      },
      type: "tool-modify_mail_batch",
    },
  ])(
    "rejects a changed exact mail mutation %#",
    ({ approvedInput, proposedInput, type }) => {
      const approvedMailPart: ChatMessagePart = {
        approval: { approved: true, id: "approval-mail" },
        foreground,
        input: approvedInput,
        state: "approval-responded",
        toolCallId: "mail-call",
        type,
      };
      expect(() => {
        assertExactChatToolApproval({
          approvedPart: approvedMailPart,
          exchangeId: foreground.exchangeId,
          foreground,
          proposedPart: {
            foreground,
            input: proposedInput,
            toolCallId: "mail-call",
            type,
          },
        });
      }).toThrow(/approve/iu);
    }
  );

  test.each([
    ["create_issue", false],
    ["update_issue", false],
    ["delete_issue", true],
    ["linear_remove_member", true],
    ["reset-workspace", true],
  ] as const)("classifies %s destructive treatment", (toolName, expected) => {
    expect(isDestructiveConnectedToolName(toolName)).toBe(expected);
  });

  test.each([
    { state: "approval-requested" },
    { approval: { approved: false, id: "approval-1" } },
    { state: "output-error" },
    { state: "output-available" },
    { toolCallId: "another-call" },
    { type: "tool-modify_mail" },
    { foreground: { ...foreground, expiresAt: Date.now() - 1 } },
    { foreground: { ...foreground, generation: 2 } },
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
    { ...proposed.input, toolName: "delete_project" },
    {
      ...proposed.input,
      arguments: { labels: ["a", "b"], target: "another-item" },
    },
    { ...proposed.input, arguments: { labels: ["b", "a"], target: "item-1" } },
    {
      ...proposed.input,
      arguments: { extra: true, labels: ["a", "b"], target: "item-1" },
    },
  ])("rejects a changed provider, target or nested argument %#", (input) => {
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

  test("accepts the reviewed action after the same workspace renews its request", () => {
    expect(() => {
      assertExactChatToolApproval({
        approvedPart: approved,
        exchangeId: foreground.exchangeId,
        foreground: { ...foreground, expiresAt: Date.now() + 120_000 },
        proposedPart: proposed,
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
