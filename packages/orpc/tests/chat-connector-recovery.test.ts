import type { ChatMessagePart } from "@quieter/database/schema";
import { describe, expect, test } from "vite-plus/test";

import {
  connectorWriteOutcome,
  presentConnectorWriteRecovery,
} from "../src/chat/connector-write-journal";

describe("saved connector write recovery", () => {
  test("requires explicit review of expired writes and excludes copied or checked writes", () => {
    const original: ChatMessagePart = {
      connectorOperationId: crypto.randomUUID(),
      foreground: {
        capabilities: [],
        exchangeId: crypto.randomUUID(),
        expiresAt: Date.now() - 1000,
        generation: 1,
        tabId: "fixture-tab",
      },
      input: {
        arguments: { taskId: "fixture-task" },
        connectionId: "fixture-account",
        provider: "todoist",
        toolName: "complete_task",
      },
      output: { status: "unknown" },
      state: "output-available",
      toolCallId: "fixture-write",
      type: "tool-connector_write",
    };
    const checked = { ...original, output: { status: "checked" } };
    const [recent, copied, acknowledged] = presentConnectorWriteRecovery({
      createdAt: new Date(),
      parts: [original, { ...original, foreground: undefined }, checked],
    }).parts;
    const [expired] = presentConnectorWriteRecovery({
      createdAt: new Date(0),
      parts: [original],
    }).parts;

    expect(recent).toHaveProperty("connectorWriteRecovery.retryUntil");
    expect(recent).not.toHaveProperty(
      "connectorWriteRecovery.retryUntil",
      null
    );
    expect(expired).toMatchObject({
      connectorWriteRecovery: { retryUntil: null },
    });
    expect(connectorWriteOutcome(original)).toBe("unresolved");
    expect(copied).not.toHaveProperty("connectorWriteRecovery");
    expect(acknowledged).not.toHaveProperty("connectorWriteRecovery");
    expect(connectorWriteOutcome(checked)).toBeNull();
  });
});
