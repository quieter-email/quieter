"use client";

import {
  getSnippetEditorHtml,
  SnippetEditor,
} from "@quieter/app/features/compose/components/snippet-fields";
import type { SnippetBody } from "@quieter/app/features/compose/components/snippet-fields";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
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
import { toast } from "@quieter/ui/toast";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

export const SaveSnippetDialog = ({
  initialHtml,
  initialText,
  mailboxId,
  onClose,
}: {
  /** Formatted selection; plain text is used when absent. */
  initialHtml?: string;
  initialText: string;
  mailboxId: string;
  onClose: () => void;
}) => {
  const [name, setName] = useState(
    initialText.trim().split("\n")[0]?.slice(0, 60) ?? ""
  );
  const [body, setBody] = useState<SnippetBody>(() => ({
    html: getSnippetEditorHtml({
      bodyHtml: initialHtml,
      bodyText: initialText,
    }),
    text: initialText,
  }));
  const queryClient = useQueryClient();
  const mutation = useMutation({
    ...orpc.mailSnippets.create.mutationOptions(),
    onError: (error) => {
      toastError(error, {
        boundary: "save-snippet",
        fallback: "Could not save the snippet. Please try again.",
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: orpc.mailSnippets.list.queryOptions({ input: { mailboxId } })
          .queryKey,
      });
      toast.success("Snippet saved.");
      onClose();
    },
  });
  const canSave = name.trim() !== "" && body.text.trim() !== "";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      <DialogContent>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (canSave && !mutation.isPending) {
              mutation.mutate({
                bodyHtml: body.html,
                bodyText: body.text,
                mailboxId,
                name: name.trim(),
              });
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Save a snippet</DialogTitle>
            <DialogDescription>
              Available to everyone with access to this mailbox. Type / and its
              name to insert it.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <div className="flex h-72 flex-col">
              <SnippetEditor
                autoFocusName
                disabled={mutation.isPending}
                html={body.html}
                name={name}
                onBodyChange={setBody}
                onNameChange={setName}
              />
            </div>
          </DialogBody>
          <DialogFooter>
            <DialogCloseButton>Cancel</DialogCloseButton>
            <Button
              disabled={!canSave}
              pending={mutation.isPending}
              pendingLabel="Saving…"
              type="submit"
            >
              Save snippet
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
