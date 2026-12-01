"use client";

import { ORPCError } from "@orpc/client";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import type { RouterOutputs } from "@quieter/orpc";
import { Button } from "@quieter/ui/button";
import {
  Dialog,
  DialogBody,
  DialogCloseButton,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@quieter/ui/dialog";
import { Textarea } from "@quieter/ui/textarea";
import { toast } from "@quieter/ui/toast";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

import { MemoryProvenance } from "./personalization-memory-provenance";

export type PersonalMemory = RouterOutputs["ai"]["memories"]["items"][number];

export const MemoryEditor = ({
  memory,
  onClose,
  onSaved,
  onRefresh,
}: {
  memory?: PersonalMemory;
  onClose: () => void;
  onSaved: () => void;
  onRefresh: () => Promise<PersonalMemory | undefined>;
}) => {
  const formId = useId();
  const queryClient = useQueryClient();
  const [content, setContent] = useState(memory?.content ?? "");
  const [latestMemory, setLatestMemory] = useState(memory);
  const [conflict, setConflict] = useState(false);
  const [missing, setMissing] = useState(false);
  const save = useMutation(
    orpc.ai.saveMemory.mutationOptions({
      async onError(error) {
        if (
          memory !== undefined &&
          error instanceof ORPCError &&
          error.code === "CONFLICT"
        ) {
          setConflict(true);
          try {
            const latest = await onRefresh();
            setLatestMemory(latest);
            setMissing(latest === undefined);
          } catch (refreshError) {
            toastError(refreshError, { boundary: "memory-refresh" });
          }
        }
        toastError(error, {
          boundary: "ai-settings",
          fallback: "Could not save this memory. Please try again.",
        });
      },
      async onSuccess() {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.ai.memories.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.ai.settings.key() }),
        ]);
        toast.success(memory ? "Memory updated." : "Memory added.");
        onSaved();
      },
    })
  );

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open && !save.isPending) {
          onClose();
        }
      }}
      open
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{memory ? "Edit memory" : "Add memory"}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <form
            id={formId}
            onSubmit={(event) => {
              event.preventDefault();
              if (missing || save.isPending) {
                return;
              }
              save.mutate({
                category: latestMemory?.category ?? "preferences",
                content,
                correspondents: latestMemory?.correspondents ?? [],
                memoryId: latestMemory?.id,
                version: latestMemory?.version,
              });
            }}
          >
            <Textarea
              aria-label="Memory"
              disabled={save.isPending}
              maxLength={2000}
              onChange={(event) => {
                setContent(event.target.value);
              }}
              placeholder="What should quieter remember?"
              required
              rows={4}
              value={content}
            />
          </form>
          {conflict ? (
            <output className="mt-3 block text-body-sm text-muted-fg">
              {missing
                ? "This memory is gone or no longer in these results. Your edit is still available to copy."
                : `Latest saved version: ${latestMemory?.content ?? ""}`}
            </output>
          ) : null}
          {latestMemory ? (
            <div className="mt-3">
              <MemoryProvenance details provenance={latestMemory.provenance} />
            </div>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <DialogCloseButton disabled={save.isPending}>
            Cancel
          </DialogCloseButton>
          <Button
            disabled={missing || content.trim().length === 0 || save.isPending}
            form={formId}
            pending={save.isPending}
            pendingLabel="Saving"
            type="submit"
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
