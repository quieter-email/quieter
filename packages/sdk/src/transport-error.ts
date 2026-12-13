export class QuieterTransportError extends Error {
  readonly idempotencyKey: string;

  constructor(
    idempotencyKey: string,
    cause: unknown,
    operation: "transactional" | "inbox" = "transactional"
  ) {
    super(
      operation === "inbox"
        ? "Could not confirm the inbox operation. Retry with the same input and operation ID."
        : "Could not confirm the send response. Look up the send with its idempotency key.",
      { cause }
    );
    this.name = "QuieterTransportError";
    this.idempotencyKey = idempotencyKey;
  }
}
