"use client";

import { GmailLiveSwitchDialog } from "@quieter/app/features/gmail-live/gmail-live-switch-dialog";
import {
  getGmailLiveSwitchTarget,
  useGmailLive,
  useGmailLiveTime,
} from "@quieter/app/features/gmail-live/use-gmail-live";
import { MailLayoutRegion } from "@quieter/app/features/motion/mail-layout-region";
import { refreshIdleLists } from "@quieter/app/lib/mail/inbox-query/index";
import { Button } from "@quieter/ui/button";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, domAnimation, LazyMotion } from "motion/react";
import { useEffect } from "react";

const REFRESH_MS = 60_000;
const REFRESH_CHECK_MS = 10_000;
// Returning to the tab already refreshes the list through the live connection.
const FOCUS_REFRESH_MS = 5000;

export const GmailLiveNotice = ({
  emailAddress,
  mailboxId,
}: {
  emailAddress: string;
  mailboxId: string;
}) => {
  const queryClient = useQueryClient();
  const formatTime = useGmailLiveTime();
  const { failed, status, switcher } = useGmailLive(mailboxId, "inbox");
  const movable = status?.kind === "movable" ? status : null;
  const inactive =
    status?.kind === "production-only" ||
    (movable !== null && movable.holder !== movable.here);

  // No change events arrive here while another environment is live.
  useEffect((): (() => void) | undefined => {
    if (!inactive) {
      return undefined;
    }
    const refresh = (idleMs: number) => {
      if (document.visibilityState === "visible" && navigator.onLine) {
        void refreshIdleLists(queryClient, mailboxId, idleMs);
      }
    };
    const onFocus = () => {
      refresh(FOCUS_REFRESH_MS);
    };
    const timer = setInterval(() => {
      refresh(REFRESH_MS);
    }, REFRESH_CHECK_MS);
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [inactive, mailboxId, queryClient]);

  const target = movable === null ? null : getGmailLiveSwitchTarget(movable);
  return (
    <>
      <LazyMotion features={domAnimation}>
        <AnimatePresence initial={false}>
          {!failed &&
            (inactive ||
              (movable !== null && movable.finishingBy !== null)) && (
              <MailLayoutRegion className="group/notice" key="live-updates">
                <div className="group-not-first/notice:pt-2">
                  <div className="flex min-h-11 items-center justify-between gap-3 rounded-md bg-section px-3 py-2 text-body-sm surface-edge">
                    <output className="min-w-0">
                      {inactive || !movable?.finishingBy ? (
                        <>
                          Live updates are active in{" "}
                          {movable?.holder ?? "production"}.
                        </>
                      ) : (
                        <>
                          Starting live updates in {movable.here} by{" "}
                          <time
                            className="tabular-nums"
                            dateTime={movable.finishingBy}
                          >
                            {formatTime(movable.finishingBy)}
                          </time>
                          .
                        </>
                      )}
                    </output>
                    {inactive && movable !== null && target !== null && (
                      <Button
                        disabled={switcher.isPending}
                        onClick={() => {
                          switcher.start(movable.here, target);
                        }}
                        size="sm"
                        variant="secondary"
                      >
                        Switch here
                      </Button>
                    )}
                  </div>
                </div>
              </MailLayoutRegion>
            )}
        </AnimatePresence>
      </LazyMotion>
      <GmailLiveSwitchDialog emailAddress={emailAddress} switcher={switcher} />
    </>
  );
};
