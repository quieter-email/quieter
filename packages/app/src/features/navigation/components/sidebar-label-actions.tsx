"use client";

import { applyMailboxSearchPatch } from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import type {
  MailboxRouteState,
  MailboxSearchPatch,
} from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import { MailboxColorPicker } from "@quieter/app/features/message-labels/components/mailbox-color-picker";
import { serializeStructuredSearchState } from "@quieter/app/features/message-search/components/message-list-search/message-list-search-utils";
import {
  normalizeLabelSelectionKey,
  parseStructuredSearchQuery,
} from "@quieter/app/features/message-search/state/message-list-search-state";
import { mailboxSearchSchema } from "@quieter/app/route-search";
import type {
  MailboxLabel,
  MailboxLabelColor,
} from "@quieter/mail/mailbox-organization";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { Field, FieldLabel } from "@quieter/ui/field";
import { Input } from "@quieter/ui/input";
import { Popover, PopoverContent, PopoverTitle } from "@quieter/ui/popover";
import { toast } from "@quieter/ui/toast";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useCallback, useId, useState } from "react";

import { DeleteMailboxLabelDialog } from "../../message-labels/components/delete-mailbox-label-dialog";
import { getLabelUpdates } from "../../message-labels/components/label-update-mutation";

export type SidebarLabelDialogRequest = {
  /** The sidebar row the editor opens beside; it outlives the context menu that offered Edit. */
  anchor: () => HTMLElement | null;
  kind: "delete" | "edit";
  label: MailboxLabel;
  mailboxId: string;
  mailboxProvider: MailboxLabel["provider"];
};

export type SidebarLabelDialogState = {
  open: boolean;
  request: SidebarLabelDialogRequest;
};

export const useSidebarSearchNavigation = () => {
  const navigate = useNavigate();
  return (patch: MailboxSearchPatch) => {
    void navigate({
      replace: true,
      resetScroll: false,
      search: (previous) =>
        applyMailboxSearchPatch(mailboxSearchSchema.parse(previous), patch),
      to: "/",
    });
  };
};

export const useSidebarLabelFilterReplacement = () => {
  const router = useRouter();
  const navigate = useNavigate();
  return ({
    inScope,
    nextName,
    previousNames,
  }: {
    inScope: (search: MailboxRouteState) => boolean;
    nextName: string | null;
    previousNames: readonly string[];
  }) => {
    const previousKeys = new Set(previousNames.map(normalizeLabelSelectionKey));
    const rewrite = (search: MailboxRouteState) => {
      if (!inScope(search)) {
        return null;
      }
      const state = parseStructuredSearchQuery(search.query);
      if (
        !state.filters.some(
          (filter) =>
            filter.type === "label" &&
            previousKeys.has(normalizeLabelSelectionKey(filter.value))
        )
      ) {
        return null;
      }
      const filters = state.filters.filter(
        (filter) =>
          filter.type !== "label" ||
          (!previousKeys.has(normalizeLabelSelectionKey(filter.value)) &&
            (nextName === null ||
              normalizeLabelSelectionKey(filter.value) !==
                normalizeLabelSelectionKey(nextName)))
      );
      return applyMailboxSearchPatch(search, {
        query: serializeStructuredSearchState({
          ...state,
          filters:
            nextName === null
              ? filters
              : [...filters, { type: "label", value: nextName }],
        }),
        ...(nextName === null ? { messageId: null, threadId: null } : {}),
      });
    };
    const location = router.latestLocation;
    if (
      location.pathname !== "/" ||
      rewrite(mailboxSearchSchema.parse(location.search)) === null
    ) {
      return;
    }
    void navigate({
      replace: true,
      resetScroll: false,
      search: (previous) => {
        const search = mailboxSearchSchema.parse(previous);
        return rewrite(search) ?? search;
      },
      to: "/",
    });
  };
};

