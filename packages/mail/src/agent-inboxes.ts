import { z } from "zod";

export const AGENT_INBOX_DOMAIN = "agents.quieter.dev";

export const hostedAgentPrefix = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .slice(0, 48)
    .replaceAll(/^-+|-+$/gu, "");

const mailboxId = z.string().trim().min(1).max(128);
const messageId = z.string().min(1).max(512);
const expiresIn = z
  .string()
  .regex(/^(?:[1-9]\d{0,2}h|[1-9]\d?d)$/u)
  .refine(
    (value) => Number(value.slice(0, -1)) <= (value.endsWith("h") ? 720 : 30),
    "Choose between 1 hour and 30 days."
  );
export const agentInboxSchema = z.object({
  createdAt: z.iso.datetime(),
  credentialId: z.string(),
  emailAddress: z.email(),
  expiresAt: z.iso.datetime().nullable(),
  mailboxId,
  retiredAt: z.iso.datetime().nullable(),
});

export const agentInboxInputs = {
  attachment: z.strictObject({ attachmentId: messageId, mailboxId, messageId }),
  create: z.strictObject({
    domain: z.string().trim().toLowerCase().pipe(z.hostname()).optional(),
    expiresIn: expiresIn.optional(),
    name: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^[^\r\n]+$/u),
    operationId: z.uuid(),
  }),
  list: z.strictObject({}),
  retire: z.strictObject({ mailboxId }),
  search: z.strictObject({
    inboxOnly: z.boolean().optional(),
    mailboxId,
    pageToken: z.string().max(4096).optional(),
    query: z.string().max(1000).optional(),
    receivedAfter: z.iso.datetime().optional(),
  }),
  send: z.strictObject({
    mailboxId,
    operationId: z.uuid(),
    replyToMessageId: messageId.optional(),
    subject: z
      .string()
      .max(500)
      .regex(/^[^\r\n]*$/u),
    text: z.string().min(1).max(100_000),
    to: z.array(z.email()).min(1).max(10),
  }),
  subscribe: z.strictObject({
    mailboxId,
    url: z.url({ protocol: /^https$/u }).max(2048),
  }),
  thread: z.strictObject({
    mailboxId,
    messageId: messageId.optional(),
    pageToken: z.string().max(4096).optional(),
    threadId: messageId,
  }),
  unsubscribe: z.strictObject({ mailboxId }),
  update: z.strictObject({ expiresIn: expiresIn.nullable(), mailboxId }),
};
export type AgentInboxAction = keyof typeof agentInboxInputs;

const summarySchema = z.object({
  cc: z.string().optional(),
  date: z.string().optional(),
  direction: z.enum(["inbound", "outbound"]).optional(),
  from: z.string().optional(),
  id: z.string(),
  receivedAt: z.iso.datetime().optional(),
  replyTo: z.string().optional(),
  snippet: z.string().optional(),
  subject: z.string().optional(),
  threadId: z.string(),
  to: z.string().optional(),
});
const fileSchema = z.object({
  attachmentId: z.string(),
  contentId: z.string().optional(),
  fileName: z.string(),
  mimeType: z.string(),
  size: z.number(),
});
const messageSchema = summarySchema.extend({
  attachments: z.array(fileSchema),
  bodyHtml: z.string().optional(),
  bodyOmitted: z.boolean().optional(),
  bodyText: z.string().optional(),
  verificationCode: z
    .object({
      code: z.string(),
      expiresAt: z.iso.datetime(),
      service: z.string().nullable(),
    })
    .optional(),
});
const searchSchema = z.object({
  messages: z.array(summarySchema),
  nextPageToken: z.string().optional(),
});
const sendSchema = z.object({
  id: z.string(),
  idempotent: z.boolean(),
  messageId: z.string().nullable(),
  threadId: z.string(),
});
const okSchema = z.object({ ok: z.literal(true) });

export const agentInboxOutputs = {
  attachment: fileSchema.extend({ base64: z.string() }),
  create: agentInboxSchema,
  list: z.object({ inboxes: z.array(agentInboxSchema) }),
  retire: okSchema,
  search: searchSchema,
  send: sendSchema,
  subscribe: z.object({ secret: z.string().min(1) }),
  thread: z.object({
    messages: z.array(messageSchema),
    nextPageToken: z.string().optional(),
    threadId: z.string(),
  }),
  unsubscribe: okSchema,
  update: agentInboxSchema,
} satisfies Record<AgentInboxAction, z.ZodType>;
