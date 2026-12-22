import { rpc } from "@quieter/app/lib/orpc";
import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";

export const getSessionUser = createIsomorphicFn()
  .server(async () => {
    const session = await import("@quieter/orpc/session");
    return await session.getSessionUser(getRequestHeaders());
  })
  .client(async () => await rpc.session.user());
