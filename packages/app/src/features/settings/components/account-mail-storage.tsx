"use client";

import {
  SettingsCard,
  SettingsInsetRow,
  SettingsInsetRows,
  SettingsRowText,
  SettingsSection,
} from "@quieter/app/features/settings/components/settings-layout";
import type { UserBillingOverview } from "@quieter/app/features/settings/domain/billing";
import { PLAN_LIMITS } from "@quieter/billing/plans";
import {
  Progress,
  ProgressIndicator,
  ProgressTrack,
} from "@quieter/ui/progress";

const formatStorage = (bytes: number) => {
  const inGigabytes = bytes >= 1_000_000_000;
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 1,
    style: "unit",
    unit: inGigabytes ? "gigabyte" : "megabyte",
  }).format(bytes / (inGigabytes ? 1_000_000_000 : 1_000_000));
};

export const AccountMailStorage = ({
  mailStorage: { isStopped, limitBytes, usedBytes },
}: {
  mailStorage: NonNullable<UserBillingOverview["account"]["mailStorage"]>;
}) => {
  const usage = `${formatStorage(usedBytes)} of ${formatStorage(limitBytes)}`;
  const advice =
    limitBytes < PLAN_LIMITS.pro.hostedStorageBytes
      ? "delete mail permanently from Trash or Spam, or upgrade your plan"
      : "delete mail permanently from Trash or Spam";
  return (
    <SettingsSection
      title="Mail storage"
      description="Emails and attachments in the mailboxes quieter hosts for your teams. Connected Gmail accounts don't count."
    >
      <SettingsCard>
        <SettingsInsetRows>
          {isStopped ? (
            <SettingsInsetRow>
              <SettingsRowText title="New mail is stopped">
                {`Senders get an error. To receive mail again, ${advice}.`}
              </SettingsRowText>
            </SettingsInsetRow>
          ) : (
            usedBytes > limitBytes && (
              <SettingsInsetRow>
                <SettingsRowText title="Storage is full">
                  {`You can’t add mailboxes or drafts with large attachments. To add more, ${advice}. New mail still arrives, but stops if you go far over the limit.`}
                </SettingsRowText>
              </SettingsInsetRow>
            )
          )}
          <SettingsInsetRow>
            <div className="w-full space-y-3">
              <div className="flex items-center justify-between gap-4">
                <SettingsRowText title="Storage used">
                  Shared across every team you pay for. Mail in Trash and Spam
                  counts until it is deleted.
                </SettingsRowText>
                <span className="shrink-0 font-mono text-body font-medium text-fg">
                  {usage}
                </span>
              </div>
              <Progress
                aria-label="Mail storage used"
                aria-valuetext={usage}
                max={limitBytes}
                value={Math.min(usedBytes, limitBytes)}
              >
                <ProgressTrack>
                  <ProgressIndicator />
                </ProgressTrack>
              </Progress>
            </div>
          </SettingsInsetRow>
        </SettingsInsetRows>
      </SettingsCard>
    </SettingsSection>
  );
};
