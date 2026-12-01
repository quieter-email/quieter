import { z } from "zod";

export const sendMessageResultSchema = z.object({
  idempotencyKey: z.string().optional(),
  idempotent: z.boolean().optional(),
  messageId: z.string().nullable(),
  sent: z.literal(true),
});
export type SendMessageResult = z.infer<typeof sendMessageResultSchema>;

export const sendOperationSchema = z.discriminatedUnion("status", [
  z.object({ messageId: z.string(), status: z.literal("accepted") }),
  z.object({ status: z.literal("pending") }),
  z.object({ status: z.literal("unknown") }),
  z.object({ status: z.literal("rejected") }),
]);
export type SendOperation = z.infer<typeof sendOperationSchema>;

export const mailCorrelationMetadataSchema = z
  .record(
    z.string().min(1).max(64),
    z.union([z.string().max(512), z.number(), z.boolean(), z.null()])
  )
  .refine(
    (value) => Object.keys(value).length <= 16,
    "Metadata must contain at most 16 entries."
  );
export type MailCorrelationMetadata = z.infer<
  typeof mailCorrelationMetadataSchema
>;

const timestampSchema = z
  .union([z.iso.datetime(), z.date()])
  .transform((value) =>
    typeof value === "string" ? value : value.toISOString()
  )
  .pipe(z.iso.datetime());

export const deliveryStatusSchema = z.enum([
  "bounced",
  "complained",
  "delayed",
  "delivered",
  "queued",
  "rejected",
  "sent",
]);

export const deliveryEventSchema = z.object({
  diagnosticCode: z.string().nullable(),
  eventType: z.enum([
    ...deliveryStatusSchema.options,
    "opened",
    "unsubscribed",
  ]),
  occurredAt: timestampSchema,
  providerStatus: z.string().nullable(),
  reason: z.string().nullable(),
  recipient: z.string(),
});

export const messageDeliverySchema = z.object({
  deliveryTrackingAvailable: z.boolean().optional(),
  events: z.array(deliveryEventSchema),
  messageId: z.string(),
  metadata: mailCorrelationMetadataSchema.optional(),
  openTracking: z
    .object({
      firstLoadedAt: timestampSchema.nullable(),
      lastLoadedAt: timestampSchema.nullable(),
      reportedLoadCount: z.number().int().nonnegative(),
    })
    .nullable()
    .optional(),
  recipients: z.array(
    z.object({
      lastEventAt: timestampSchema,
      recipient: z.string(),
      status: deliveryStatusSchema,
    })
  ),
});

export const recipientSuppressionSchema = z.object({
  createdAt: timestampSchema,
  reason: z.enum(["bounce", "complaint", "manual", "unsubscribe"]),
  recipient: z.string(),
  sourceProviderMessageId: z.string().nullable(),
});

export const recipientSuppressionListSchema = z.object({
  data: z.array(recipientSuppressionSchema),
  nextCursor: z.string().optional(),
});

export const recipientSuppressionQuerySchema = z.object({
  cursor: z.base64url().max(1024).optional(),
  limit: z.number().int().min(1).max(500).optional(),
  recipient: z.string().trim().pipe(z.email().max(320)).optional(),
});

export type DeliveryStatus = z.infer<typeof deliveryStatusSchema>;
export type DeliveryEvent = z.infer<typeof deliveryEventSchema>;
export type MessageDelivery = z.infer<typeof messageDeliverySchema>;
export type RecipientSuppression = z.infer<typeof recipientSuppressionSchema>;
