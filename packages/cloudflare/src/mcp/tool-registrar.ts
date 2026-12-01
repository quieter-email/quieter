import type {
  McpServer,
  StandardSchemaWithJSON,
} from "@modelcontextprotocol/server";
import type {
  AccountActionRegistrar,
  AccountActionToolConfig,
  ActionResult,
} from "@quieter/orpc/account-actions";
import type { z } from "zod";

export const mcpToolRegistrar = (
  server: McpServer
): AccountActionRegistrar => ({
  registerTool<Schema extends z.ZodObject>(
    name: string,
    config: AccountActionToolConfig<Schema>,
    handler: (args: z.output<Schema>) => Promise<ActionResult>
  ) {
    const inputSchema: StandardSchemaWithJSON<
      unknown,
      z.output<Schema>
    > = config.inputSchema;
    server.registerTool(name, { ...config, inputSchema }, handler);
  },
});
