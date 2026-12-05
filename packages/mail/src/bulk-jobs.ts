import { z } from "zod";

const mailIdSchema = z.string().trim().min(1).max(255);
const labelIdsSchema = z.array(mailIdSchema).min(1).max(50);

export const bulkMailScopeSchema = z.object({
  excludedMessageIds: z.array(mailIdSchema).max(250).default([]),
  folder: z.enum(["all", "inbox", "done", "unread", "sent", "spam", "trash"]),
  labelId: mailIdSchema.optional(),
  query: z.string().trim().max(8192),
});

export const bulkMailActionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("done") }),
  z.object({ kind: z.literal("return-to-inbox") }),
  z.object({ kind: z.literal("mark-important") }),
  z.object({ kind: z.literal("mark-read") }),
  z.object({ kind: z.literal("mark-unread") }),
  z.object({ kind: z.literal("add-labels"), labelIds: labelIdsSchema }),
  z.object({ kind: z.literal("remove-labels"), labelIds: labelIdsSchema }),
  z.object({ kind: z.literal("move-spam") }),
  z.object({ kind: z.literal("move-trash") }),
  z.object({ kind: z.literal("restore") }),
]);

export const bulkMailPrepareSchema = z.object({
  action: bulkMailActionSchema,
  autoStart: z.boolean().optional(),
  mailboxId: mailIdSchema,
  requestId: z.uuid(),
  scope: bulkMailScopeSchema,
});

export const bulkMailJobKeySchema = z.object({
  jobId: z.uuid(),
  mailboxId: mailIdSchema,
});

export const bulkMailControlSchema = bulkMailJobKeySchema.extend({
  operation: z.enum(["start", "pause", "resume", "stop"]),
});

export const bulkMailListSchema = bulkMailJobKeySchema.pick({
  mailboxId: true,
});

export const bulkMailJobStatusSchema = z.enum([
  "preparing",
  "ready",
  "queued",
  "running",
  "paused",
  "stopping",
  "completed",
  "stopped",
  "failed",
]);

export const bulkMailJobSchema = z.object({
  action: bulkMailActionSchema,
  changed: z.int().nonnegative(),
  createdAt: z.iso.datetime(),
  cutoffAt: z.iso.datetime(),
  error: z.string().nullable(),
  failed: z.int().nonnegative(),
  id: bulkMailJobKeySchema.shape.jobId,
  inFlight: z.boolean(),
  mailboxId: bulkMailJobKeySchema.shape.mailboxId,
  matched: z.int().nonnegative(),
  processed: z.int().nonnegative(),
  retryAt: z.iso.datetime().nullable(),
  scope: bulkMailScopeSchema,
  skipped: z.int().nonnegative(),
  status: bulkMailJobStatusSchema,
  uncertain: z.int().nonnegative(),
  updatedAt: z.iso.datetime(),
});

export type BulkMailAction = z.infer<typeof bulkMailActionSchema>;
export type BulkMailControl = z.infer<typeof bulkMailControlSchema>;
export type BulkMailScope = z.infer<typeof bulkMailScopeSchema>;
export type BulkMailJobStatus = z.infer<typeof bulkMailJobStatusSchema>;

export type BulkMailJob = z.infer<typeof bulkMailJobSchema>;
