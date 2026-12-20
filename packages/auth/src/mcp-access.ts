import { z } from "zod";

const mcpPermissionsSchema = z.strictObject({
  billing: z.boolean(),
  delete: z.boolean(),
  manage: z.boolean(),
  send: z.boolean(),
});
const mailboxIdsSchema = z.array(z.string().trim().min(1));

export const fullMcpAccess = {
  mailboxes: { kind: "all" as const },
  permissions: { billing: true, delete: true, manage: true, send: true },
} satisfies {
  mailboxes: { kind: "all" };
  permissions: z.infer<typeof mcpPermissionsSchema>;
};

const featureAccess = z.enum(["none", "read", "manage"]);
export const fullFeatureAccess = {
  actions: "manage",
  calendar: "manage",
} as const;

export const mcpAccessSchema = z.union([
  z.object({ level: z.literal("full") }).transform(({ level }) => ({
    ...fullMcpAccess,
    features: fullFeatureAccess,
    level,
  })),
  z.object({
    features: z
      .object({ actions: featureAccess, calendar: featureAccess })
      .optional(),
    level: z.enum(["mail", "account"]).optional(),
    mailboxes: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("all") }),
      z.object({ ids: mailboxIdsSchema, kind: z.literal("selected") }),
      z.object({ ids: mailboxIdsSchema, kind: z.literal("all-except") }),
    ]),
    permissions: mcpPermissionsSchema,
  }),
]);

export type McpAccess = z.infer<typeof mcpAccessSchema>;

export const filterMcpMailboxes = <Item extends { id: string }>(
  access: McpAccess,
  items: Item[]
) => {
  const { mailboxes } = access;
  if (mailboxes.kind === "all") {
    return items;
  }
  const ids = new Set(mailboxes.ids);
  return items.filter(
    ({ id }) => ids.has(id) === (mailboxes.kind === "selected")
  );
};
