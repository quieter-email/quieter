import type { z } from "zod";

export type ActionResult = {
  content: { text: string; type: "text" }[];
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
};

export type AccountActionToolConfig<Schema extends z.ZodObject> = {
  annotations: {
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
    readOnlyHint?: boolean;
  };
  description: string;
  inputSchema: Schema;
  outputSchema?: z.ZodObject;
  title: string;
};

export type AccountActionRegistrar = {
  registerTool: <Schema extends z.ZodObject>(
    name: string,
    config: AccountActionToolConfig<Schema>,
    handler: (args: z.output<Schema>) => Promise<ActionResult>
  ) => void;
};

export type AccountChange = {
  action: string;
  description: string;
  effect: "write" | "send" | "delete" | "bulk_delete" | "automation";
  payload: unknown;
  preview?: unknown;
};

export type ConfirmAccountChange = (
  change: AccountChange
) => ActionResult | null | Promise<ActionResult | null>;

export type AccountActionApproval =
  | { confirmChange: ConfirmAccountChange; principal?: string }
  | { confirmChange?: undefined; principal: string };
