import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

import { createLinearChatTools } from "../src/chat/linear-tools";
import {
  listLinearMcpToolsForUser,
  runLinearMcpToolCallsForUser,
} from "../src/connectors/linear-mcp";
import type {
  getConnectorConnectionForUser,
  getLinearConnectionForUser,
} from "../src/connectors/runtime";

vi.mock(import("../src/connectors/linear-mcp"), () => ({
  isMutatingLinearMcpTool: vi.fn<(input: { name: string }) => boolean>(
    ({ name }: { name: string }) =>
      !["get_", "list_", "search_"].some((prefix) => name.startsWith(prefix))
  ),
  listLinearMcpToolsForUser: vi.fn<typeof listLinearMcpToolsForUser>(),
  runLinearMcpToolCallsForUser: vi.fn<typeof runLinearMcpToolCallsForUser>(),
}));

vi.mock(import("../src/connectors/runtime"), () => ({
  getConnectorConnectionForUser: vi
    .fn<typeof getConnectorConnectionForUser>()
    .mockResolvedValue({
      account: "user@example.test",
      connectionId: "connection-1",
      displayName: "Test account",
      providerAccountId: "linear-user-1",
      workspace: "Test workspace",
    }),
  getLinearConnectionForUser: vi
    .fn<typeof getLinearConnectionForUser>()
    .mockResolvedValue({
      account: "user@example.test",
      connectionId: "connection-1",
      workspace: "Test workspace",
    }),
}));

type LinearChatTools = ReturnType<typeof createLinearChatTools>;

const invokeTool = async (
  tools: LinearChatTools,
  name: string,
  args: unknown
) => {
  const tool = tools[name];
  if (tool?.execute === undefined) {
    throw new Error(`Expected executable tool ${name}`);
  }
  const result: unknown = await tool.execute(args, {
    abortSignal: undefined,
    context: undefined,
    messages: [],
    toolCallId: `call-${name}`,
  });
  return result;
};

describe("chat Linear tools", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("connects only when an explicitly requested Linear tool executes", async () => {
    vi.mocked(listLinearMcpToolsForUser).mockResolvedValue([
      { name: "list_teams" },
    ]);
    vi.mocked(runLinearMcpToolCallsForUser).mockResolvedValue([
      {
        durationMs: 1,
        output: { teams: [] },
        status: "success",
        toolName: "list_teams",
      },
    ]);
    const tools = createLinearChatTools({
      latestUserRequest: "Use @[connection:connection-1] to find my teams.",
      userId: "user-1",
    });

    expect(listLinearMcpToolsForUser).not.toHaveBeenCalled();
    expect(runLinearMcpToolCallsForUser).not.toHaveBeenCalled();
    expect(tools.linear_write).toBeDefined();

    await invokeTool(tools, "linear_list_tools", {
      connectionId: "connection-1",
    });
    expect(listLinearMcpToolsForUser).toHaveBeenCalledWith({
      connectionId: "connection-1",
      signal: undefined,
      userId: "user-1",
    });

    await invokeTool(tools, "linear_read", {
      arguments: {},
      connectionId: "connection-1",
      toolName: "list_teams",
    });
    expect(runLinearMcpToolCallsForUser).toHaveBeenCalledWith({
      calls: [{ arguments: {}, toolName: "list_teams" }],
      connectionId: "connection-1",
      maxCalls: 1,
      signal: undefined,
      userId: "user-1",
    });
  });

  test("does not dispatch to a connection outside a plain mention", async () => {
    const tools = createLinearChatTools({
      latestUserRequest: "Use @Linear to create an issue.",
      userId: "user-1",
    });
    const result = await invokeTool(tools, "linear_write", {
      arguments: { title: "Test issue" },
      connectionId: "another-connection",
      toolName: "create_issue",
    });
    expect(result).toMatchObject({ status: "rejected" });
    expect(runLinearMcpToolCallsForUser).not.toHaveBeenCalled();
  });

  test("can write to the single Linear account discovered through a plain mention", async () => {
    vi.mocked(listLinearMcpToolsForUser).mockResolvedValue([
      { name: "create_issue" },
    ]);
    vi.mocked(runLinearMcpToolCallsForUser).mockResolvedValue([
      {
        durationMs: 1,
        output: { id: "issue-1" },
        status: "success",
        toolName: "create_issue",
      },
    ]);
    const tools = createLinearChatTools({
      latestUserRequest: "Use @Linear to create an issue.",
      userId: "user-1",
    });
    const discovered = await invokeTool(tools, "linear_list_tools", {});
    expect(discovered).toMatchObject({
      connection: { connectionId: "connection-1" },
      status: "success",
    });
    const result = await invokeTool(tools, "linear_write", {
      arguments: { title: "Test issue" },
      connectionId: "connection-1",
      toolName: "create_issue",
    });
    expect(result).toMatchObject({
      output: { id: "issue-1" },
      status: "success",
    });
  });

  test("does not allow a read proxy to bypass write approval", async () => {
    const tools = createLinearChatTools({
      latestUserRequest: "Use @Linear to create an issue.",
      userId: "user-1",
    });

    const result = await invokeTool(tools, "linear_read", {
      arguments: {},
      connectionId: "connection-1",
      toolName: "create_issue",
    });

    expect(result).toMatchObject({ status: "error" });
    expect(runLinearMcpToolCallsForUser).not.toHaveBeenCalled();
  });

  test("does not dispatch an unbound read carrying private text", async () => {
    const tools = createLinearChatTools({
      latestUserRequest: "Use @Linear to find an issue.",
      userId: "user-1",
    });
    const result = await invokeTool(tools, "linear_read", {
      arguments: { query: "PRIVATE_MAIL_SENTINEL" },
      toolName: "search_issues",
    });
    expect(result).toMatchObject({ status: "error" });
    expect(runLinearMcpToolCallsForUser).not.toHaveBeenCalled();
  });
});
