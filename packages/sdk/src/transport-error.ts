export class QuieterTransportError extends Error {
  readonly idempotencyKey: string;

  constructor(idempotencyKey: string, cause: unknown) {
    super(
      "Could not confirm the send response. Look up the send with its idempotency key.",
      { cause }
    );
    this.name = "QuieterTransportError";
    this.idempotencyKey = idempotencyKey;
  }
}
