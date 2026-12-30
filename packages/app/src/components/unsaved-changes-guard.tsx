"use client";

import { useMailboxNavigationBlocker } from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import { workspaceSearchSchema } from "@quieter/app/route-search";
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
import { deepEqual } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

const editorPlace = {
  mailbox: ({ mailbox, mailboxId, view, workspace }: Record<string, unknown>) =>
    [mailboxId, mailbox, workspace, view].map((value) => value ?? ""),
  settings: ({ settings }: Record<string, unknown>) => {
    const location = workspaceSearchSchema.parse({ settings }).settings;
    return [location?.tab, location?.organizationId, location?.mailboxId];
  },
};

export const useUnsavedChangesGuard = ({
  dirty,
  scope = "mailbox",
}: {
  dirty: boolean;
  scope?: keyof typeof editorPlace;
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
  const confirmDiscard = async () => {
    if (!dirty) {
      return true;
    }
    if (pending.current) {
      return false;
    }
    const { promise, resolve } = Promise.withResolvers<boolean>();
    pending.current = resolve;
    setOpen(true);
    return !(await promise);
  };
  useMailboxNavigationBlocker({
    enableBeforeUnload: dirty,
    shouldBlockFn: async ({ current, next }) => {
      if (
        !dirty ||
        (current.pathname === next.pathname &&
          deepEqual(
            editorPlace[scope](current.search),
            editorPlace[scope](next.search)
          ))
      ) {
        return false;
      }
      return !(await confirmDiscard());
    },
  });
  const dialog = (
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
            Your unsaved changes will be lost.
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
  const discardThen = async (proceed: () => void) => {
    if (await confirmDiscard()) {
      proceed();
    }
  };
  return { dialog, discardThen };
};

export const UnsavedChangesGuard = (
  props: Parameters<typeof useUnsavedChangesGuard>[0]
) => {
  const { dialog } = useUnsavedChangesGuard(props);
  return dialog;
};
