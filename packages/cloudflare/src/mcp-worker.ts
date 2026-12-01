import { MCP_API_PATH } from "@quieter/mail/public-api";

import { handleQuieterMcpRequest } from "./mcp/quieter-mcp.server";
import {
  withPublicWorkerReporting,
  withPublicWorkerRequest,
} from "./public-http/runtime";

const allowedMethods = new Set(["DELETE", "GET", "HEAD", "OPTIONS", "POST"]);

export default withPublicWorkerReporting({
  async fetch(request, _env, ctx) {
    const { pathname } = new URL(request.url);
    if (pathname.replace(/\/+$/u, "") !== MCP_API_PATH) {
      return new Response(null, { status: 404 });
    }

    return await withPublicWorkerRequest(request, ctx, async () => {
      if (!allowedMethods.has(request.method)) {
        return new Response(null, {
          headers: { allow: [...allowedMethods].join(", ") },
          status: 405,
        });
      }

      return await handleQuieterMcpRequest(request, (task) => {
        ctx.waitUntil(task);
      });
    });
  },
} satisfies ExportedHandler<Env>);
