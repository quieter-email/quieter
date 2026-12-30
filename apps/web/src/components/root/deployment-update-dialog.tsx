import { appName } from "@quieter/app/env";
import { readQueuedChatText } from "@quieter/app/features/chat/domain/chat-recovery";
import { authClient } from "@quieter/app/lib/auth";
import { prepareForDeploymentReload } from "@quieter/app/lib/deployment-reload";
import { toastError } from "@quieter/app/lib/error-toast";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@quieter/ui/alert-dialog";
import { Button } from "@quieter/ui/button";
import { toast } from "@quieter/ui/toast";
import { useEffect, useState } from "react";

import { useDeploymentReloadRequired } from "#/lib/stale-deployment";

const warnings = {
  chat: "This browser couldn't save your chat. Go back and copy your messages before reloading.",
  draft:
    "This browser couldn't save all your changes. Copy any unsaved drafts and chat messages before reloading.",
  pending:
    "Some changes are still in progress. Wait for them to finish before reloading.",
};

export const useSafeReload = () => {
  const [warning, setWarning] = useState<keyof typeof warnings>();
  const [checking, setChecking] = useState(false);
  const reload = async () => {
    if (checking) {
      return;
    }
    setChecking(true);
    try {
      const result = await prepareForDeploymentReload();
      if (result === "ready" || (result === warning && result !== "pending")) {
        window.location.reload();
      } else {
        setWarning(result);
      }
    } catch (error) {
      toastError(error, { boundary: "deployment-reload" });
    } finally {
      setChecking(false);
    }
  };
  return {
    checking,
    label: warning && warning !== "pending" ? "Reload anyway" : "Reload site",
    reload,
    reset: () => {
      setWarning(undefined);
    },
    warning: warning && warnings[warning],
  };
};

const ReloadPrompt = ({ sessionId }: { sessionId: string | undefined }) => {
  const { checking, label, reload, warning, reset } = useSafeReload();
  const [open, setOpen] = useState(true);
  const queuedText = readQueuedChatText(sessionId);

  useEffect((): (() => void) | undefined => {
    if (open) {
      return undefined;
    }
    const id = toast.info("Reload to continue", {
      action: {
        label: "Review update",
        onClick: () => {
          setOpen(true);
        },
      },
      duration: 0,
      id: "deployment-update",
      onClose: () => {
        setOpen(true);
      },
    });
    return () => {
      toast.dismiss(id);
    };
  }, [open]);

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!checking) {
          reset();
          setOpen(next);
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Reload to continue</AlertDialogTitle>
          <AlertDialogDescription>
            {warning ??
              `${appName} has been updated. Reload this tab to continue working.`}
            {queuedText && !warning
              ? " Your queued assistant messages will wait for you to resume them."
              : ""}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button
            disabled={checking}
            onClick={() => {
              reset();
              setOpen(false);
            }}
            variant="secondary"
          >
            Go back
          </Button>
          {queuedText ? (
            <Button
              onClick={() => {
                void (async () => {
                  try {
                    await navigator.clipboard.writeText(
                      readQueuedChatText(sessionId)
                    );
                    toast.success("Queued messages copied.");
                  } catch (error) {
                    toastError(error, { boundary: "deployment-copy-queue" });
                  }
                })();
              }}
              variant="secondary"
            >
              Copy queued messages
            </Button>
          ) : null}
          <Button disabled={checking} onClick={() => void reload()}>
            {label}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export const DeploymentUpdateDialog = () => {
  const required = useDeploymentReloadRequired();
  const sessionId = authClient.useSession().data?.session.id;
  return required ? <ReloadPrompt sessionId={sessionId} /> : null;
};
