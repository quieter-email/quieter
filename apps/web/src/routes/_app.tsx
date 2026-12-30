import { workspaceSearchSchema } from "@quieter/app/route-search";
import { createFileRoute } from "@tanstack/react-router";
import { zodValidator } from "@tanstack/zod-adapter";

export const Route = createFileRoute("/_app")({
  validateSearch: zodValidator(workspaceSearchSchema),
});
