"use client";

import {
  Add01Icon,
  CheckListIcon,
  MoreHorizontalIcon,
} from "@hugeicons/core-free-icons";
import {
  SettingsCard,
  SettingsErrorState,
  SettingsLoadingState,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import { personalMemoriesQueryOptions } from "@quieter/app/features/settings/components/settings-prefetch";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc, rpc } from "@quieter/app/lib/orpc";
import { AI_MEMORY_BULK_DELETE_LIMIT } from "@quieter/orpc";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@quieter/ui/alert-dialog";
import { Button } from "@quieter/ui/button";
import { Checkbox, CheckboxIndicator } from "@quieter/ui/checkbox";
import { cn } from "@quieter/ui/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@quieter/ui/dropdown-menu";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import { mailListRowParts } from "@quieter/ui/mail-list-row";
import { SettingsRowsLoading } from "@quieter/ui/settings-layout";
import { toast } from "@quieter/ui/toast";
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { MemoryEditor } from "./personalization-memory-editor";
import type { PersonalMemory } from "./personalization-memory-editor";
import { MemoryProvenance } from "./personalization-memory-provenance";

const memoryCategoryLabels = {
  activity: "Current context",
  identity: "About you",
  interests: "Interests",
  labeling: "Labels",
  preferences: "Preferences",
  relationships: "People",
  work: "Work",
  writing_style: "Writing style",
} satisfies Record<PersonalMemory["category"], string>;

