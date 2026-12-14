"use client";

import { ORPCError } from "@orpc/client";
import { UnsavedChangesGuard } from "@quieter/app/components/unsaved-changes-guard";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import type { RouterOutputs } from "@quieter/orpc";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { Surface } from "@quieter/ui/surface";
import { Textarea } from "@quieter/ui/textarea";
import { toast } from "@quieter/ui/toast";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useId, useState } from "react";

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
  onRefresh?: () => Promise<PersonalMemory | null | undefined>;
}) => {
  const formId = useId();
  const focusInput = useCallback((input: HTMLTextAreaElement | null) => {
    input?.focus({ preventScroll: true });
  }, []);
  const queryClient = useQueryClient();
  const [content, setContent] = useState(memory?.content ?? "");
  const [latestMemory, setLatestMemory] = useState(memory);
  const [revision, setRevision] = useState<
    "current" | "stale" | "updated" | "missing"
  >("current");
  const refresh = useMutation({
    mutationFn: async () => await onRefresh?.(),
    onError(error) {
      toastError(error, { boundary: "memory-refresh" });
    },
    onSuccess(latest) {
      setLatestMemory(latest ?? undefined);
      setRevision(latest ? "updated" : "missing");
      void queryClient.invalidateQueries({ queryKey: orpc.ai.memories.key() });
    },
  });
  const maySave = revision !== "stale" && revision !== "missing";
  const save = useMutation(
    orpc.ai.saveMemory.mutationOptions({
      onError(error) {
        if (
          memory !== undefined &&
          error instanceof ORPCError &&
          error.code === "CONFLICT"
        ) {
          setRevision("stale");
          refresh.mutate();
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
    <Surface
      aria-label={memory ? "Edit memory" : "Add memory"}
      variant="detail"
    >
      <UnsavedChangesGuard
        dirty={content !== (memory?.content ?? "")}
        scope="settings"
      />
      <div className="space-y-3">
        <div>
          <form
            id={formId}
            onSubmit={(event) => {
              event.preventDefault();
              if (!maySave || save.isPending) {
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
              ref={focusInput}
              rows={4}
              value={content}
            />
          </form>
          {revision === "missing" && (
            <output className="mt-3 block text-body-sm text-muted-fg">
              This memory is no longer available. You can still copy your edit.
            </output>
          )}
          {revision === "updated" && latestMemory && (
            <output className="mt-3 block text-body-sm text-muted-fg">
              Latest saved version
              <span className="block">{latestMemory.content}</span>
            </output>
          )}
          {revision === "stale" && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <output className="text-body-sm text-muted-fg">
                Review the latest version before saving.
              </output>
              <Button
                onClick={() => {
                  refresh.mutate();
                }}
                pending={refresh.isPending}
                size="sm"
                variant="secondary"
              >
                Reload memory
              </Button>
            </div>
          )}
          {latestMemory ? (
            <div className="mt-3">
              <MemoryProvenance details provenance={latestMemory.provenance} />
            </div>
          ) : null}
        </div>
        <ActionFooter>
          <Button
            disabled={save.isPending}
            onClick={onClose}
            type="button"
            variant="secondary"
          >
            Cancel
          </Button>
          <Button
            disabled={!maySave || content.trim().length === 0 || save.isPending}
            form={formId}
            pending={save.isPending}
            pendingLabel="Saving"
            type="submit"
          >
            Save
          </Button>
        </ActionFooter>
      </div>
    </Surface>
  );
};
