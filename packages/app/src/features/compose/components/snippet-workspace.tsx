"use client";

import {
  Add01Icon,
  Delete02Icon,
  Loading03Icon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import { LoadingState } from "@quieter/app/components/loading-page";
import { SnippetFields } from "@quieter/app/features/compose/components/snippet-fields";
import { MailSubviewHeader } from "@quieter/app/features/mailbox/components/mail-subview-header";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { Input } from "@quieter/ui/input";
import { InputAddon, InputGroup } from "@quieter/ui/input-group";
import { Surface } from "@quieter/ui/surface";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import {
  WorkspaceHeader,
  WorkspaceSection,
} from "@quieter/ui/workspace-section";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import type { ReactNode } from "react";

export const SnippetWorkspace = ({
  mailboxId,
  onOpenSidebar,
}: {
  mailboxId: string;
  onOpenSidebar: () => void;
}) => {
  const queryClient = useQueryClient();
  const queryOptions = orpc.mailSnippets.list.queryOptions({
    input: { mailboxId },
  });
  const {
    data: snippetsData,
    isError: isSnippetsError,
    isPending: isSnippetsPending,
  } = useQuery(queryOptions);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [search, setSearch] = useState("");
  const [name, setName] = useState("");
  const [bodyText, setBodyText] = useState("");
  const [editorOpen, setEditorOpen] = useState(false);
  const newButtonRef = useRef<HTMLButtonElement>(null);
  // The row that takes focus back when the editor in its place closes.
  const returnFocusIdRef = useRef<string | null>(null);
  const focusFirstField = useCallback((editor: HTMLElement | null) => {
    editor?.querySelector("input")?.focus({ preventScroll: true });
  }, []);
  const closeEditor = (returnFocusId: string | null) => {
    returnFocusIdRef.current = returnFocusId;
    setConfirmingDelete(false);
    setEditorOpen(false);
    if (returnFocusId === null) {
      newButtonRef.current?.focus({ preventScroll: true });
    }
  };
  const refreshSnippets = async () => {
    await queryClient.invalidateQueries({ queryKey: queryOptions.queryKey });
  };
  const createMutation = useMutation({
    ...orpc.mailSnippets.create.mutationOptions(),
    onError: (error) => {
      toastError(error, {
        boundary: "mail-snippets",
        fallback: "Could not save the snippet.",
      });
    },
    onSuccess: async (snippet) => {
      await refreshSnippets();
      setEditingId(snippet.id);
      closeEditor(snippet.id);
      toast.success("Snippet saved.");
    },
  });
  const updateMutation = useMutation({
    ...orpc.mailSnippets.update.mutationOptions(),
    onError: (error) => {
      toastError(error, {
        boundary: "mail-snippets",
        fallback: "Could not update the snippet.",
      });
    },
    onSuccess: async (_data, variables) => {
      await refreshSnippets();
      closeEditor(variables.id);
      toast.success("Snippet updated.");
    },
  });
  const deleteMutation = useMutation({
    ...orpc.mailSnippets.delete.mutationOptions(),
    onError: (error) => {
      toastError(error, {
        boundary: "mail-snippets",
        fallback: "Could not delete the snippet.",
      });
    },
    onSuccess: async () => {
      await refreshSnippets();
      setEditingId(null);
      closeEditor(null);
      setName("");
      setBodyText("");
      toast.success("Snippet deleted.");
    },
  });
  const snippets = snippetsData?.snippets ?? [];
  const normalizedSearch = search.trim().toLowerCase();
  const filteredSnippets = normalizedSearch
    ? snippets.filter((snippet) =>
        `${snippet.name} ${snippet.bodyText}`
          .toLowerCase()
          .includes(normalizedSearch)
      )
    : snippets;
  const currentSnippet =
    snippets.find((snippet) => snippet.id === editingId) ?? null;
  const isSaving = createMutation.isPending || updateMutation.isPending;
  const isBusy = isSaving || deleteMutation.isPending;
  const editor = editorOpen ? (
    <Surface key={editingId ?? "new"} variant="detail">
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Escape leaves the inline editor from any of its fields. */}
      <form
        aria-label={
          currentSnippet ? `Edit ${currentSnippet.name}` : "New snippet"
        }
        className="space-y-3"
        onKeyDown={(event) => {
          if (
            event.key !== "Escape" ||
            event.nativeEvent.isComposing ||
            isBusy
          ) {
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          if (confirmingDelete) {
            setConfirmingDelete(false);
          } else {
            closeEditor(currentSnippet?.id ?? null);
          }
        }}
        ref={focusFirstField}
        onSubmit={(event) => {
          event.preventDefault();
          if (isBusy || confirmingDelete) {
            return;
          }
          if (!name.trim()) {
            toast.error("Give this snippet a name.");
            return;
          }
          if (!bodyText.trim()) {
            toast.error("Add snippet text before saving.");
            return;
          }
          const input = { bodyText, mailboxId, name: name.trim() };
          if (editingId) {
            updateMutation.mutate({ ...input, id: editingId });
          } else {
            createMutation.mutate(input);
          }
        }}
      >
        <SnippetFields
          bodyText={bodyText}
          name={name}
          onBodyTextChange={setBodyText}
          onNameChange={setName}
        />
        {confirmingDelete && currentSnippet ? (
          <div className="space-y-3">
            <Text as="p" role="alert" size="sm">
              Delete “{currentSnippet.name}”? Messages that already used it will
              not change.
            </Text>
            <ActionFooter>
              <Button
                disabled={deleteMutation.isPending}
                onClick={() => {
                  setConfirmingDelete(false);
                }}
                type="button"
                variant="secondary"
              >
                Keep snippet
              </Button>
              <Button
                onClick={() => {
                  deleteMutation.mutate({ id: currentSnippet.id, mailboxId });
                }}
                pending={deleteMutation.isPending}
                pendingLabel="Deleting…"
                type="button"
                variant="destructive"
              >
                Delete
              </Button>
            </ActionFooter>
          </div>
        ) : (
          <ActionFooter>
            <Button
              disabled={isSaving}
              onClick={() => {
                closeEditor(currentSnippet?.id ?? null);
              }}
              type="button"
              variant="secondary"
            >
              Cancel
            </Button>
            {currentSnippet ? (
              <Button
                disabled={isSaving}
                onClick={() => {
                  setConfirmingDelete(true);
                }}
                type="button"
                variant="destructive"
              >
                <Icon icon={Delete02Icon} />
                Delete
              </Button>
            ) : null}
            <Button
              disabled={isSaving || !name.trim() || !bodyText.trim()}
              type="submit"
            >
              {isSaving ? <Icon animation="spin" icon={Loading03Icon} /> : null}
              Save
            </Button>
          </ActionFooter>
        )}
      </form>
    </Surface>
  ) : null;
  const editorInList =
    editorOpen &&
    editingId !== null &&
    filteredSnippets.some((snippet) => snippet.id === editingId);
  let snippetQueryState: ReactNode = null;
  if (isSnippetsPending) {
    snippetQueryState = (
      <LoadingState className="py-10" label="Loading snippets" />
    );
  } else if (isSnippetsError) {
    snippetQueryState = (
      <p className="px-3 py-10 text-center text-caption/5 text-destructive">
        Could not load snippets.
      </p>
    );
  } else if (filteredSnippets.length === 0 && !editorOpen) {
    snippetQueryState = (
      <div className="px-6 py-12 text-center">
        <p className="text-body-sm font-medium text-fg">
          {snippets.length === 0 ? "No snippets yet" : "No matches"}
        </p>
        <p className="mt-1 text-caption/5 text-muted-fg">
          {snippets.length === 0
            ? "Save text you use often in this mailbox."
            : "Try a different search."}
        </p>
      </div>
    );
  }

  return (
    <WorkspaceSection>
      <WorkspaceHeader className="@container">
        <MailSubviewHeader onOpenSidebar={onOpenSidebar} title="Snippets">
          <Button
            chrome="toolbar"
            onClick={() => {
              if (isBusy) {
                return;
              }
              setEditingId(null);
              setConfirmingDelete(false);
              setName("");
              setBodyText("");
              setEditorOpen(true);
            }}
            ref={newButtonRef}
            size="sm"
            type="button"
          >
            <Icon icon={Add01Icon} />
            New
          </Button>
        </MailSubviewHeader>
        <label
          className="relative mt-3 block"
          htmlFor="snippet-workspace-search"
        >
          <span className="sr-only" id="snippet-workspace-search-label">
            Search snippets
          </span>
          <InputGroup chrome="toolbar">
            <InputAddon aria-hidden className="ml-3 flex shrink-0 items-center">
              <Icon icon={Search01Icon} size={14} tone="muted" />
            </InputAddon>
            <Input
              aria-labelledby="snippet-workspace-search-label"
              chrome="attached"
              id="snippet-workspace-search"
              onChange={(event) => {
                setSearch(event.currentTarget.value);
              }}
              placeholder="Search snippets"
              value={search}
            />
          </InputGroup>
        </label>
      </WorkspaceHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <div className="flex flex-col gap-2">
          {editorInList ? null : editor}
          {filteredSnippets.map((snippet) =>
            editorInList && editingId === snippet.id ? (
              editor
            ) : (
              <Button
                aria-label={`Edit snippet ${snippet.name}`}
                aria-current={editingId === snippet.id ? "true" : undefined}
                fullWidth
                key={snippet.id}
                onClick={() => {
                  if (isBusy) {
                    return;
                  }
                  setEditingId(snippet.id);
                  setConfirmingDelete(false);
                  setName(snippet.name);
                  setBodyText(snippet.bodyText);
                  setEditorOpen(true);
                }}
                ref={(row: HTMLButtonElement | null) => {
                  if (row && returnFocusIdRef.current === snippet.id) {
                    returnFocusIdRef.current = null;
                    row.focus({ preventScroll: true });
                  }
                }}
                size="auto"
                type="button"
                variant="ghost"
              >
                <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-4">
                  <span className="block shrink-0 truncate text-body-sm font-medium sm:w-44">
                    {snippet.name}
                  </span>
                  <span className="block min-w-0 flex-1 truncate text-caption text-muted-fg">
                    {snippet.bodyText}
                  </span>
                </span>
              </Button>
            )
          )}
          {snippetQueryState}
        </div>
      </div>
    </WorkspaceSection>
  );
};
