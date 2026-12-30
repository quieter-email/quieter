import { mailFeatures } from "@quieter/app/env";
import {
  SettingsCard,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import { Button } from "@quieter/ui/button";
import { Link } from "@tanstack/react-router";

import { useTeamSettingsOrigin } from "./use-team-settings-origin";

export const BillingAccessNotice = ({
  organizationId,
}: {
  organizationId: string;
}) => {
  const from = useTeamSettingsOrigin();
  if (!mailFeatures.billing) {
    return (
      <SettingsCard>
        <div className={settingsSurfaceVariants({ variant: "body" })}>
          Sending and API access are paused. Ask a team owner to check access.
        </div>
      </SettingsCard>
    );
  }
  return (
    <SettingsCard>
      <div className={settingsSurfaceVariants({ variant: "body" })}>
        <p className={settingsSurfaceVariants({ variant: "title" })}>
          Sending and API access are paused
        </p>
        <p className={settingsSurfaceVariants({ variant: "value" })}>
          The team billing account needs an active plan. Your domains, keys, and
          existing mail are kept. Incoming mail continues for configured
          inboxes. You can remove domains and keys below.
        </p>
        <Button
          nativeButton={false}
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The render slot supplies an anchor.
          role="link"
          render={
            <Link
              to="/settings"
              search={{
                from,
                organizationId,
                organizationView: "billing",
                tab: "organization",
              }}
            />
          }
          size="sm"
          variant="subtle-link"
        >
          View usage & limits
        </Button>
      </div>
    </SettingsCard>
  );
};
