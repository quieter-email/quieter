import { getMailApiRoute, MCP_API_PATH } from "./public-api";

type WorkerBinding = { fetch: (request: Request) => Promise<Response> };

export type PublicApiBindings = {
  MailApi?: WorkerBinding;
  Mcp?: WorkerBinding;
};

export const fetchPublicApi = async (
  request: Request,
  bindings: PublicApiBindings
): Promise<Response | null> => {
  const { pathname } = new URL(request.url);
  const isMcp = pathname.replace(/\/+$/u, "") === MCP_API_PATH;
  if (!isMcp && getMailApiRoute(pathname) === null) {
    return null;
  }
  const worker = isMcp ? bindings.Mcp : bindings.MailApi;
  if (worker === undefined) {
    return null;
  }

  const headers = new Headers(
    [...request.headers].filter(
      ([name]) =>
        !name.startsWith("cloudflare-workers-version-") &&
        !name.startsWith("cf-workers-version-")
    )
  );
  const response = await worker.fetch(
    new Request(request, { headers, redirect: "manual" })
  );
  const routed = new Response(response.body, response);
  routed.headers.set("x-quieter-public-api", isMcp ? "mcp" : "mail");
  return routed;
};