export const PersonalizationMemories = ({
  actions,
}: {
  actions: ReactNode;
}) => {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<PersonalMemory["category"]>();
  const [editor, setEditor] = useState<PersonalMemory | "new" | null>(null);
  const [deleting, setDeleting] = useState<string[] | null>(null);
  const [selection, setSelection] = useState<ReadonlySet<string> | null>(null);
  const selecting = selection !== null;
  const addButton = useRef<HTMLButtonElement>(null);
  const selectButton = useRef<HTMLButtonElement>(null);
  const bulkDeleteButton = useRef<HTMLButtonElement>(null);
  const nextPageTrigger = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(search.trim());
    }, 250);
    return () => {
      window.clearTimeout(timer);
    };
  }, [search]);
  const memories = useInfiniteQuery(
    personalMemoriesQueryOptions({ category, query })
  );
  const items = memories.data?.pages.flatMap((page) => page.items) ?? [];
  const { fetchNextPage, hasNextPage, isFetchNextPageError, isFetching } =
    memories;
  const loadNextPage = useCallback(async () => {
    const result = await fetchNextPage();
    if (result.error) {
      toastError(result.error, { boundary: "ai-settings" });
    }
  }, [fetchNextPage]);
  useEffect(() => {
    const trigger = nextPageTrigger.current;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void loadNextPage();
        }
      },
      { rootMargin: "200px" }
    );
    if (trigger && hasNextPage && !isFetching && !isFetchNextPageError) {
      observer.observe(trigger);
    }
    return () => {
      observer.disconnect();
    };
  }, [hasNextPage, isFetchNextPageError, isFetching, loadNextPage]);
  const editedMemory = editor === "new" ? null : editor;
  const visibleItems =
    editedMemory && !items.some((item) => item.id === editedMemory.id)
      ? [editedMemory, ...items]
      : items;
  const firstPage = memories.data?.pages[0];
  const categoryCounts = firstPage?.categoryCounts ?? [];
  const allCount = categoryCounts.reduce(
    (total, item) => total + item.count,
    0
  );
  const matchCount = firstPage?.total ?? 0;
  const selectedIds =
    selection !== null && search.trim() === query
      ? items.filter((memory) => selection.has(memory.id)).map(({ id }) => id)
      : [];
  const selectedIdSet = new Set(selectedIds);
  const selectableCount = Math.min(items.length, AI_MEMORY_BULK_DELETE_LIMIT);
  const atSelectionLimit = selectedIds.length >= AI_MEMORY_BULK_DELETE_LIMIT;
  const allSelected =
    selectedIds.length > 0 && selectedIds.length >= selectableCount;
  let selectionNote: string | null = null;
  if (items.length > AI_MEMORY_BULK_DELETE_LIMIT) {
    selectionNote = `Up to ${AI_MEMORY_BULK_DELETE_LIMIT} at a time. Select all picks the first ${AI_MEMORY_BULK_DELETE_LIMIT} loaded.`;
  } else if (matchCount > items.length) {
    selectionNote = `${items.length} of ${matchCount} loaded. Select all picks loaded memories only.`;
  }
  const chooseCategory = (value?: PersonalMemory["category"]) => {
    if (category !== value && selecting) {
      setSelection(new Set());
    }
    setCategory(value);
  };
  const deletion = useMutation(
    orpc.ai.forgetMemories.mutationOptions({
      onError(error) {
        toastError(error, {
          boundary: "ai-settings",
          fallback: "Could not delete the selected memories. Please try again.",
        });
      },
      async onSuccess({ deleted }, { memoryIds }) {
        setDeleting(null);
        setSelection(null);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.ai.memories.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.ai.settings.key() }),
        ]);
        const result =
          deleted === 1 ? "1 memory deleted." : `${deleted} memories deleted.`;
        if (deleted === 0) {
          toast.success("Already deleted.");
        } else {
          toast.success(
            deleted < memoryIds.length
              ? `${result} Some were already deleted.`
              : result
          );
        }
      },
    })
  );
  const selectionDisabled = deletion.isPending || search.trim() !== query;
  const retryMemories = async () => {
    const result = await memories.refetch();
    if (result.error) {
      toastError(result.error, { boundary: "ai-settings" });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Input
          aria-label="Search memories"
          readOnly={editor !== null}
          className="min-w-0 flex-1"
          maxLength={500}
          onChange={(event) => {
            if (selecting) {
              setSelection(new Set());
            }
            setSearch(event.target.value);
          }}
          placeholder="Search memories"
          type="search"
          value={search}
        />
        <IconButtonTooltip label="Add memory">
          <Button
            aria-label="Add memory"
            disabled={editor !== null || selecting}
            ref={addButton}
            onClick={() => {
              setEditor((current) => current ?? "new");
            }}
            size="icon"
          >
            <Icon aria-hidden icon={Add01Icon} />
          </Button>
        </IconButtonTooltip>
        {items.length > 0 || selecting ? (
          <IconButtonTooltip
            label={selecting ? "Stop selecting" : "Select memories"}
          >
            <Button
              aria-label={selecting ? "Stop selecting" : "Select memories"}
              aria-pressed={selecting}
              disabled={editor !== null}
              onClick={() => {
                setSelection(selecting ? null : new Set());
              }}
              ref={selectButton}
              size="icon"
              variant={selecting ? "secondary" : "ghost"}
            >
              <Icon aria-hidden icon={CheckListIcon} />
            </Button>
          </IconButtonTooltip>
        ) : null}
        {actions}
      </div>
      {firstPage ? (
        <fieldset
          aria-label="Memory categories"
          className="flex flex-wrap gap-1"
        >
          <Button
            aria-pressed={category === undefined}
            onClick={() => {
              chooseCategory();
            }}
            size="sm"
            variant="option"
          >
            All <span>{allCount}</span>
          </Button>
          {categoryCounts
            .filter((item) => item.count > 0 || item.category === category)
            .map((item) => (
              <Button
                aria-pressed={category === item.category}
                key={item.category}
                onClick={() => {
                  chooseCategory(item.category);
                }}
                size="sm"
                variant="option"
              >
                {memoryCategoryLabels[item.category]} <span>{item.count}</span>
              </Button>
            ))}
        </fieldset>
      ) : null}
      <div aria-busy={memories.isFetching}>
        {memories.isPending ? (
          <SettingsRowsLoading label="Loading memories" />
        ) : null}
        {memories.isError && !memories.isFetchNextPageError ? (
          <SettingsErrorState
            message="Could not load memories."
            onRetry={() => {
              void retryMemories();
            }}
          />
        ) : null}
        {editor === "new" && (
          <MemoryEditor
            onClose={() => {
              setEditor(null);
            }}
            onSaved={() => {
              setEditor(null);
            }}
          />
        )}
        {visibleItems.length > 0 ? (
          <SettingsCard>
            {selecting ? (
              <div
                className={cn(
                  settingsSurfaceVariants({ variant: "padding" }),
                  "space-y-1"
                )}
              >
                <div className="flex items-center gap-3">
                  <IconButtonTooltip
                    label={allSelected ? "Clear selection" : "Select loaded"}
                  >
                    <Checkbox
                      aria-label={
                        allSelected
                          ? "Clear selected memories"
                          : `Select ${selectableCount} loaded ${selectableCount === 1 ? "memory" : "memories"}`
                      }
                      checked={allSelected}
                      disabled={selectionDisabled}
                      indeterminate={selectedIds.length > 0 && !allSelected}
                      onCheckedChange={(checked) => {
                        setSelection(
                          new Set(
                            checked
                              ? items
                                  .slice(0, AI_MEMORY_BULK_DELETE_LIMIT)
                                  .map(({ id }) => id)
                              : []
                          )
                        );
                      }}
                    >
                      <CheckboxIndicator />
                    </Checkbox>
                  </IconButtonTooltip>
                  <p
                    aria-live="polite"
                    className="text-body-sm text-fg tabular-nums"
                  >
                    {selectedIds.length} selected
                  </p>
                  <Button
                    disabled={selectionDisabled || selectedIds.length === 0}
                    onClick={() => {
                      setDeleting(selectedIds);
                    }}
                    ref={bulkDeleteButton}
                    size="sm"
                    variant="destructive"
                  >
                    Delete
                  </Button>
                </div>
                {selectionNote ? (
                  <p className="pl-7 text-caption text-muted-fg">
                    {selectionNote}
                  </p>
                ) : null}
              </div>
            ) : null}
            <ul>
              {visibleItems.map((memory) => {
                if (editor !== "new" && editor?.id === memory.id) {
                  return (
                    <li
                      key={memory.id}
                      className={settingsSurfaceVariants({
                        variant: "padding",
                      })}
                    >
                      <MemoryEditor
                        memory={editor}
                        onClose={() => {
                          setEditor(null);
                        }}
                        onSaved={() => {
                          setEditor(null);
                        }}
                        onRefresh={async () =>
                          await rpc.ai.memory({ memoryId: memory.id })
                        }
                      />
                    </li>
                  );
                }
                const details = (
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="text-caption text-muted-fg">
                      {memoryCategoryLabels[memory.category]}
                    </p>
                    <p className="text-body-sm break-words whitespace-pre-wrap text-fg">
                      {memory.content}
                    </p>
                    <MemoryProvenance provenance={memory.provenance} />
                  </div>
                );
                if (selecting) {
                  const selected = selectedIdSet.has(memory.id);
                  return (
                    <li className="relative" key={memory.id}>
                      {selected ? (
                        <span
                          aria-hidden
                          className={mailListRowParts.overlay}
                        />
                      ) : null}
                      <label
                        className={cn(
                          settingsSurfaceVariants({ variant: "padding" }),
                          "relative flex items-start gap-3",
                          {
                            "cursor-not-allowed":
                              selectionDisabled ||
                              (atSelectionLimit && !selected),
                          }
                        )}
                      >
                        <Checkbox
                          checked={selected}
                          disabled={
                            selectionDisabled || (atSelectionLimit && !selected)
                          }
                          onCheckedChange={(checked) => {
                            setSelection(
                              new Set(
                                checked
                                  ? [...selectedIds, memory.id]
                                  : selectedIds.filter((id) => id !== memory.id)
                              )
                            );
                          }}
                        >
                          <CheckboxIndicator />
                        </Checkbox>
                        {details}
                      </label>
                    </li>
                  );
                }
                return (
                  <li
                    className={cn(
                      settingsSurfaceVariants({ variant: "padding" }),
                      "flex items-start gap-3"
                    )}
                    key={memory.id}
                  >
                    {details}
                    <DropdownMenu>
                      <IconButtonTooltip label="Memory actions">
                        <DropdownMenuTrigger
                          render={
                            <Button
                              aria-label="Memory actions"
                              size="icon-xs"
                              variant="ghost"
                            />
                          }
                        >
                          <Icon aria-hidden icon={MoreHorizontalIcon} />
                        </DropdownMenuTrigger>
                      </IconButtonTooltip>
                      <DropdownMenuContent align="end" size="compact">
                        <DropdownMenuItem
                          disabled={editor !== null}
                          onSelect={() => {
                            setEditor(memory);
                          }}
                        >
                          Edit
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() => {
                            setDeleting([memory.id]);
                          }}
                          tone="destructive"
                        >
                          Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </li>
                );
              })}
            </ul>
          </SettingsCard>
        ) : null}
        {memories.isSuccess && items.length === 0 ? (
          <p className="text-body-sm text-muted-fg">
            {query || category ? "No matching memories." : "No memories yet."}
          </p>
        ) : null}
      </div>
      {memories.hasNextPage ? (
        <div aria-hidden className="h-px" ref={nextPageTrigger} />
      ) : null}
      {memories.isFetchingNextPage ? (
        <SettingsLoadingState label="Loading more memories" />
      ) : null}
      {memories.isFetchNextPageError ? (
        <SettingsErrorState
          message="Could not load more memories."
          onRetry={() => {
            void loadNextPage();
          }}
        />
      ) : null}
      <AlertDialog
        onOpenChange={(open) => {
          if (!open && !deletion.isPending) {
            setDeleting(null);
          }
        }}
        open={deleting !== null}
      >
        <AlertDialogContent
          finalFocus={() =>
            bulkDeleteButton.current ??
            selectButton.current ??
            addButton.current ??
            true
          }
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {(deleting?.length ?? 0) > 1
                ? `Delete ${deleting?.length} memories?`
                : "Delete memory?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              disabled={deletion.isPending}
              onClick={() => {
                setDeleting(null);
              }}
              variant="secondary"
            >
              Cancel
            </Button>
            <Button
              disabled={deletion.isPending || deleting === null}
              onClick={() => {
                if (deleting) {
                  deletion.mutate({ memoryIds: deleting });
                }
              }}
              pending={deletion.isPending}
              pendingLabel="Deleting"
              variant="destructive"
            >
              Delete
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
