import { getPreviewApiDenial } from "@quieter/auth/site-password";
import { withDocumentSecurityHeaders } from "@quieter/env/http";
import { getMailApiRoute } from "@quieter/mail/public-api";
import type { MailApiRoute } from "@quieter/mail/public-api";

import { handleDeliveryRequest } from "./mail-api/delivery";
import { handleMailOpenMarker } from "./mail-api/open-marker";
import { openApiDocument } from "./mail-api/openapi";
import { handleSendRequest } from "./mail-api/send";
import {
  withPublicWorkerReporting,
  withPublicWorkerRequest,
} from "./public-http/runtime";

const handleMailApiRequest = async (
  request: Request,
  route: MailApiRoute
): Promise<Response> => {
  if (route.kind === "message" || route.kind === "suppressions") {
    const denied = await getPreviewApiDenial(request);
    if (denied !== null) {
      return denied;
    }
  }

  const isRead = request.method === "GET" || request.method === "HEAD";
  if (route.kind === "send" ? request.method !== "POST" : !isRead) {
    return Response.json(
      { error: "Method not allowed." },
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
    case "suppressions": {
      return await handleDeliveryRequest(request, route);
    }
    case "open-marker": {
      return await handleMailOpenMarker(route.token);
    }
    case "openapi": {
      return Response.json(openApiDocument, {
        headers:
          route.cache === "public"
            ? {
                "cache-control": "public, max-age=3600",
                vary: "Accept-Encoding",
              }
            : { "cache-control": "no-store" },
      });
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
        Response.json({ error: "Not found." }, { status: 404 })
      );
    }

    // The discovery document remains available without database setup.
    const response =
      route.kind === "openapi" && route.cache === "public"
        ? withDocumentSecurityHeaders(
            await handleMailApiRequest(request, route)
          )
        : await withPublicWorkerRequest(
            request,
            ctx,
            async () => await handleMailApiRequest(request, route)
          );
    return request.method === "HEAD" && response.body !== null
      ? new Response(null, response)
      : response;
  },
} satisfies ExportedHandler<Env>);
