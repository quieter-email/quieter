import { withRequestDatabaseClient } from "@quieter/database/client";
import { Resource } from "sst";
import { z } from "zod";

import {
  bearerTokenMatches,
  getBearerToken,
  parseEventJson,
  toJson,
} from "./function-url";
import type {
  LambdaFunctionUrlEvent,
  LambdaFunctionUrlResponse,
} from "./function-url";
import { deleteMailObjectUnlessTracked } from "./mail-object-retention";
import { configureMailProcessingSecrets } from "./mail-processing-secrets";
import {
  canonicalInboundObjectKey,
  getCanonicalRawMailBucket,
  getCanonicalRawMailProvider,
  putRawMailObject,
} from "./raw-mail-object";

const inboundPayloadSchema = z
  .object({
    mailFrom: z.string().trim().min(1).nullish(),
    messageIdHeader: z.string().trim().min(1).nullish(),
    providerMessageId: z.string().trim().min(1).nullish(),
    rawMime: z.string().min(1).optional(),
    rawMimeBase64: z.string().min(1).optional(),
    recipients: z.array(z.string().trim().min(3)).min(1),
    subject: z.string().trim().min(1).nullish(),
  })
  .refine(
    (input) =>
      (input.rawMime !== null &&
        input.rawMime !== undefined &&
        input.rawMime.length > 0) ||
      (input.rawMimeBase64 !== null &&
        input.rawMimeBase64 !== undefined &&
        input.rawMimeBase64.length > 0),
    {
      message: "Either rawMime or rawMimeBase64 is required.",
      path: ["rawMime"],
    }
  );

const getMailObjectKey = (receivedAt: Date) =>
  `mail/inbound/${String(receivedAt.getUTCFullYear())}/${String(
    receivedAt.getUTCMonth() + 1
  ).padStart(
    2,
    "0"
  )}/${String(receivedAt.getUTCDate()).padStart(2, "0")}/${crypto.randomUUID()}.eml`;

export const handler = async (
  event: LambdaFunctionUrlEvent
): Promise<LambdaFunctionUrlResponse> => {
  configureMailProcessingSecrets();
  const { flushAwsErrors, reportAwsError } = await import("./sentry");
  try {
    const receivedAt = new Date();
    const method = event.requestContext?.http?.method?.toUpperCase();

    if (method !== "POST") {
      return toJson(
        {
          error: "Method not allowed",
        },
        405
      );
    }

    const bearerToken = getBearerToken(event.headers);

    if (!bearerTokenMatches(bearerToken, Resource.MailIngestToken.value)) {
      return toJson(
        {
          error: "Unauthorized",
        },
        401
      );
    }

    const parsed = inboundPayloadSchema.safeParse(parseEventJson(event));

    if (!parsed.success) {
      return toJson(
        {
          error: "Invalid inbound payload",
          issues: parsed.error.issues,
        },
        400
      );
    }

    const providerMessageId =
      parsed.data.providerMessageId?.trim() ??
      parsed.data.messageIdHeader?.trim() ??
      crypto.randomUUID();
    const rawMimeBase64 = parsed.data.rawMimeBase64 ?? "";
    const rawMessage =
      rawMimeBase64 === ""
        ? Buffer.from(parsed.data.rawMime ?? "", "utf-8")
        : Buffer.from(rawMimeBase64, "base64");
    const rawObjectProvider = getCanonicalRawMailProvider();
    const rawObjectBucket = getCanonicalRawMailBucket(Resource.MailBucket.name);

    const s3Key = canonicalInboundObjectKey(
      rawObjectProvider,
      getMailObjectKey(receivedAt)
    );
    const canonical = {
      bucket: rawObjectBucket,
      key: s3Key,
      provider: rawObjectProvider,
    };
    const recipients = [
      ...new Set(
        parsed.data.recipients
          .map((recipient) => recipient.trim().toLowerCase())
          .filter(Boolean)
      ),
    ];
    return await withRequestDatabaseClient(async () => {
      await putRawMailObject(canonical, {
        Body: rawMessage,
        ContentLength: rawMessage.byteLength,
        ContentType: "message/rfc822",
      });
      let mailboxIds: string[];
      try {
        const { recordInboundManagedMessage } =
          await import("@quieter/orpc/managed-mail/ingestion");
        mailboxIds = await recordInboundManagedMessage({
          providerMessageId,
          rawMessage,
          rawObjectBucket,
          rawObjectKey: s3Key,
          rawObjectProvider,
          rawSizeBytes: rawMessage.byteLength,
          receivedAt,
          recipients,
          s3Bucket:
            rawObjectProvider === "s3" ? Resource.MailBucket.name : undefined,
          s3Key: rawObjectProvider === "s3" ? s3Key : undefined,
        });
        const { recordInboundOrganizationMailUsage } =
          await import("@quieter/billing/organization-mail-usage");
        await recordInboundOrganizationMailUsage({
          hasVerifiedReceiptTime: true,
          mailboxIds,
          messageSizeBytes: rawMessage.byteLength,
          providerMessageId,
          receivedAt,
        });
      } catch (error) {
        try {
          await deleteMailObjectUnlessTracked(canonical);
        } catch (cleanupError) {
          reportAwsError(error, "MailIngress");
          throw cleanupError;
        }
        throw error;
      }
      const stored = await deleteMailObjectUnlessTracked(canonical);

      return toJson(
        {
          mailboxIds,
          providerMessageId,
          rawObjectBucket,
          rawObjectKey: s3Key,
          rawObjectProvider,
          recipients,
          stored,
        },
        201
      );
    });
  } catch (error) {
    reportAwsError(error, "MailIngress");

    return toJson(
      {
        error: "Could not ingest the mail message.",
      },
      500
    );
  } finally {
    await flushAwsErrors();
  }
};
