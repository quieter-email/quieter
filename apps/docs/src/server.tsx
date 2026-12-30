import { clientEnv } from "@quieter/app/env";
import { withDocumentSecurityHeaders } from "@quieter/env/http";
import { DOCS_ORIGIN } from "@quieter/env/public";
import { prepareReportedEvent } from "@quieter/observability";
import { ColorModeScript } from "@quieter/ui/color-mode";
import * as Sentry from "@sentry/cloudflare";
import { renderToStaticMarkup, renderToString } from "react-dom/server";

import { Documentation } from "./documentation";
import { vary, wantsMarkdown } from "./format";
import { findPage, pages } from "./pages";

type Bindings = { ASSETS: { fetch: (url: URL) => Promise<Response> } };

const docs = {
  async fetch(request: Request, env: Bindings) {
    const url = new URL(request.url);
    const page = findPage(url.pathname);
    const head = request.method === "HEAD";
    if (request.method !== "GET" && !head) {
      return new Response(null, {
        headers: { Allow: "GET, HEAD" },
        status: 405,
      });
    }
    if (url.pathname === "/llms.txt") {
      const links = pages.map(
        (item) => `- [${item.title}](${DOCS_ORIGIN}${item.markdownPath})`
      );
      return withDocumentSecurityHeaders(
        new Response(
          head
            ? null
            : [
                "# quieter docs",
                "",
                "> Send email, track delivery, and manage agent inboxes.",
                "",
                "## Guides and API reference",
                "",
                ...links,
                "",
              ].join("\n"),
          { headers: { "Content-Type": "text/plain; charset=utf-8" } }
        )
      );
    }
    if (!page) {
      return withDocumentSecurityHeaders(
        new Response(head ? null : `Page not found. Visit ${DOCS_ORIGIN}/`, {
          status: 404,
        })
      );
    }
    const markdown = /\.md\/*$/u.test(url.pathname) || wantsMarkdown(request);
    const headers = {
      "Cache-Control": "private, no-cache",
      "Content-Type": markdown
        ? "text/markdown; charset=utf-8"
        : "text/html; charset=utf-8",
      Link: `<${page.markdownPath}>; rel="alternate"; type="text/markdown"`,
      Vary: vary,
    };
    if (markdown || head) {
      return withDocumentSecurityHeaders(
        new Response(head ? null : page.markdown, { headers })
      );
    }

    const template = await env.ASSETS.fetch(new URL("/index.html", url));
    if (!template.ok) {
      Sentry.captureException(new Error("Documentation template unavailable"), {
        tags: { operation: "docs-template", statusCode: template.status },
      });
      return new Response("Documentation unavailable", { status: 503 });
    }
    const metadata = renderToStaticMarkup(
      <>
        <title>{`${page.title} | quieter docs`}</title>
        <meta name="description" content={page.description} />
        <link rel="canonical" href={`${DOCS_ORIGIN}${page.path}`} />
        <link rel="alternate" type="text/markdown" href={page.markdownPath} />
        <ColorModeScript />
      </>
    );
    const document = await template.text();
    const html = document
      .replace("<!--metadata-->", () => metadata)
      .replace("<!--documentation-->", () =>
        renderToString(<Documentation page={page} />)
      );
    return withDocumentSecurityHeaders(new Response(html, { headers }));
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
    initialScope: { tags: { runtime: "docs-server" } },
    tracesSampleRate: 0,
  }),
  docs
);
