"use client";

import { Mic01Icon } from "@hugeicons/core-free-icons";
import { UnsavedChangesGuard } from "@quieter/app/components/unsaved-changes-guard";
import {
  ActionConditionRows,
  AddConditionMenu,
  splitConditions,
} from "@quieter/app/features/mail-actions/components/action-restrictions-editor";
import type {
  Condition,
  TermDrafts,
} from "@quieter/app/features/mail-actions/components/action-restrictions-editor";
import type { ActionRestrictions } from "@quieter/app/features/mail-actions/domain/action-restrictions";
import { useDictation } from "@quieter/app/lib/use-dictation";
import { extractMailAddress } from "@quieter/mail/compose/schema";
import { Button } from "@quieter/ui/button";
import {
  ComposerDictationControl,
  PromptComposerFrame,
} from "@quieter/ui/composer-chrome";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Text } from "@quieter/ui/text";
import { Textarea } from "@quieter/ui/textarea";
import { useId, useRef, useState } from "react";
import { z } from "zod";

const MAX_INSTRUCTION_LENGTH = 4000;
const emptyDrafts: TermDrafts = { body: "", sender: "", subject: "" };

const includeDraft = (terms: string[], input: string) => {
  const term = input.trim();
  return term &&
    !terms.some((item) => item.toLowerCase() === term.toLowerCase())
    ? [...terms, term]
    : terms;
};

/**
 * The one field for adding or editing an action: the instruction, typed or
 * dictated, and optional conditions added from a menu. Dictation only fills
 * the field; the reader still submits it.
 */
