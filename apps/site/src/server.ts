import { clientEnv } from "@quieter/app/env";
import {
  prefersMarkdown,
  withDocumentSecurityHeaders,
} from "@quieter/env/http";
import { prepareReportedEvent } from "@quieter/observability";
import * as Sentry from "@sentry/cloudflare";
import handler from "@tanstack/react-start/server-entry";

import { publicMarkdownByPath } from "./markdown";

const site = {
  async fetch(request: Request) {
    const pathname = new URL(request.url).pathname.replace(/\/+$/u, "");
    const markdown = publicMarkdownByPath.get(pathname);
    const negotiatesMarkdown =
      markdown !== undefined &&
      (request.method === "GET" || request.method === "HEAD");
    const response =
      negotiatesMarkdown && prefersMarkdown(request)
        ? new Response(request.method === "HEAD" ? null : markdown, {
            headers: {
              "cache-control": "public, max-age=300",
              "content-type": "text/markdown; charset=utf-8",
            },
          })
        : await handler.fetch(request);
    const secured = withDocumentSecurityHeaders(response);
    if (negotiatesMarkdown) {
      secured.headers.append("vary", "Accept");
    }
    return secured;
  },
};

export default Sentry.withSentry(
  () => ({
    beforeSend: (event, hint) =>
      prepareReportedEvent(event, hint.originalException),
    dsn: clientEnv.VITE_SENTRY_DSN,
    enableDedupe: false,
    enabled: !import.meta.env.DEV && !!clientEnv.VITE_SENTRY_DSN,
    environment: import.meta.env.MODE,
    initialScope: { tags: { runtime: "site-server" } },
    tracesSampleRate: 0,
  }),
  site
);
