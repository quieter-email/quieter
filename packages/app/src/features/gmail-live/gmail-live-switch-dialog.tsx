"use client";

import {
  AlertDialog,
  AlertDialogBody,
  AlertDialogCloseButton,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@quieter/ui/alert-dialog";
import { Button } from "@quieter/ui/button";

import type { GmailLiveSwitcher } from "./use-gmail-live";

export const GmailLiveSwitchDialog = ({
  emailAddress,
  switcher: { confirm, isPending, open, request, setOpen },
}: {
  emailAddress: string;
  switcher: GmailLiveSwitcher;
}) => (
  <AlertDialog
    onOpenChange={(nextOpen, details) => {
      if (!nextOpen && isPending) {
        details.cancel();
        return;
      }
      setOpen(nextOpen);
    }}
    open={open}
  >
    {request !== null && (
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            Switch live updates to {request.target}?
          </AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">
            New mail for {emailAddress} will be handled by {request.target}.
            Automations will use the rules set up in {request.target}, and mail
            that already arrived will not be processed again.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {request.here === "production" && request.target === "staging" && (
          <AlertDialogBody>
            <p className="text-body-sm text-muted-fg">
              Make sure this mailbox is connected on staging. You can switch
              back to production anytime.
            </p>
          </AlertDialogBody>
        )}
        <AlertDialogFooter>
          <AlertDialogCloseButton disabled={isPending}>
            Cancel
          </AlertDialogCloseButton>
          <Button
            onClick={confirm}
            pending={isPending}
            pendingLabel="Switching…"
          >
            Switch to {request.target}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    )}
  </AlertDialog>
);
