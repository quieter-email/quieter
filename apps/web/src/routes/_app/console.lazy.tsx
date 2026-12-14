import { ConsoleRouteComponent } from "@quieter/app/features/console/components/console-route-component";
import { createLazyFileRoute } from "@tanstack/react-router";

export const Route = createLazyFileRoute("/_app/console")({
  component: ConsoleRouteComponent,
});
