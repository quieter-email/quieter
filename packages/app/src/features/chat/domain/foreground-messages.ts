import { isForegroundClientToolName } from "@quieter/ai/chat-tools";
import { isToolUIPart } from "ai";
import type { UIMessage } from "ai";

export const foregroundRequestMessage = (message: UIMessage | undefined) => {
  if (message?.role !== "assistant") {
    return message;
  }
  const parts: Record<string, unknown>[] = [];
  for (const part of message.parts) {
    if (!isToolUIPart(part)) {
      continue;
    }
    const identity = {
      state: part.state,
      toolCallId: part.toolCallId,
      type: part.type,
    };
    if (part.state === "approval-responded") {
      parts.push({ ...identity, approval: part.approval });
    } else if (isForegroundClientToolName(part.type.slice("tool-".length))) {
      if (part.state === "output-available") {
        parts.push({ ...identity, output: part.output });
      } else if (part.state === "output-error") {
        parts.push({ ...identity, errorText: part.errorText });
      }
    }
  }
  return { id: message.id, parts, role: message.role };
};

export const needsForegroundContinuation = (messages: UIMessage[]) => {
  const message = messages.at(-1);
  if (message?.role !== "assistant") {
    return false;
  }
  const start = message.parts.findLastIndex(
    (part) => part.type === "step-start"
  );
  const tools = message.parts.slice(start + 1).filter(isToolUIPart);
  return (
    tools.length > 0 &&
    tools.every(
      (part) =>
        part.state === "output-available" ||
        part.state === "output-error" ||
        part.state === "approval-responded"
    ) &&
    tools.some(
      (part) =>
        part.state === "approval-responded" ||
        isForegroundClientToolName(part.type.replace("tool-", ""))
    )
  );
};

export const cancelForegroundMessages = (messages: UIMessage[]): UIMessage[] =>
  messages.map((message) => ({
    ...message,
    parts: message.parts.map((part) =>
      isToolUIPart(part) &&
      part.state !== "output-available" &&
      part.state !== "output-error" &&
      part.state !== "output-denied"
        ? {
            ...part,
            approval: undefined,
            errorText:
              part.state === "approval-requested" ||
              (part.state === "approval-responded" && !part.approval.approved)
                ? "This workspace action was cancelled before it ran."
                : "Stopped. Check the affected item before requesting the action again.",
            input: part.input,
            state: "output-error" as const,
          }
        : part
    ),
  }));
