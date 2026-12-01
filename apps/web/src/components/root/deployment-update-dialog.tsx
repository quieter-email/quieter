import { readQueuedChatText } from "@quieter/app/features/chat/domain/chat-recovery";
import { authClient } from "@quieter/app/lib/auth";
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
import { useEffect } from "react";

import { useDeploymentUpdateStatus } from "#/lib/stale-deployment";

export const DeploymentUpdateDialog = () => {
  const status = useDeploymentUpdateStatus();
  const sessionId = authClient.useSession().data?.session.id;
  const queuedText = status === "required" ? readQueuedChatText(sessionId) : "";

  useEffect(() => {
    if (status === "available") {
      toast.info("A new version is available", {
        description: (
          <div className="grid gap-3">
            <p>
              Reload soon to get the latest updates. You can finish what you are
              doing first.
            </p>
            <Button
              onClick={() => {
                window.location.reload();
              }}
              size="sm"
            >
              Reload site
            </Button>
          </div>
        ),
        duration: 0,
        id: "deployment-update",
      });
    } else {
      toast.dismiss("deployment-update");
    }
    return () => {
      toast.dismiss("deployment-update");
    };
  }, [status]);

  return (
    <AlertDialog
      open={status === "required"}
      onOpenChange={(_, eventDetails) => {
        eventDetails.cancel();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>A new version is available</AlertDialogTitle>
          <AlertDialogDescription>
            Please reload the site to continue.
            {queuedText
              ? " Your queued assistant messages will wait for you to resume them."
              : ""}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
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
          <Button
            onClick={() => {
              window.location.reload();
            }}
          >
            Reload site
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};
