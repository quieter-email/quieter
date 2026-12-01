import { toastError } from "@quieter/app/lib/error-toast";
import { subscribeQuerySessionInvalidation } from "@quieter/app/lib/query-persister";
import {
  Dialog,
  DialogBody,
  DialogCloseButton,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@quieter/ui/dialog";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useRef } from "react";

import { renderAttachmentPreview } from "../../../lib/mail/attachment-preview";

const previewDocument =
  "<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src blob:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\"><body>Loading attachment…</body>";

export const ComposeAttachmentPreview = ({
  fileName,
  loadFile,
  onClose,
}: {
  fileName: string;
  loadFile: (signal: AbortSignal) => Promise<File>;
  onClose: () => void;
}) => {
  const queryClient = useQueryClient();
  const controller = useRef<AbortController | null>(null);
  const closePreview = useEffectEvent(onClose);
  useEffect(() => {
    const retire = () => {
      controller.current?.abort();
      closePreview();
    };
    const unsubscribe = subscribeQuerySessionInvalidation(queryClient, retire);
    window.addEventListener("pagehide", retire);
    return () => {
      controller.current?.abort();
      unsubscribe();
      window.removeEventListener("pagehide", retire);
    };
  }, [queryClient]);

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      open
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="wrap-break-word">{fileName}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <iframe
            className="h-[50dvh] w-full"
            onLoad={(event) => {
              const frame = event.currentTarget;
              controller.current?.abort();
              const request = new AbortController();
              controller.current = request;
              frame.contentDocument?.addEventListener(
                "keydown",
                (key) => {
                  if (key.key === "Escape") {
                    onClose();
                  }
                },
                { signal: request.signal }
              );
              void (async () => {
                try {
                  await renderAttachmentPreview({
                    fileName,
                    frame,
                    loadFile: async () => await loadFile(request.signal),
                    signal: request.signal,
                  });
                } catch (error) {
                  if (!request.signal.aborted) {
                    toastError(error, {
                      boundary: "compose-attachment-preview",
                    });
                  }
                }
              })();
            }}
            sandbox="allow-downloads allow-same-origin"
            srcDoc={previewDocument}
            title="Attachment preview"
          />
        </DialogBody>
        <DialogFooter>
          <DialogCloseButton variant="default">Close</DialogCloseButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
