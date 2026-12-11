import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/internal/imap")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleManagedImapRequest } =
          await import("@quieter/orpc/managed-mail/imap");
        return await handleManagedImapRequest(request);
      },
    },
  },
});
