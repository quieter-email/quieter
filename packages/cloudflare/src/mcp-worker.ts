import { serverEnv } from "@quieter/env/server";
import {
  API_VERSION_HEADER,
  getAgentApiRoute,
  stampApiCompatibility,
} from "@quieter/mail/public-api";

import { handleQuieterMcpRequest } from "./mcp/quieter-mcp.server";
import { withCors } from "./mcp/transactional-mail-mcp.server";
import { handleAgentInboxRequest } from "./public-http/agent-inbox-request";
import {
  withPublicWorkerReporting,
  withPublicWorkerRequest,
} from "./public-http/runtime";

const allowedMethods = new Set(["DELETE", "GET", "HEAD", "OPTIONS", "POST"]);

export default withPublicWorkerReporting({
  async fetch(request, _env, ctx) {
    const route = getAgentApiRoute(new URL(request.url).pathname);
    if (route === null || serverEnv.QUIETER_SELF_HOSTED === true) {
      return new Response(null, { status: 404 });
    }

    const response = await withPublicWorkerRequest(request, ctx, async () => {
      if (route.kind === "agent-inbox") {
        if (request.method !== "POST") {
          return Response.json(
            { code: "method_not_allowed", error: "Method not allowed." },
            { headers: { allow: "POST" }, status: 405 }
          );
        }
        return await handleAgentInboxRequest(request, route.action);
      }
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
    if (route.kind === "agent-inbox") {
      const stamped = stampApiCompatibility(response);
      stamped.headers.set("cache-control", "private, no-store");
      return request.method === "HEAD" ? new Response(null, stamped) : stamped;
    }
    response.headers.set("cache-control", "private, no-store");
    return request.headers.has(API_VERSION_HEADER)
      ? withCors(stampApiCompatibility(response))
      : response;
  },
} satisfies ExportedHandler<Env>);
