import { ORPCError } from "@orpc/server";
import { reportError } from "@quieter/observability";

const reported = new WeakSet<object>();

export const reportMailFailure = (
  error: unknown,
  operation: string,
  status?: number
) => {
  if (error instanceof Error) {
    if (
      reported.has(error) ||
      (error.cause instanceof Error && reported.has(error.cause))
    ) {
      return;
    }
    reported.add(error);
  }
  reportError(new Error(operation), {
    operation,
    status: status ?? (error instanceof ORPCError ? error.status : undefined),
  });
};
