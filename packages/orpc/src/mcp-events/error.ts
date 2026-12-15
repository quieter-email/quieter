export class McpEventError extends Error {
  readonly code: number;
  readonly data?: { reason: string };

  constructor(code: number, message: string, data?: { reason: string }) {
    super(message);
    this.name = "McpEventError";
    this.code = code;
    this.data = data;
  }
}
