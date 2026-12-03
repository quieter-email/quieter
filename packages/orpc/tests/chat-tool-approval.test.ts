import {
  foregroundSnapshotSchema,
  isDestructiveConnectedToolName,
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
    "connector_write",
    "linear_write",
    "create_calendar_event",
    "update_calendar_event",
    "respond_to_calendar_event",
    "delete_calendar_event",
  ])("requires confirmation for every %s call", (toolName) => {
    expect(
      requiresChatToolApproval({
        input: { toolName: "routine_change" },
        toolName,
      })
    ).toBeTruthy();
  });

  test.each(["connector_read", "linear_read", "modify_mail"])(
    "keeps %s approval-free",
    (toolName) => {
      expect(requiresChatToolApproval({ input: {}, toolName })).toBeFalsy();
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
