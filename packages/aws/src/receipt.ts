import {
  GetObjectCommand,
  HeadObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { withRequestDatabaseClient } from "@quieter/database/client";
import { serverEnv } from "@quieter/env/server";
import { reportError } from "@quieter/observability";
import { Resource } from "sst";
import { z } from "zod";

import { deleteMailObjectUnlessTracked } from "./mail-object-retention";
import { configureMailProcessingSecrets } from "./mail-processing-secrets";
import {
  getCanonicalRawMailBucket,
  getCanonicalRawMailProvider,
  putRawMailObject,
} from "./raw-mail-object";

type SnsRecord = {
  Sns?: {
    Message?: string;
  };
};

type SqsRecord = { body: string; messageId: string };
type ReceiptEvent = { Records?: (SnsRecord | SqsRecord)[] };

const receiptNotification = z.object({
  mail: z.object({
    destination: z.array(z.string()).optional(),
    messageId: z.string().trim().min(1),
    source: z.string().nullish(),
    timestamp: z.string().optional(),
  }),
  receipt: z.object({
    action: z.object({
      bucketName: z.string().trim().min(1).optional(),
      objectKey: z
        .string()
        .trim()
        .regex(/^(?:mail\/inbound\/|ses\/landing\/)\S+$/u),
      type: z.literal("S3"),
    }),
    dmarcVerdict: z.object({ status: z.string() }).optional(),
    recipients: z.array(z.string()).optional(),
    spamVerdict: z.object({ status: z.string() }).optional(),
    spfVerdict: z.object({ status: z.string() }).optional(),
    timestamp: z.string().optional(),
    virusVerdict: z.object({ status: z.string() }).optional(),
  }),
});

/** Returned mail has no sender, so it is never returned again. */
const canReturnMail = ({
  mail,
  receipt,
}: z.infer<typeof receiptNotification>) =>
  mail.source?.includes("@") === true &&
  receipt.spfVerdict?.status === "PASS" &&
  receipt.spamVerdict?.status !== "FAIL" &&
  receipt.virusVerdict?.status !== "FAIL";

let s3Client: S3Client | null = null;

const getS3Client = () => {
  s3Client ??= new S3Client({
    region: serverEnv.AWS_REGION ?? serverEnv.AWS_DEFAULT_REGION,
  });

  return s3Client;
};

const processReceiptRecord = async (message: string | undefined) => {
  const notification = receiptNotification.parse(JSON.parse(message ?? "null"));
  const { action } = notification.receipt;
  if (
    action.bucketName !== undefined &&
    action.bucketName !== Resource.MailBucket.name
  ) {
    throw new Error(
      "The inbound receipt references a different landing bucket."
    );
  }
  const providerMessageId = notification.mail.messageId;
  const s3Key = action.objectKey;
  const receiptRecipients = notification.receipt.recipients ?? [];
  const destinations =
    receiptRecipients.length > 0
      ? receiptRecipients
      : (notification.mail.destination ?? []);
  const recipients = [
    ...new Set(
      destinations.map((value) => value.trim().toLowerCase()).filter(Boolean)
    ),
  ];
  const receivedAt = new Date(
    notification.receipt.timestamp || notification.mail.timestamp || ""
  );
  if (recipients.length === 0 || !Number.isFinite(receivedAt.getTime())) {
    throw new Error(
      "The inbound receipt is missing recipients or a valid timestamp."
    );
  }
  const {
    checkInboundManagedTargets,
    countUndeliveredInboundMail,
    recordInboundManagedMessage,
  } = await import("@quieter/orpc/managed-mail/ingestion");
  const { hasTarget, stopped } = await checkInboundManagedTargets(
    recipients,
    receivedAt
  );
  if (stopped.length > 0 && canReturnMail(notification)) {
    const { returnStoppedMail } =
      await import("@quieter/orpc/managed-mail/stopped-mail");
    await returnStoppedMail({
      providerMessageId,
      receivedAt,
      recipients: stopped,
    });
  }
  // Storing a copy costs money. Mail that nobody receives stays where it landed.
  if (!hasTarget) {
    const { ContentLength } = await getS3Client().send(
      new HeadObjectCommand({ Bucket: Resource.MailBucket.name, Key: s3Key })
    );
    await countUndeliveredInboundMail(recipients, ContentLength ?? 0);
    return;
  }
  const object = await getS3Client().send(
    new GetObjectCommand({
      Bucket: Resource.MailBucket.name,
      Key: s3Key,
    })
  );
  if (object.Body === undefined) {
    throw new Error("The stored inbound message body is missing.");
  }
  const rawMessage = Buffer.from(await object.Body.transformToByteArray());
  const messageSizeBytes = rawMessage.byteLength;
  const rawObjectProvider = getCanonicalRawMailProvider();
  const rawObjectBucket = getCanonicalRawMailBucket(Resource.MailBucket.name);
  const rawObjectKey = `mail/canonical/inbound/${crypto.randomUUID()}.eml`;
  const canonical = {
    bucket: rawObjectBucket,
    key: rawObjectKey,
    provider: rawObjectProvider,
  };

  await putRawMailObject(canonical, {
    Body: rawMessage,
    ContentLength: messageSizeBytes,
    ContentType: "message/rfc822",
  });

  let mailboxIds: string[];
  try {
    const acceptedReceipt = {
      acceptedReceipt: true as const,
      dmarcPassed: notification.receipt.dmarcVerdict?.status === "PASS",
      providerMessageId,
      rawMessage,
      rawObjectBucket,
      rawObjectKey,
      rawObjectProvider,
      rawSizeBytes: messageSizeBytes,
      receivedAt,
      recipients,
      s3Bucket:
        rawObjectProvider === "s3" ? Resource.MailBucket.name : undefined,
      s3Key: rawObjectProvider === "s3" ? rawObjectKey : undefined,
    };
    mailboxIds = await recordInboundManagedMessage(acceptedReceipt);
  } catch (error) {
    try {
      await deleteMailObjectUnlessTracked(canonical);
    } catch (cleanupError) {
      reportError(error, { handler: "MailReceiptProcessor" });
      throw cleanupError;
    }
    throw error;
  }

  const { recordInboundOrganizationMailUsage } =
    await import("@quieter/billing/organization-mail-usage");
  await recordInboundOrganizationMailUsage({
    hasVerifiedReceiptTime: true,
    mailboxIds,
    messageSizeBytes,
    providerMessageId,
    receivedAt,
  });

  await deleteMailObjectUnlessTracked(canonical);
};

const receiptQueueMessage = (record: SqsRecord) => {
  // The SNS dead-letter destination can wrap the original payload during transport failure.
  const body: unknown = JSON.parse(record.body);
  if (
    typeof body === "object" &&
    body !== null &&
    "Message" in body &&
    typeof body.Message === "string"
  ) {
    return body.Message;
  }
  return record.body;
};

export const handler = async (event: ReceiptEvent) => {
  configureMailProcessingSecrets();
  const { reportAwsError, withSentry } = await import("./sentry");
  return await withSentry("MailReceiptProcessor", async () => {
    const batchItemFailures: { itemIdentifier: string }[] = [];
    for (const record of event.Records ?? []) {
      try {
        await withRequestDatabaseClient(async () => {
          await processReceiptRecord(
            "body" in record ? receiptQueueMessage(record) : record.Sns?.Message
          );
        });
      } catch (error) {
        if (!("body" in record)) {
          throw error;
        }
        reportAwsError(error, "MailReceiptProcessorRecord");
        batchItemFailures.push({ itemIdentifier: record.messageId });
      }
    }
    return { batchItemFailures };
  })();
};
