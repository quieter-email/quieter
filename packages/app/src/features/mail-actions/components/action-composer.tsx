"use client";

import { Mic01Icon } from "@hugeicons/core-free-icons";
import {
  ActionConditionRows,
  AddConditionMenu,
  splitConditions,
} from "@quieter/app/features/mail-actions/components/action-restrictions-editor";
import type { Condition } from "@quieter/app/features/mail-actions/components/action-restrictions-editor";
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
import { Textarea } from "@quieter/ui/textarea";
import { useId, useRef, useState } from "react";
import { z } from "zod";

const MAX_INSTRUCTION_LENGTH = 4000;

/**
 * The one field for adding or editing an action: the instruction, typed or
 * dictated, and optional conditions added from a menu. Dictation only fills
 * the field; the reader still submits it.
 */
export const ActionComposer = ({
  canDictate,
  focus = null,
  initialInstruction = "",
  initialRestrictions,
  mailboxId,
  mode,
  onCancel,
  onSubmit,
  pending,
}: {
  canDictate: boolean;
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
}) => {
  const senderErrorId = useId();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [instruction, setInstruction] = useState(initialInstruction);
  const [restrictions, setRestrictions] = useState(initialRestrictions);
  const [senderInput, setSenderInput] = useState("");
  const [added, setAdded] = useState<ReadonlySet<Condition>>(() => new Set());
  // Focus follows the condition the reader just chose, or the first one when
  // an inline editor opens on the conditions.
  const [focusCondition, setFocusCondition] = useState<Condition | null>(() =>
    focus === "conditions"
      ? (splitConditions(initialRestrictions, "", new Set()).shown[0]?.id ??
        null)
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
  const sender = extractMailAddress(senderInput).trim().toLowerCase();
  const invalidSender =
    Boolean(senderInput.trim()) && !z.email().safeParse(sender).success;
  const senderAddresses =
    sender &&
    !invalidSender &&
    !restrictions.senderAddresses.some(
      (address) => address.toLowerCase() === sender
    )
      ? [...restrictions.senderAddresses, sender]
      : restrictions.senderAddresses;
  const submittedRestrictions = {
    ...restrictions,
    semantic: restrictions.semantic.trim(),
    senderAddresses,
  };
  const { available, shown } = splitConditions(
    restrictions,
    senderInput,
    added
  );
  const dictationLabel = dictation.isSupported
    ? "Dictate"
    : "Dictation is unavailable in this browser";

  const submit = async () => {
    if (!trimmed || busy || invalidSender) {
      return;
    }
    const reset = await onSubmit({
      instruction: trimmed,
      restrictions: submittedRestrictions,
    });
    if (reset) {
      setInstruction(initialInstruction);
      setRestrictions(initialRestrictions);
      setAdded(new Set());
      setFocusCondition(null);
      setSenderInput("");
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
      <PromptComposerFrame>
        <Textarea
          aria-label="What should happen when mail arrives?"
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- Inline editing moves focus into the field the reader chose to edit.
          autoFocus={focus === "instruction"}
          disabled={pending}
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
              focusCondition={focusCondition}
              mailboxId={mailboxId}
              onChange={setRestrictions}
              onRemove={(condition) => {
                if (condition === "sender") {
                  setSenderInput("");
                }
                setAdded((current) => {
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
              senderDraft={{
                error: invalidSender
                  ? {
                      id: senderErrorId,
                      message:
                        "Enter a full address, such as alice@example.com.",
                    }
                  : undefined,
                onChange: setSenderInput,
                value: senderInput,
              }}
              shown={shown}
              value={restrictions}
            />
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
                setAdded((current) => new Set([...current, condition]));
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
              disabled={!trimmed || dictating || invalidSender}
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
    </form>
  );
};
