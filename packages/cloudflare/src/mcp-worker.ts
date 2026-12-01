import {
  API_VERSION_HEADER,
  MCP_API_PATH,
  stampApiCompatibility,
} from "@quieter/mail/public-api";

import { handleQuieterMcpRequest } from "./mcp/quieter-mcp.server";
import { withCors } from "./mcp/transactional-mail-mcp.server";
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

    const response = await withPublicWorkerRequest(request, ctx, async () => {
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
    return request.headers.has(API_VERSION_HEADER)
      ? withCors(stampApiCompatibility(response))
      : response;
  },
} satisfies ExportedHandler<Env>);
