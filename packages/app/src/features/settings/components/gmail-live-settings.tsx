"use client";

import { GmailLiveSwitchDialog } from "@quieter/app/features/gmail-live/gmail-live-switch-dialog";
import {
  getGmailLiveSwitchTarget,
  useGmailLive,
  useGmailLiveTime,
} from "@quieter/app/features/gmail-live/use-gmail-live";
import type { MovableGmailLive } from "@quieter/app/features/gmail-live/use-gmail-live";
import { MailLayoutRegion } from "@quieter/app/features/motion/mail-layout-region";
import {
  SettingsCard,
  SettingsInsetFieldRow,
  SettingsRowText,
  SettingsSection,
} from "@quieter/app/features/settings/components/settings-layout";
import { Button } from "@quieter/ui/button";
import { AnimatePresence, domAnimation, LazyMotion } from "motion/react";
import { useState } from "react";
import type { ReactNode } from "react";

const MovableDescription = ({ status }: { status: MovableGmailLive }) => {
  const formatTime = useGmailLiveTime();
  const { finishingBy, here, holder } = status;
  const time = finishingBy !== null && (
    <time className="tabular-nums" dateTime={finishingBy}>
      {formatTime(finishingBy)}
    </time>
  );
  if (holder === here) {
    return time === false ? (
      <>New mail is labeled and automations run in {here}.</>
    ) : (
      <>
        {here === "production" ? "Staging" : "Production"} is finishing current
        work. Live updates start here by {time}.
      </>
    );
  }
  return (
    <>
      You can still read, search, and send mail here. New mail and automations
      run in {holder}.
      <LazyMotion features={domAnimation}>
        <AnimatePresence initial={false}>
          {time !== false && (
            <MailLayoutRegion key="handoff">
              Handoff finishes by {time}.
            </MailLayoutRegion>
          )}
        </AnimatePresence>
      </LazyMotion>
    </>
  );
};

export const GmailLiveSettings = ({
  emailAddress,
  mailboxId,
}: {
  emailAddress: string;
  mailboxId: string;
}) => {
  const { failed, refetch, status, switcher } = useGmailLive(
    mailboxId,
    "mailbox-settings"
  );
  const [retrying, setRetrying] = useState(false);
  if (status === null && !failed) {
    return null;
  }

  const retry = async () => {
    setRetrying(true);
    await refetch();
    setRetrying(false);
  };

  let title = "Live updates unavailable";
  let description: ReactNode =
    "Could not check live updates. You can still read and send mail here.";
  let action: ReactNode = (
    <Button
      onClick={() => {
        void retry();
      }}
      pending={retrying}
      size="sm"
      variant="secondary"
    >
      Retry
    </Button>
  );
  if (!failed && status?.kind === "production-only") {
    title = "Active in production";
    description =
      "Live updates stay in production for this account. You can still read and send mail here.";
    action = null;
  } else if (!failed && status?.kind === "movable") {
    const { finishingBy, here, holder } = status;
    const target = getGmailLiveSwitchTarget(status);
    title =
      holder === here && finishingBy !== null
        ? `Starting in ${here}`
        : `Active in ${holder}`;
    description = <MovableDescription status={status} />;
    action = target !== null && (
      <Button
        disabled={switcher.isPending}
        onClick={() => {
          switcher.start(here, target);
        }}
        size="sm"
        variant="secondary"
      >
        Switch to {target}
      </Button>
    );
  }

  return (
    <SettingsSection anchor="live-updates" title="Live updates">
      <SettingsCard>
        <SettingsInsetFieldRow>
          <SettingsRowText title={<output>{title}</output>}>
            {description}
          </SettingsRowText>
          {action}
        </SettingsInsetFieldRow>
      </SettingsCard>
      <GmailLiveSwitchDialog emailAddress={emailAddress} switcher={switcher} />
    </SettingsSection>
  );
};
