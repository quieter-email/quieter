export const PUBLIC_FORM_BODY_LIMIT_BYTES = 16_384;

export class FormDataRequestTooLargeError extends Error {
  constructor() {
    super("Request body too large.");
    this.name = "FormDataRequestTooLargeError";
  }
}

export const readLimitedFormData = async (
  request: Request,
  maxBytes: number
): Promise<FormData> => {
  const declaredLength = request.headers.get("content-length");
  if (
    declaredLength !== null &&
    /^\d+$/u.test(declaredLength) &&
    Number(declaredLength) > maxBytes
  ) {
    try {
      await request.body?.cancel();
    } catch {
      // A transport cancellation failure must not replace the rejection.
    }
    throw new FormDataRequestTooLargeError();
  }

  if (request.body === null) {
    return await request.formData();
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const read = await reader.read();
      if (read.done) {
        break;
      }
      totalBytes += read.value.byteLength;
      if (totalBytes > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // A transport cancellation failure must not replace the rejection.
        }
        throw new FormDataRequestTooLargeError();
      }
      chunks.push(read.value);
    }
  } finally {
    reader.releaseLock();
  }

  const body = new ArrayBuffer(totalBytes);
  const bytes = new Uint8Array(body);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const contentType = request.headers.get("content-type");
  return await new Response(body, {
    headers: contentType === null ? undefined : { "content-type": contentType },
  }).formData();
};
