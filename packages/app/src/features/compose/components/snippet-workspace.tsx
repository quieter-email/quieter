"use client";

import {
  Add01Icon,
  Cancel01Icon,
  Delete02Icon,
  Loading03Icon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import { LoadingState } from "@quieter/app/components/loading-page";
import { UnsavedChangesGuard } from "@quieter/app/components/unsaved-changes-guard";
import {
  getSnippetEditorHtml,
  SnippetEditor,
} from "@quieter/app/features/compose/components/snippet-fields";
import { MailSubviewHeader } from "@quieter/app/features/mailbox/components/mail-subview-header";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import {
  getSnippetFieldLabel,
  getSnippetMarkers,
} from "@quieter/mail/compose/schema";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import { InputAddon, InputGroup } from "@quieter/ui/input-group";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { ToolbarButton } from "@quieter/ui/toolbar";
import {
  WorkspaceHeader,
  WorkspaceSection,
} from "@quieter/ui/workspace-section";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import type { ReactNode } from "react";

type SnippetDraft = {
  dirty: boolean;
  html: string;
  id: string | null;
  // Remounts the editor so undo history never crosses snippets.
  key: string;
  name: string;
  text: string;
};

type PendingChoice =
  | { kind: "delete" }
  | { kind: "discard"; next: SnippetDraft | null };

const SnippetPreview = ({ text }: { text: string }) => {
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const marker of getSnippetMarkers(text)) {
    parts.push(
      text.slice(cursor, marker.start),
      <span className="text-primary" key={marker.start}>
        {getSnippetFieldLabel(marker.key)}
      </span>
    );
    cursor = marker.end;
  }
  parts.push(text.slice(cursor));
  return parts;
};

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
    isFetching: isSnippetsFetching,
    refetch: refetchSnippets,
    isError: isSnippetsError,
    isPending: isSnippetsPending,
  } = useQuery(queryOptions);
  const [draft, setDraft] = useState<SnippetDraft | null>(null);
  const [pending, setPending] = useState<PendingChoice | null>(null);
  const [search, setSearch] = useState("");
  const newButtonRef = useRef<HTMLButtonElement>(null);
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
      setDraft((current) =>
        current?.id === null
          ? { ...current, dirty: false, id: snippet.id }
          : current
      );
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
      setDraft((current) =>
        current?.id === variables.id ? { ...current, dirty: false } : current
      );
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
      setPending(null);
      setDraft(null);
      newButtonRef.current?.focus({ preventScroll: true });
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
  const isSaving = createMutation.isPending || updateMutation.isPending;
  const isBusy = isSaving || deleteMutation.isPending;
  const canSave =
    draft !== null &&
    draft.name.trim() !== "" &&
    draft.text.trim() !== "" &&
    (draft.dirty || draft.id === null);
  const openDraft = (next: SnippetDraft | null) => {
    if (isBusy) {
      return;
    }
    if (draft?.dirty === true) {
      setPending({ kind: "discard", next });
      return;
    }
    setPending(null);
    setDraft(next);
    if (next === null) {
      newButtonRef.current?.focus({ preventScroll: true });
    }
  };
  const startNewSnippet = () => {
    openDraft({
      dirty: false,
      html: "",
      id: null,
      key: `new-${crypto.randomUUID()}`,
      name: "",
      text: "",
    });
  };
  const saveDraft = () => {
    if (draft === null || isBusy || !canSave) {
      return;
    }
    const input = {
      bodyHtml: draft.html,
      bodyText: draft.text,
      mailboxId,
      name: draft.name.trim(),
    };
    if (draft.id === null) {
      createMutation.mutate(input);
    } else {
      updateMutation.mutate({ ...input, id: draft.id });
    }
  };

  let notice: ReactNode = null;
  if (pending?.kind === "delete" && draft?.id) {
    const deletingId = draft.id;
    notice = (
      <div
        className="mx-4 mb-2 space-y-3 rounded-md bg-detail p-3"
        role="alert"
      >
        <Text as="p" size="sm">
          Delete “{draft.name.trim() || "this snippet"}”? Messages that already
          used it won’t change.
        </Text>
        <ActionFooter>
          <Button
            disabled={deleteMutation.isPending}
            onClick={() => {
              setPending(null);
            }}
            type="button"
            variant="secondary"
          >
            Keep snippet
          </Button>
          <Button
            onClick={() => {
              deleteMutation.mutate({ id: deletingId, mailboxId });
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
    );
  } else if (pending?.kind === "discard") {
    const { next } = pending;
    notice = (
      <div
        className="mx-4 mb-2 space-y-3 rounded-md bg-detail p-3"
        role="alert"
      >
        <Text as="p" size="sm">
          This snippet has unsaved changes.
        </Text>
        <ActionFooter>
          <Button
            onClick={() => {
              setPending(null);
            }}
            type="button"
            variant="secondary"
          >
            Keep editing
          </Button>
          <Button
            onClick={() => {
              setPending(null);
              setDraft(next);
              if (next === null) {
                newButtonRef.current?.focus({ preventScroll: true });
              }
            }}
            type="button"
            variant="destructive"
          >
            Discard changes
          </Button>
        </ActionFooter>
      </div>
    );
  }

  let list: ReactNode;
  if (isSnippetsPending) {
    list = <LoadingState className="py-10" label="Loading snippets" />;
  } else if (isSnippetsError) {
    list = (
      <div className="flex flex-col items-center gap-2 px-4 py-10">
        <Text size="sm" tone="muted">
          Could not load snippets.
        </Text>
        <Button
          onClick={() => {
            void refetchSnippets();
          }}
          pending={isSnippetsFetching}
          size="sm"
          type="button"
          variant="secondary"
        >
          Try again
        </Button>
      </div>
    );
  } else if (filteredSnippets.length === 0) {
    list = (
      <div className="px-4 py-10 text-center">
        <Text as="p" size="sm">
          {snippets.length === 0 ? "No snippets yet" : "No matches"}
        </Text>
        <Text as="p" className="mt-1" size="caption" tone="muted">
          {snippets.length === 0
            ? "Save text you send often. Type / and its name in any message to insert it."
            : "Try a different name or phrase."}
        </Text>
      </div>
    );
  } else {
    list = (
      <ul aria-label="Snippets" className="flex flex-col gap-0.5">
        {filteredSnippets.map((snippet) => (
          <li key={snippet.id}>
            <Button
              aria-current={draft?.id === snippet.id ? "true" : undefined}
              fullWidth
              onClick={() => {
                if (draft?.id === snippet.id) {
                  return;
                }
                openDraft({
                  dirty: false,
                  html: getSnippetEditorHtml(snippet),
                  id: snippet.id,
                  key: snippet.id,
                  name: snippet.name,
                  text: snippet.bodyText,
                });
              }}
              size="auto"
              type="button"
              variant="ghost"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="block truncate text-body-sm text-fg">
                  {snippet.name}
                </span>
                <span className="line-clamp-2 text-caption text-muted-fg">
                  <SnippetPreview text={snippet.bodyText} />
                </span>
              </span>
            </Button>
          </li>
        ))}
      </ul>
    );
  }

  let editorPane: ReactNode;
  if (draft === null) {
    editorPane = (
      <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
        <Text as="p" size="sm">
          {snippetsData?.snippets.length === 0
            ? "Create your first snippet"
            : "Choose a snippet"}
        </Text>
        <Text as="p" className="mt-1 max-w-80" size="caption" tone="muted">
          Format text, add fields that fill in the recipient, and type / in any
          message to insert it.
        </Text>
        <Button
          className="mt-4"
          disabled={isBusy}
          onClick={startNewSnippet}
          size="sm"
          type="button"
          variant="secondary"
        >
          <Icon icon={Add01Icon} />
          New snippet
        </Button>
      </div>
    );
  } else {
    const deleteLabel = "Delete snippet";
    editorPane = (
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Keyboard shortcuts apply from any field in the editor.
      <form
        aria-label={draft.id === null ? "New snippet" : `Edit ${draft.name}`}
        className="flex min-h-0 flex-1 flex-col"
        key={draft.key}
        // Captured so the editor's own Mod-Enter line break never runs first.
        onKeyDownCapture={(event) => {
          if (
            event.key === "Enter" &&
            (event.metaKey || event.ctrlKey) &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault();
            event.stopPropagation();
            saveDraft();
          }
        }}
        onKeyDown={(event) => {
          if (event.defaultPrevented || event.nativeEvent.isComposing) {
            return;
          }
          if (event.key === "Escape" && !isBusy) {
            event.preventDefault();
            if (pending === null) {
              openDraft(null);
            } else {
              setPending(null);
            }
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          saveDraft();
        }}
      >
        <SnippetEditor
          autoFocusName
          disabled={isBusy}
          html={draft.html}
          leading={
            <ToolbarButton
              disabled={!canSave || isBusy}
              type="submit"
              variant="primary"
            >
              {isSaving ? <Icon animation="spin" icon={Loading03Icon} /> : null}
              {draft.id === null ? "Save snippet" : "Save"}
            </ToolbarButton>
          }
          name={draft.name}
          notice={notice}
          onBodyChange={({ html, text }) => {
            setDraft((current) =>
              current ? { ...current, dirty: true, html, text } : current
            );
          }}
          onNameChange={(name) => {
            setDraft((current) =>
              current ? { ...current, dirty: true, name } : current
            );
          }}
          trailing={
            <>
              {draft.id === null ? null : (
                <IconButtonTooltip label={deleteLabel}>
                  <ToolbarButton
                    aria-label={deleteLabel}
                    disabled={isBusy}
                    onClick={() => {
                      setPending({ kind: "delete" });
                    }}
                    size="icon"
                    type="button"
                  >
                    <Icon icon={Delete02Icon} />
                  </ToolbarButton>
                </IconButtonTooltip>
              )}
              <IconButtonTooltip label="Close">
                <ToolbarButton
                  aria-label="Close"
                  disabled={isBusy}
                  onClick={() => {
                    openDraft(null);
                  }}
                  size="icon"
                  type="button"
                >
                  <Icon icon={Cancel01Icon} />
                </ToolbarButton>
              </IconButtonTooltip>
            </>
          }
        />
      </form>
    );
  }

  return (
    <WorkspaceSection className="lg:left-0">
      <UnsavedChangesGuard dirty={draft?.dirty === true} />
      <WorkspaceHeader className="@container">
        <MailSubviewHeader
          onOpenSidebar={onOpenSidebar}
          title="Snippets"
          titleAccessory={
            snippets.length > 0 ? (
              <Text as="span" size="caption" tone="muted">
                {snippets.length}
              </Text>
            ) : null
          }
        >
          <Button
            chrome="toolbar"
            disabled={isBusy}
            onClick={startNewSnippet}
            ref={newButtonRef}
            size="sm"
            type="button"
          >
            <Icon icon={Add01Icon} />
            New
          </Button>
        </MailSubviewHeader>
      </WorkspaceHeader>
      <div className="@container flex min-h-0 flex-1">
        <div
          className={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col @3xl:w-80 @3xl:flex-none",
            { "hidden @3xl:flex": draft !== null }
          )}
        >
          <label className="block px-4 pb-2" htmlFor="snippet-workspace-search">
            <span className="sr-only">Search snippets</span>
            <InputGroup>
              <InputAddon
                aria-hidden
                className="ml-3 flex shrink-0 items-center"
              >
                <Icon icon={Search01Icon} size={14} tone="muted" />
              </InputAddon>
              <Input
                chrome="attached"
                id="snippet-workspace-search"
                onChange={(event) => {
                  setSearch(event.currentTarget.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && search) {
                    event.preventDefault();
                    setSearch("");
                  }
                }}
                placeholder="Search snippets"
                type="search"
                value={search}
              />
            </InputGroup>
          </label>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">{list}</div>
        </div>
        <div
          className={cn(
            "min-h-0 min-w-0 flex-1 flex-col px-2 pb-2 @3xl:border-s @3xl:border-border/60",
            {
              flex: draft !== null,
              "hidden @3xl:flex": draft === null,
            }
          )}
        >
          {editorPane}
        </div>
      </div>
    </WorkspaceSection>
  );
};
