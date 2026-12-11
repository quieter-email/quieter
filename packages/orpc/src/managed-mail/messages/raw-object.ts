import type { S3Client } from "@aws-sdk/client-s3";
import { ORPCError } from "@orpc/server";
import { serverEnv } from "@quieter/env/server";

import { assertLocalMailObject, getLocalMailStorage } from "../local-storage";

export type RawMailObjectProvider = "r2" | "s3";

export type RawMailObjectReference = {
  bucket: string;
  key: string;
  provider: RawMailObjectProvider;
};

type RawMailObjectRecord = {
  rawObjectBucket: string | null;
  rawObjectKey: string | null;
  rawObjectProvider: RawMailObjectProvider | null;
  s3Bucket: string | null;
  s3Key: string | null;
};

let r2Client: S3Client | null = null;
let s3Client: S3Client | null = null;

const getS3Client = async () => {
  const region = serverEnv.AWS_REGION ?? serverEnv.AWS_DEFAULT_REGION;
  if (!region) {
    throw new Error("AWS_REGION or AWS_DEFAULT_REGION is required.");
  }
  const { S3Client } = await import("@aws-sdk/client-s3");
  s3Client ??= new S3Client({ region });
  return s3Client;
};

const getR2Client = async () => {
  const endpoint =
    serverEnv.R2_ENDPOINT ??
    (serverEnv.R2_ACCOUNT_ID
      ? `https://${serverEnv.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
      : null);
  if (
    !endpoint ||
    !serverEnv.R2_ACCESS_KEY_ID ||
    !serverEnv.R2_SECRET_ACCESS_KEY ||
    !serverEnv.R2_BUCKET
  ) {
    throw new Error("R2 raw mail storage is not configured.");
  }

  const { S3Client } = await import("@aws-sdk/client-s3");
  r2Client ??= new S3Client({
    credentials: {
      accessKeyId: serverEnv.R2_ACCESS_KEY_ID,
      secretAccessKey: serverEnv.R2_SECRET_ACCESS_KEY,
    },
    endpoint,
    region: "auto",
  });
  return r2Client;
};

export const getRawMailObjectReference = (
  record: RawMailObjectRecord
): RawMailObjectReference | null => {
  if (
    record.rawObjectProvider &&
    record.rawObjectBucket &&
    record.rawObjectKey
  ) {
    return {
      bucket: record.rawObjectBucket,
      key: record.rawObjectKey,
      provider: record.rawObjectProvider,
    };
  }
  if (record.s3Bucket && record.s3Key) {
    return { bucket: record.s3Bucket, key: record.s3Key, provider: "s3" };
  }
  return null;
};

const getRawMailObjectClient = async (provider: RawMailObjectProvider) =>
  provider === "r2" ? await getR2Client() : await getS3Client();

export const readMailObjectPayload = async (
  object: RawMailObjectReference,
  { maxBytes, prefixBytes }: { maxBytes?: number; prefixBytes?: number } = {}
) => {
  const limit = maxBytes ?? prefixBytes;
  if (serverEnv.QUIETER_DEPLOYMENT_ENV === "local") {
    assertLocalMailObject(object);
    const stored = await getLocalMailStorage().get(
      object.key,
      prefixBytes === undefined
        ? undefined
        : { range: { length: prefixBytes, offset: 0 } }
    );
    if (stored === null) {
      throw new Error(
        "The local message fixture is missing. Run dev:fixtures again."
      );
    }
    if (
      maxBytes !== undefined &&
      stored.size !== undefined &&
      stored.size > maxBytes
    ) {
      throw new ORPCError("PAYLOAD_TOO_LARGE", {
        message: "Mail object exceeds the fetch limit.",
      });
    }
    const bytes = new Uint8Array(await stored.arrayBuffer());
    if (limit !== undefined && bytes.byteLength > limit) {
      throw new ORPCError("PAYLOAD_TOO_LARGE", {
        message: "Mail object exceeds the fetch limit.",
      });
    }
    return { bytes, totalBytes: stored.size };
  }
  const { GetObjectCommand } = await import("@aws-sdk/client-s3");
  const client = await getRawMailObjectClient(object.provider);
  const rangeEnd = prefixBytes === undefined ? maxBytes : prefixBytes - 1;
  const response = await client.send(
    new GetObjectCommand({
      Bucket: object.bucket,
      Key: object.key,
      Range: rangeEnd === undefined ? undefined : `bytes=0-${rangeEnd}`,
    }),
    rangeEnd === undefined
      ? undefined
      : { abortSignal: AbortSignal.timeout(15_000) }
  );
  if (response.Body === undefined) {
    throw new Error("The original message is unavailable.");
  }
  if (limit !== undefined && (response.ContentLength ?? 0) > limit) {
    await response.Body.transformToWebStream().cancel();
    throw new ORPCError("PAYLOAD_TOO_LARGE", {
      message: "Mail object exceeds the fetch limit.",
    });
  }
  const bytes = new Uint8Array(await response.Body.transformToByteArray());
  if (limit !== undefined && bytes.byteLength > limit) {
    throw new ORPCError("PAYLOAD_TOO_LARGE", {
      message: "Mail object exceeds the fetch limit.",
    });
  }
  const rangeTotal = /^bytes 0-\d+\/(?<size>\d+)$/u.exec(
    response.ContentRange ?? ""
  );
  const totalBytes =
    response.ContentRange === undefined
      ? bytes.byteLength
      : Number(rangeTotal?.groups?.size);
  return {
    bytes,
    totalBytes: Number.isSafeInteger(totalBytes) ? totalBytes : undefined,
  };
};

export const readMailObject = async (
  object: RawMailObjectReference,
  options?: { maxBytes?: number }
) => {
  const { bytes } = await readMailObjectPayload(object, options);
  return bytes;
};

export const readRawMailObject = async (
  record: RawMailObjectRecord,
  options?: { maxBytes?: number }
) => {
  const object = getRawMailObjectReference(record);
  if (object === null) {
    throw new Error("The original message is unavailable.");
  }
  return await readMailObject(object, options);
};

export const writeRawMailObject = async (
  object: RawMailObjectReference,
  raw: Uint8Array,
  contentType = "message/rfc822"
) => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV === "local") {
    assertLocalMailObject(object);
    await getLocalMailStorage().put(object.key, raw);
    return;
  }
  const client = await getRawMailObjectClient(object.provider);
  const { PutObjectCommand } = await import("@aws-sdk/client-s3");
  await client.send(
    new PutObjectCommand({
      Body: raw,
      Bucket: object.bucket,
      ContentType: contentType,
      Key: object.key,
    }),
    { abortSignal: AbortSignal.timeout(60_000) }
  );
};

export const deleteRawMailObject = async (object: RawMailObjectReference) => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV === "local") {
    assertLocalMailObject(object);
    await getLocalMailStorage().delete(object.key);
    return;
  }
  const { DeleteObjectCommand } = await import("@aws-sdk/client-s3");
  const client = await getRawMailObjectClient(object.provider);
  await client.send(
    new DeleteObjectCommand({ Bucket: object.bucket, Key: object.key })
  );
};
