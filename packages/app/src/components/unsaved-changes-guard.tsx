"use client";

import { useMailboxNavigationBlocker } from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import {
  AlertDialog,
  AlertDialogCloseButton,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@quieter/ui/alert-dialog";
import { Button } from "@quieter/ui/button";
import { useEffect, useRef, useState } from "react";

const editorRouteKeys = {
  mailbox: ["mailboxId", "mailbox", "workspace", "view"],
  settings: ["tab", "organizationId", "mailboxId"],
} as const;

export const UnsavedChangesGuard = ({
  dirty,
  scope = "mailbox",
}: {
  dirty: boolean;
  scope?: keyof typeof editorRouteKeys;
}) => {
  const [open, setOpen] = useState(false);
  const pending = useRef<((block: boolean) => void) | null>(null);
  const settle = (block: boolean) => {
    pending.current?.(block);
    pending.current = null;
    setOpen(false);
  };
  useEffect(
    () => () => {
      pending.current?.(true);
      pending.current = null;
    },
    []
  );
  useMailboxNavigationBlocker({
    enableBeforeUnload: dirty,
    shouldBlockFn: async ({ current, next }) => {
      if (
        !dirty ||
        (current.pathname === next.pathname &&
          editorRouteKeys[scope].every(
            (key) => (current.search[key] ?? "") === (next.search[key] ?? "")
          ))
      ) {
        return false;
      }
      if (pending.current) {
        return true;
      }
      const { promise, resolve } = Promise.withResolvers<boolean>();
      pending.current = resolve;
      setOpen(true);
      return await promise;
    },
  });
  return (
    <AlertDialog
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          settle(true);
        }
      }}
      open={open}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
          <AlertDialogDescription>
            Leaving this page will discard your changes.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCloseButton>Keep editing</AlertDialogCloseButton>
          <Button
            onClick={() => {
              settle(false);
            }}
            variant="destructive"
          >
            Discard changes
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};
