import { settingsRouteApi } from "@quieter/app/lib/route-apis";
import { useLocation } from "@tanstack/react-router";

export const useTeamSettingsOrigin = () => {
  const from = settingsRouteApi.useSearch({
    select: (search) => search.from,
    shouldThrow: false,
  });
  const current = useLocation({ select: (location) => location.href });
  return from ?? current;
};
