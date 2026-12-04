import type { MailboxCapabilities } from "@quieter/mail/data-plane";
import { z } from "zod";

const identifierSchema = z.string().trim().min(1);

export const controlTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("user") }).strict(),
  z
    .object({
      kind: z.literal("mailbox"),
      mailboxId: identifierSchema,
      organizationId: identifierSchema,
    })
    .strict(),
  z
    .object({
      connectionId: identifierSchema,
      kind: z.literal("calendar"),
    })
    .strict(),
  z
    .object({
      kind: z.literal("organization"),
      organizationId: identifierSchema,
    })
    .strict(),
]);

export type ControlTarget = z.infer<typeof controlTargetSchema>;

export const controlScopeSchema = z.enum([
  "mailboxes:read",
  "mail:read",
  "mail:write",
  "calendar:read",
  "connectors:read",
  "organization:read",
  "organization:write",
  "settings:read",
  "automation:read",
]);

export type ControlScope = z.infer<typeof controlScopeSchema>;

export const controlMutationRequirements = {
  audit: "protected-operation-outcome",
  confirmation: "exact-action",
  idempotency: "actor-credential-target-operation-payload",
  kind: "mutation",
} as const;

type ControlOperationDefinition = {
  id: string;
  scope: ControlScope;
  target: ControlTarget["kind"];
} & (
  | {
      effect: { kind: "read" };
      capability?: never;
      organizationManager?: never;
      supportsApiMailbox?: true;
    }
  | {
      capability?: keyof MailboxCapabilities;
      effect: typeof controlMutationRequirements;
      organizationManager?: true;
    }
);

export const controlOperations = [
  {
    effect: { kind: "read" },
    id: "mailboxes.list",
    scope: "mailboxes:read",
    target: "user",
  },
  {
    effect: { kind: "read" },
    id: "mail.search",
    scope: "mail:read",
    supportsApiMailbox: true,
    target: "mailbox",
  },
  {
    effect: { kind: "read" },
    id: "mail.read_thread",
    scope: "mail:read",
    supportsApiMailbox: true,
    target: "mailbox",
  },
  {
    capability: "canMarkRead",
    effect: controlMutationRequirements,
    id: "mail.set_read",
    scope: "mail:write",
    target: "mailbox",
  },
  {
    effect: { kind: "read" },
    id: "calendar.accounts",
    scope: "calendar:read",
    target: "user",
  },
  {
    effect: { kind: "read" },
    id: "calendar.list",
    scope: "calendar:read",
    target: "calendar",
  },
  {
    effect: { kind: "read" },
    id: "calendar.events",
    scope: "calendar:read",
    target: "calendar",
  },
  {
    effect: { kind: "read" },
    id: "calendar.event",
    scope: "calendar:read",
    target: "calendar",
  },
  {
    effect: { kind: "read" },
    id: "connectors.list",
    scope: "connectors:read",
    target: "user",
  },
  {
    effect: { kind: "read" },
    id: "organization.read",
    scope: "organization:read",
    target: "organization",
  },
  {
    effect: controlMutationRequirements,
    id: "organization.settings.update",
    organizationManager: true,
    scope: "organization:write",
    target: "organization",
  },
  {
    effect: { kind: "read" },
    id: "settings.read",
    scope: "settings:read",
    target: "user",
  },
  {
    effect: { kind: "read" },
    id: "automation.read",
    scope: "automation:read",
    target: "mailbox",
  },
] as const satisfies readonly ControlOperationDefinition[];

export type ControlOperation = (typeof controlOperations)[number];
export type ControlOperationId = ControlOperation["id"];

export const controlOperationIdSchema = z.enum(
  controlOperations.map((operation) => operation.id)
);

type ControlReadOperation = Extract<
  ControlOperation,
  { effect: { kind: "read" } }
>;

export const controlReadOperationIdSchema = z.enum(
  controlOperations
    .filter(
      (operation): operation is ControlReadOperation =>
        operation.effect.kind === "read"
    )
    .map((operation) => operation.id)
);

export type ControlReadOperationId = z.infer<
  typeof controlReadOperationIdSchema
>;
