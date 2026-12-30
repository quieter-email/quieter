"use client";

import { Delete02Icon } from "@hugeicons/core-free-icons";
import { appName } from "@quieter/app/env";
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
} from "@quieter/app/features/settings/components/settings-layout";
import { Button } from "@quieter/ui/button";
import {
  Dialog,
  DialogBody,
  DialogCloseButton,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@quieter/ui/dialog";
import { Icon } from "@quieter/ui/icon";
import { useState } from "react";

export const MailboxRemovalSettings = ({
  emailAddress,
  isPending,
  kind,
  onRemove,
}: {
  emailAddress: string;
  isPending: boolean;
  kind: "gmail" | "managed";
  onRemove: () => void;
}) => {
  const [open, setOpen] = useState(false);
  const isManaged = kind === "managed";

  return (
    <>
      <SettingsSection title={isManaged ? "Delete mailbox" : "Remove mailbox"}>
        <SettingsCard>
          <SettingsRow
            action={
              <Button
                disabled={isPending}
                onClick={() => {
                  setOpen(true);
                }}
                size="sm"
                type="button"
                variant="destructive"
              >
                <Icon aria-hidden icon={Delete02Icon} />
                {isManaged ? "Delete mailbox" : "Remove"}
              </Button>
            }
            title={
              isManaged ? "Permanently delete this mailbox" : "Disconnect Gmail"
            }
          >
            {isManaged
              ? "Delete this mailbox and its saved mail for everyone with access."
              : `Remove this account's mail and calendar access from ${appName}. Snoozed conversations will not return automatically after disconnection.`}
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <Dialog
        onOpenChange={(nextOpen) => {
          if (!isPending) {
            setOpen(nextOpen);
          }
        }}
        open={open}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {isManaged ? "Delete" : "Remove"} {emailAddress}?
            </DialogTitle>
            <DialogDescription>
              {isManaged
                ? "This permanently deletes the mailbox and cannot be undone."
                : "Snoozed conversations will not return automatically. Reconnecting later does not restore their return times."}
            </DialogDescription>
          </DialogHeader>
          <DialogBody spacing="3">
            {isManaged ? (
              <>
                <p className="text-body text-muted-fg">
                  Messages and drafts stored in this mailbox, its settings, and
                  everyone&apos;s access will be deleted. Your domain stays
                  connected.
                </p>
                <p className="text-body text-muted-fg">
                  Mail also saved in your team&apos;s API history stays there.
                </p>
              </>
            ) : (
              <>
                <p className="text-body text-muted-fg">
                  {appName} will remove its saved credentials, mailbox data, and
                  calendar access. Your messages and events stay in Google.
                </p>
                <p className="text-body text-muted-fg">
                  To revoke the Google permission separately, open{" "}
                  <a
                    className="text-primary underline"
                    href="https://myaccount.google.com/connections"
                    rel="noreferrer"
                    target="_blank"
                  >
                    Google account connections
                  </a>
                  .
                </p>
              </>
            )}
          </DialogBody>
          <DialogFooter>
            <DialogCloseButton disabled={isPending}>Cancel</DialogCloseButton>
            <Button
              disabled={isPending}
              onClick={onRemove}
              pending={isPending}
              pendingLabel={isManaged ? "Deleting…" : "Removing…"}
              type="button"
              variant="destructive"
            >
              {isManaged ? "Delete mailbox" : "Remove mailbox"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
