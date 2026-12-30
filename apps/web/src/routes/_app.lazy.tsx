import { AppProviders } from "@quieter/app/components/app-providers";
import { SettingsDialogHost } from "@quieter/app/features/settings/components/settings-dialog-host";
import { extractRouteSessionUser } from "@quieter/app/session-user";
import {
  createLazyFileRoute,
  Outlet,
  useMatches,
} from "@tanstack/react-router";

import { OperationsNavigation } from "#/features/operations/operations-navigation";

export const Route = createLazyFileRoute("/_app")({
  component: AppLayout,
});

const renderOperationsNavigation = () => <OperationsNavigation />;

function AppLayout() {
  const initialUser = useMatches({
    select: extractRouteSessionUser,
  });

  return (
    <AppProviders initialUser={initialUser}>
      <Outlet />
      <SettingsDialogHost
        renderInternalNavigation={renderOperationsNavigation}
        user={initialUser}
      />
    </AppProviders>
  );
}
