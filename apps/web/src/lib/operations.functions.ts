import { rpc } from "@quieter/app/lib/orpc";
import { createIsomorphicFn } from "@tanstack/react-start";
import {
  getRequestHeaders,
  setResponseHeader,
} from "@tanstack/react-start/server";

export const getOperationsAccess = createIsomorphicFn()
  .server(async () => {
    setResponseHeader("Cache-Control", "private, no-store");
    const session = await import("@quieter/orpc/session");
    return await session.getOperationsAccess(getRequestHeaders());
  })
  .client(async () => await rpc.session.operationsAccess());
