"use client";

import { Mic01Icon } from "@hugeicons/core-free-icons";
import { ActionRestrictionsEditor } from "@quieter/app/features/mail-actions/components/action-restrictions-editor";
import { describeActionRestrictions } from "@quieter/app/features/mail-actions/domain/action-restrictions";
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
import { PillButton } from "@quieter/ui/pill";
import { Text } from "@quieter/ui/text";
import { Textarea } from "@quieter/ui/textarea";
import { useId, useRef, useState } from "react";
import { z } from "zod";

const MAX_INSTRUCTION_LENGTH = 4000;

/**
 * The one field for adding or editing an action: the instruction, typed or
 * dictated, and an optional sentence-like "Runs on" editor. Dictation only
 * fills the field; the reader still submits it.
 */
export const ActionComposer = ({
  focusOnMount = false,
  canDictate,
  initialInstruction = "",
  initialRestrictions,
  initialRestrictionsOpen = false,
  mailboxId,
  mode,
  onCancel,
  onSubmit,
  pending,
}: {
  focusOnMount?: boolean;
  canDictate: boolean;
  initialInstruction?: string;
  initialRestrictions: ActionRestrictions;
  initialRestrictionsOpen?: boolean;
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
  const restrictionsId = useId();
  const senderErrorId = useId();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [instruction, setInstruction] = useState(initialInstruction);
  const [restrictions, setRestrictions] = useState(initialRestrictions);
  const [senderInput, setSenderInput] = useState("");
  const [restrictionsOpen, setRestrictionsOpen] = useState(
    initialRestrictionsOpen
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
  const summary = describeActionRestrictions(submittedRestrictions);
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
      setRestrictionsOpen(false);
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
          autoFocus={focusOnMount}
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
        {restrictionsOpen ? (
          <div className="pb-2" id={restrictionsId}>
            <ActionRestrictionsEditor
              disabled={pending}
              mailboxId={mailboxId}
              onChange={setRestrictions}
              senderDraft={{
                errorId: invalidSender ? senderErrorId : undefined,
                onChange: setSenderInput,
                value: senderInput,
              }}
              value={restrictions}
            />
          </div>
        ) : null}
        {invalidSender ? (
          <Text
            id={senderErrorId}
            role="alert"
            size="caption"
            tone="destructive"
          >
            Enter a valid sender address or remove the sender condition.
          </Text>
        ) : null}
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 pb-0.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <Text as="span" className="shrink-0" size="caption" tone="muted">
              Runs on
            </Text>
            <PillButton
              aria-controls={restrictionsOpen ? restrictionsId : undefined}
              aria-expanded={restrictionsOpen}
              aria-label={`Runs on ${summary}. ${restrictionsOpen ? "Hide" : "Change"} conditions`}
              // oxlint-disable-next-line shadcn/no-restyle -- Truncation is layout: a long condition summary must not widen the composer.
              className="min-w-0 shrink"
              disabled={pending}
              onClick={() => {
                setRestrictionsOpen((open) => !open);
              }}
              size="xs"
              title={summary}
              tone="neutral"
            >
              <span className="truncate">{summary}</span>
            </PillButton>
          </div>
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
