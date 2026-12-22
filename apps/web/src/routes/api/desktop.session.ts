import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/desktop/session")({
  server: {
    handlers: {
      GET: async ({ request }): Promise<Response> => {
        const { getSessionUser } = await import("@quieter/orpc/session");
        return Response.json(await getSessionUser(request.headers), {
          headers: { "cache-control": "no-store" },
        });
      },
    },
  },
});
