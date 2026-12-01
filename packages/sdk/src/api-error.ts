export class QuieterApiError extends Error {
  readonly code?: string;
  readonly headers: Headers;
  readonly idempotencyKey?: string;
  readonly issues?: unknown;
  readonly recipient?: string;
  readonly response?: unknown;
  readonly status: number;

  constructor(input: {
    code?: string;
    headers?: Headers;
    idempotencyKey?: string;
    issues?: unknown;
    message: string;
    recipient?: string;
    response?: unknown;
    status: number;
  }) {
    super(input.message);
    this.name = "QuieterApiError";
    this.code = input.code;
    this.headers = new Headers(input.headers);
    this.idempotencyKey = input.idempotencyKey;
    this.issues = input.issues;
    this.recipient = input.recipient;
    this.response = input.response;
    this.status = input.status;
  }

  get retryAfterSeconds(): number | undefined {
    const value = this.headers.get("retry-after");
    if (value === null) {
      return undefined;
    }
    if (/^\d+$/u.test(value)) {
      return Number(value);
    }
    const retryAt = Date.parse(value);
    return Number.isNaN(retryAt)
      ? undefined
      : Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
  }
}