const SidebarLabelEditForm = ({
  label,
  mailboxId,
  mailboxProvider,
  onDone,
  onRenamed,
}: Omit<SidebarLabelDialogRequest, "anchor" | "kind"> & {
  onDone: () => void;
  onRenamed: (label: MailboxLabel) => void;
}) => {
  const queryClient = useQueryClient();
  const id = useId();
  const [name, setName] = useState(label.name);
  const [color, setColor] = useState<MailboxLabelColor>(label.color ?? "gray");
  const updateLabelMutation = useMutation(
    getLabelUpdates({ mailboxId, mailboxProvider, queryClient }).options
  );
  const selectName = useCallback((input: HTMLInputElement | null) => {
    input?.focus({ preventScroll: true });
    input?.select();
  }, []);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const nextName = name.trim();
        if (nextName === "") {
          toast.error("Enter a label name.");
          return;
        }
        const rename = nextName !== label.name;
        const recolor = color !== (label.color ?? "gray");
        if (!rename && !recolor) {
          onDone();
          return;
        }
        let change:
          | { color: MailboxLabelColor; kind: "color" }
          | { kind: "name"; name: string }
          | { color: MailboxLabelColor; kind: "name-and-color"; name: string };
        if (!rename) {
          change = { color, kind: "color" };
        } else if (recolor) {
          change = { color, kind: "name-and-color", name: nextName };
        } else {
          change = { kind: "name", name: nextName };
        }
        // mutateAsync keeps the rename result after the dialog unmounts; onDone only runs while it is open.
        void (async () => {
          try {
            const updated = await updateLabelMutation.mutateAsync(
              { change, labelId: label.id },
              { onSuccess: onDone }
            );
            if (rename) {
              onRenamed(updated);
            }
          } catch {
            // The shared label update mutation already reports failures.
          }
        })();
      }}
    >
      <div className="space-y-4">
        <PopoverTitle>Edit label</PopoverTitle>
        <Field>
          <FieldLabel htmlFor={`${id}-name`} size="caption">
            Name
          </FieldLabel>
          <div className="flex items-center gap-2">
            <MailboxColorPicker
              className="flex shrink-0"
              disabled={updateLabelMutation.isPending}
              label="Label color"
              onChange={setColor}
              trigger="swatch"
              value={color}
            />
            <Input
              className="min-w-0 flex-1"
              id={`${id}-name`}
              maxLength={225}
              onChange={(event) => {
                setName(event.currentTarget.value);
              }}
              readOnly={updateLabelMutation.isPending}
              ref={selectName}
              required
              value={name}
            />
          </div>
        </Field>
        <ActionFooter>
          <Button
            disabled={updateLabelMutation.isPending}
            onClick={onDone}
            size="field"
            type="button"
            variant="secondary"
          >
            Cancel
          </Button>
          <Button
            disabled={name.trim() === ""}
            pending={updateLabelMutation.isPending}
            pendingLabel="Saving…"
            size="field"
            type="submit"
          >
            Save
          </Button>
        </ActionFooter>
      </div>
    </form>
  );
};

export const SidebarLabelDialogs = ({
  onDeleted,
  onOpenChange,
  onRenamed,
  state,
}: {
  onOpenChange: (open: boolean) => void;
  onDeleted: (request: SidebarLabelDialogRequest) => void;
  onRenamed: (request: SidebarLabelDialogRequest, label: MailboxLabel) => void;
  state: SidebarLabelDialogState | null;
}) => {
  const request = state?.request ?? null;
  return (
    <>
      <Popover
        onOpenChange={(open, details) => {
          // The context menu that offered Edit returns focus to the row as it closes.
          if (details.reason !== "focus-out") {
            onOpenChange(open);
          }
        }}
        open={state?.open === true && request?.kind === "edit"}
      >
        <PopoverContent
          align="start"
          anchor={() => (request?.kind === "edit" ? request.anchor() : null)}
          finalFocus={() =>
            (request?.kind === "edit" ? request.anchor() : null) ?? true
          }
          side="right"
          size="sm"
        >
          {request?.kind === "edit" ? (
            <SidebarLabelEditForm
              key={`${request.mailboxId}:${request.label.id}`}
              label={request.label}
              mailboxId={request.mailboxId}
              mailboxProvider={request.mailboxProvider}
              onDone={() => {
                onOpenChange(false);
              }}
              onRenamed={(label) => {
                onRenamed(request, label);
              }}
            />
          ) : null}
        </PopoverContent>
      </Popover>

      {request?.kind === "delete" && (
        <DeleteMailboxLabelDialog
          label={request.label}
          mailboxId={request.mailboxId}
          mailboxProvider={request.mailboxProvider}
          onDeleted={() => {
            onDeleted(request);
          }}
          onOpenChange={onOpenChange}
          open={state?.open === true}
        />
      )}
    </>
  );
};
