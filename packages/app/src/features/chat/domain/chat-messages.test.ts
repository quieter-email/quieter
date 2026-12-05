import { toCanonicalTranscript } from "@quieter/ai/chat-transcript";
import { getAssistantProgress } from "@quieter/app/features/chat/domain/chat-messages";
import { isChatToolPart } from "@quieter/app/features/chat/domain/chat-tools";
import type { UIMessage } from "ai";
import { describe, expect, test } from "vite-plus/test";

describe("chat message conversion", () => {
  test("keeps legacy memory tool activity hidden when restoring history", () => {
    const restored = toCanonicalTranscript([
      {
        id: "assistant",
        parts: [
          {
            input: {},
            output: { status: "success" },
            state: "output-available",
            toolCallId: "internal-context",
            type: "tool-memory",
          },
        ],
        role: "assistant",
      },
    ]);
    const parts = restored.flatMap((message) => message.parts);
    expect(parts.filter(isChatToolPart)).toHaveLength(0);
  });

  test("reloads interrupted actions as uncertain and preserves their history", () => {
    const messages = toCanonicalTranscript([
      {
        id: "user",
        parts: [{ text: "Move it to trash", type: "text" }],
        role: "user",
      },
      {
        id: "assistant",
        parts: [
          {
            approval: { approved: true, id: "approval" },
            input: { action: "trash" },
            state: "approval-responded",
            toolCallId: "trash",
            type: "tool-modify_mail",
          },
        ],
        role: "assistant",
      },
    ]);

    expect(messages[1]?.parts[0]).toMatchObject({
      input: { action: "trash" },
      state: "output-error",
    });
  });
});

describe("assistant progress", () => {
  test("reports hidden tool work while its details stay private", () => {
    const parts: UIMessage["parts"] = [
      { state: "done", text: "I will check.", type: "text" },
      {
        input: {},
        state: "input-available",
        toolCallId: "context",
        type: "tool-read_personal_context",
      },
    ];
    expect(getAssistantProgress(parts, true)).not.toBeNull();
    expect(parts.filter(isChatToolPart)).toHaveLength(0);
    expect(getAssistantProgress(parts, false)).toBeNull();
  });
});