export const ActionComposer = ({
  canDictate,
  canSaveInstruction,
  focus = null,
  initialInstruction = "",
  initialRestrictions,
  mailboxId,
  mode,
  onCancel,
  onSubmit,
  pending,
  saveBlocked = false,
}: {
  canDictate: boolean;
  canSaveInstruction: boolean;
  /** Where focus goes when an inline editor opens. */
  focus?: "conditions" | "instruction" | null;
  initialInstruction?: string;
  initialRestrictions: ActionRestrictions;
  mailboxId: string;
  mode: "add" | "edit";
  onCancel?: () => void;
  /** Resolves true when the composer should reset to its initial state. */
  onSubmit: (input: {
    instruction: string;
    restrictions: ActionRestrictions;
  }) => Promise<boolean>;
  pending: boolean;
  saveBlocked?: boolean;
}) => {
  const automationNoteId = useId();
  const senderErrorId = useId();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [instruction, setInstruction] = useState(initialInstruction);
  const [restrictions, setRestrictions] = useState(initialRestrictions);
  const [drafts, setDrafts] = useState(emptyDrafts);
  const [selected, setSelected] = useState<ReadonlySet<Condition>>(
    () =>
      new Set(splitConditions(initialRestrictions).shown.map(({ id }) => id))
  );
  // Focus follows the condition the reader just chose, or the first one when
  // an inline editor opens on the conditions.
  const [focusCondition, setFocusCondition] = useState<Condition | null>(() =>
    focus === "conditions"
      ? (splitConditions(initialRestrictions).shown[0]?.id ?? null)
      : null
  );
  const dictation = useDictation({
    boundary: "mail-actions",
    enabled: canDictate,
    mailboxId,
    onTranscript: (text) => {
      setInstruction((current) =>
        (current.trim() ? `${current.trimEnd()} ${text}` : text).slice(
          0,
          MAX_INSTRUCTION_LENGTH
        )
      );
      inputRef.current?.focus();
    },
  });
  const dictating =
    dictation.isRecording || dictation.isStarting || dictation.isTranscribing;
  const trimmed = instruction.trim();
  const busy = pending || dictating;
  const submitLabel = mode === "add" ? "Add" : "Save";
  const sender = extractMailAddress(drafts.sender).trim().toLowerCase();
  const invalidSender =
    Boolean(drafts.sender.trim()) && !z.email().safeParse(sender).success;
  const submittedRestrictions = {
    ...restrictions,
    bodyIncludes: includeDraft(restrictions.bodyIncludes, drafts.body),
    semantic: restrictions.semantic.trim(),
    senderAddresses: includeDraft(restrictions.senderAddresses, sender),
    subjectIncludes: includeDraft(restrictions.subjectIncludes, drafts.subject),
  };
  const { available, incomplete, shown } = splitConditions(
    submittedRestrictions,
    selected
  );
  const disabled =
    saveBlocked ||
    (!canSaveInstruction && mode === "add") ||
    !trimmed ||
    busy ||
    invalidSender ||
    incomplete;
  const dirty =
    instruction !== initialInstruction ||
    Object.values(drafts).some(Boolean) ||
    JSON.stringify(restrictions) !== JSON.stringify(initialRestrictions);
  const dictationLabel = dictation.isSupported
    ? "Dictate"
    : "Dictation is unavailable in this browser";

  const submit = async () => {
    if (disabled) {
      return;
    }
    const reset = await onSubmit({
      instruction: trimmed,
      restrictions: submittedRestrictions,
    });
    if (reset) {
      setInstruction(initialInstruction);
      setRestrictions(initialRestrictions);
      setSelected(new Set());
      setFocusCondition(null);
      setDrafts(emptyDrafts);
    }
  };

  return (
    <form
      aria-label={mode === "add" ? "Add an action" : "Edit action"}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <UnsavedChangesGuard dirty={dirty} />
      <PromptComposerFrame>
        <Textarea
          aria-describedby={canSaveInstruction ? automationNoteId : undefined}
          aria-label="What should happen when mail arrives?"
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- Inline editing moves focus into the field the reader chose to edit.
          autoFocus={focus === "instruction"}
          disabled={pending || (mode === "edit" && !canSaveInstruction)}
          maxLength={MAX_INSTRUCTION_LENGTH}
          onChange={(event) => {
            setInstruction(event.currentTarget.value);
          }}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              void submit();
            } else if (event.key === "Escape" && onCancel) {
              event.preventDefault();
              onCancel();
            }
          }}
          placeholder="What should happen when mail arrives?"
          ref={inputRef}
          value={instruction}
          variant="prompt"
        />
        {shown.length > 0 ? (
          <div className="pt-1 pb-2">
            <ActionConditionRows
              disabled={pending}
              drafts={drafts}
              focusCondition={focusCondition}
              mailboxId={mailboxId}
              onChange={setRestrictions}
              onDraftChange={(id, value) => {
                setDrafts((current) => ({ ...current, [id]: value }));
              }}
              onRemove={(condition) => {
                if (condition !== "semantic") {
                  setDrafts((current) => ({ ...current, [condition]: "" }));
                }
                setSelected((current) => {
                  const next = new Set(current);
                  next.delete(condition);
                  return next;
                });
                setRestrictions((current) => ({
                  ...current,
                  ...(condition === "body" ? { bodyIncludes: [] } : {}),
                  ...(condition === "semantic" ? { semantic: "" } : {}),
                  ...(condition === "sender" ? { senderAddresses: [] } : {}),
                  ...(condition === "subject" ? { subjectIncludes: [] } : {}),
                }));
              }}
              senderError={
                invalidSender
                  ? {
                      id: senderErrorId,
                      message:
                        "Enter a full address, such as alice@example.com.",
                    }
                  : undefined
              }
              shown={shown}
              value={restrictions}
            />
            {incomplete && !invalidSender ? (
              <Text
                aria-live="polite"
                className="mt-2"
                size="caption"
                tone="muted"
              >
                Fill in each condition or remove the ones you don’t need.
              </Text>
            ) : null}
          </div>
        ) : null}
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 pb-0.5">
          {available.length > 0 ? (
            <AddConditionMenu
              available={available}
              defaultOpen={focus === "conditions" && shown.length === 0}
              disabled={pending}
              hasConditions={shown.length > 0}
              onAdd={(condition) => {
                setSelected((current) => new Set([...current, condition]));
                setFocusCondition(condition);
              }}
            />
          ) : null}
          <div className="ms-auto flex shrink-0 items-center gap-1">
            {dictating ? (
              <ComposerDictationControl
                onCancel={() => {
                  dictation.cancel();
                }}
                onFinish={() => {
                  void dictation.toggle();
                }}
                state={
                  dictation.isRecording
                    ? { analyser: dictation.analyser, phase: "recording" }
                    : {
                        phase: dictation.isStarting
                          ? "starting"
                          : "transcribing",
                      }
                }
              />
            ) : (
              <IconButtonTooltip label={dictationLabel}>
                <Button
                  aria-label={dictationLabel}
                  disabled={pending || !canDictate || !dictation.isSupported}
                  onClick={() => {
                    void dictation.toggle();
                  }}
                  size="icon-sm"
                  type="button"
                  variant="ghost"
                >
                  <Icon aria-hidden icon={Mic01Icon} />
                </Button>
              </IconButtonTooltip>
            )}
            {onCancel ? (
              <Button
                disabled={pending}
                onClick={onCancel}
                size="sm"
                type="button"
                variant="secondary"
              >
                Cancel
              </Button>
            ) : null}
            <Button
              disabled={disabled}
              pending={pending}
              pendingLabel={mode === "add" ? "Adding…" : "Saving…"}
              size="sm"
              type="submit"
            >
              {submitLabel}
            </Button>
          </div>
        </div>
      </PromptComposerFrame>
      {canSaveInstruction && (
        <Text
          as="p"
          className="mx-3.5 mt-2"
          id={automationNoteId}
          size="sm"
          tone="muted"
        >
          Actions can send mail and update connected apps without asking again.
        </Text>
      )}
    </form>
  );
};
