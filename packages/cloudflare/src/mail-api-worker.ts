import { withDocumentSecurityHeaders } from "@quieter/env/http";
import { serverEnv } from "@quieter/env/server";
import {
  getMailApiRoute,
  stampApiCompatibility,
} from "@quieter/mail/public-api";
import type { MailApiRoute } from "@quieter/mail/public-api";

import { handleDeliveryRequest } from "./mail-api/delivery";
import { handleMailOpenMarker } from "./mail-api/open-marker";
import { openApiDocument, transactionalApiDocument } from "./mail-api/openapi";
import { handleSendRequest } from "./mail-api/send";
import {
  withPublicWorkerReporting,
  withPublicWorkerRequest,
} from "./public-http/runtime";

const handleMailApiRequest = async (
  request: Request,
  route: MailApiRoute
): Promise<Response> => {
  const isRead = request.method === "GET" || request.method === "HEAD";
  if (route.kind === "send" ? request.method !== "POST" : !isRead) {
    return Response.json(
      { code: "method_not_allowed", error: "Method not allowed." },
      {
        headers: { allow: route.kind === "send" ? "POST" : "GET, HEAD" },
        status: 405,
      }
    );
  }

  switch (route.kind) {
    case "send": {
      return await handleSendRequest(request);
    }
    case "message":
    case "send-status":
    case "suppressions": {
      return await handleDeliveryRequest(request, route);
    }
    case "open-marker": {
      return await handleMailOpenMarker(route.token, request.method === "HEAD");
    }
    case "openapi": {
      return Response.json(
        serverEnv.QUIETER_SELF_HOSTED === true
          ? transactionalApiDocument
          : openApiDocument,
        {
          headers:
            route.cache === "public"
              ? {
                  "cache-control": "public, max-age=3600",
                  vary: "Accept-Encoding",
                }
              : { "cache-control": "no-store" },
        }
      );
    }
    default: {
      const exhaustive: never = route;
      return exhaustive;
    }
  }
};

export default withPublicWorkerReporting({
  async fetch(request, _env, ctx) {
    const route = getMailApiRoute(new URL(request.url).pathname);
    if (route === null) {
      return withDocumentSecurityHeaders(
        Response.json(
          { code: "not_found", error: "Not found." },
          { status: 404 }
        )
      );
    }

    // The discovery document remains available without database setup.
    let response =
      route.kind === "openapi" && route.cache === "public"
        ? withDocumentSecurityHeaders(
            await handleMailApiRequest(request, route)
          )
        : await withPublicWorkerRequest(
            request,
            ctx,
            async () => await handleMailApiRequest(request, route)
          );
    if (route.kind !== "openapi" && route.kind !== "open-marker") {
      response = stampApiCompatibility(response);
      response.headers.set("cache-control", "private, no-store");
    }
    return request.method === "HEAD" && response.body !== null
      ? new Response(null, response)
      : response;
  },
} satisfies ExportedHandler<Env>);
